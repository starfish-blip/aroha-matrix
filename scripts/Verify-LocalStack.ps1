$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$repoRoot = 'C:\dev\aroha\aroha-matrix'

Push-Location $repoRoot
try {
    # =========================================================================
    # 1. Parse pm2 jlist via Node.js (avoids PS 5.1 ConvertFrom-Json key bug)
    # =========================================================================
    Write-Host "[1/4] Mapping PM2 apps to PIDs, scripts, and bound TCP ports..." -ForegroundColor Cyan
    $tmpPm2Json = Join-Path $env:TEMP 'aroha_pm2_jlist.json'
    $tmpParser  = Join-Path $env:TEMP 'aroha_pm2_parse.cjs'

    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $rawPm2 = (pm2 jlist 2>$null) -join "`n"
    $ErrorActionPreference = $prevEap
    [System.IO.File]::WriteAllText($tmpPm2Json, $rawPm2, $utf8NoBom)

    $parserCode = @(
        'const fs = require("fs");'
        'const raw = fs.readFileSync(process.argv[2], "utf8").trim();'
        'const start = raw.indexOf("[");'
        'const apps = start >= 0 ? JSON.parse(raw.slice(start)) : [];'
        'const summary = apps.map((a) => ({'
        '  id: a.pm_id,'
        '  name: a.name,'
        '  status: (a.pm2_env && a.pm2_env.status) || "unknown",'
        '  pid: a.pid || 0,'
        '  portEnv: (a.pm2_env && (a.pm2_env.PORT || a.pm2_env.AROHA_WS_PORT)) || "",'
        '  script: (a.pm2_env && a.pm2_env.pm_exec_path) || ""'
        '}));'
        'console.log(JSON.stringify(summary));'
    ) -join "`r`n"
    [System.IO.File]::WriteAllText($tmpParser, $parserCode, $utf8NoBom)

    $apps = (node $tmpParser $tmpPm2Json | Out-String) | ConvertFrom-Json
    $allListeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue

    $pm2Table = foreach ($a in $apps) {
        $ports = $allListeners | Where-Object { $_.OwningProcess -eq [int]$a.pid } |
            Select-Object -ExpandProperty LocalPort -Unique
        [PSCustomObject]@{
            ID      = $a.id
            Name    = $a.name
            Status  = $a.status
            PID     = $a.pid
            Ports   = ($ports -join ', ')
            EnvPort = $a.portEnv
            Script  = $a.script
        }
    }
    $pm2Table | Format-Table -AutoSize

    # =========================================================================
    # 2. Start C:\dev\aroha\aroha-matrix\ws_relay.py under PM2 on port 8765
    # =========================================================================
    Write-Host "[2/4] Ensuring aroha-ws-relay (ws_relay.py) is online on port 8765..." -ForegroundColor Cyan
    $wsRelayPath = Join-Path $repoRoot 'ws_relay.py'
    $hasRelay = $apps | Where-Object { $_.name -eq 'aroha-ws-relay' }

    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    if (-not $hasRelay) {
        $pyExe = (Get-Command python -ErrorAction SilentlyContinue).Source
        if (-not $pyExe) { $pyExe = 'python' }
        pm2 start $wsRelayPath --name aroha-ws-relay --interpreter $pyExe --cwd $repoRoot
        pm2 save
    } else {
        pm2 restart aroha-ws-relay --update-env
    }
    $ErrorActionPreference = $prevEap

    Start-Sleep -Seconds 2
    $wsConn = Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($wsConn) {
        Write-Host "  + Port 8765 LISTENING (PID $($wsConn.OwningProcess))" -ForegroundColor Green
    } else {
        Write-Warning "Port 8765 is still DOWN. Recent aroha-ws-relay logs:"
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        pm2 logs aroha-ws-relay --lines 15 --nostream
        $ErrorActionPreference = $prevEap
    }

    # =========================================================================
    # 3. Probe aroha-matrix-app HTTP port for /chladni_live.html
    # =========================================================================
    Write-Host "[3/4] Detecting local HTTP endpoint serving /chladni_live.html..." -ForegroundColor Cyan
    $matrixApp = $pm2Table | Where-Object { $_.Name -eq 'aroha-matrix-app' } | Select-Object -First 1
    $candidatePorts = @()
    if ($matrixApp -and $matrixApp.Ports) {
        $candidatePorts += ($matrixApp.Ports -split ',\s*' | ForEach-Object { [int]$_ })
    }
    $candidatePorts += @(3013, 3000, 8000, 8080, 5173)
    $candidatePorts = $candidatePorts | Select-Object -Unique

    $liveUrl = $null
    foreach ($p in $candidatePorts) {
        $testUrl = "http://127.0.0.1:${p}/chladni_live.html"
        try {
            $resp = Invoke-WebRequest -Uri $testUrl -Method Head -UseBasicParsing -TimeoutSec 3
            if ([int]$resp.StatusCode -eq 200) {
                $liveUrl = $testUrl
                Write-Host "  + Found live local route: $liveUrl" -ForegroundColor Green
                break
            }
        } catch {}
    }

    $tempServer = $null
    if (-not $liveUrl) {
        $staticDir = if (Test-Path (Join-Path $repoRoot 'public\chladni_live.html')) { Join-Path $repoRoot 'public' } else { $repoRoot }
        Write-Host "  ! No PM2 port returned HTTP 200 for /chladni_live.html; starting temporary static server on 3013 ($staticDir)..." -ForegroundColor Yellow
        $tempServer = Start-Process -FilePath 'npx' -ArgumentList "http-server `"$staticDir`" -p 3013 -c-1 --silent" -PassThru -WindowStyle Hidden
        Start-Sleep -Seconds 2
        $liveUrl = 'http://127.0.0.1:3013/chladni_live.html'
    }

    # =========================================================================
    # 4. Run Playwright E2E Spec against Detected Local URL
    # =========================================================================
    Write-Host "[4/4] Running Playwright E2E verification against $liveUrl ..." -ForegroundColor Cyan
    $specFile = @(
        (Join-Path $repoRoot 'tests\chladni_ubo_e2e.spec.mjs'),
        (Join-Path $repoRoot 'public\tests\chladni_ubo_e2e.spec.mjs')
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1

    try {
        if ($specFile) {
            $env:CHLADNI_URL = $liveUrl
            $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
            npx playwright test $specFile --project=chromium --reporter=list
            $pwExit = $LASTEXITCODE
            $ErrorActionPreference = $prevEap
            if ($pwExit -eq 0) {
                Write-Host "  + Playwright E2E passed against $liveUrl" -ForegroundColor Green
            } else {
                Write-Warning "Playwright exited with code $pwExit"
            }
        } else {
            Write-Warning "chladni_ubo_e2e.spec.mjs not found under $repoRoot\tests or $repoRoot\public\tests."
        }
    } finally {
        if ($tempServer -and -not $tempServer.HasExited) {
            Stop-Process -Id $tempServer.Id -Force -ErrorAction SilentlyContinue
        }
    }
} finally {
    Pop-Location
}