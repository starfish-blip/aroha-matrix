[CmdletBinding()]
param(
    [switch]$SkipPush,
    [string]$CommitMessage,
    [int]$LogRetentionDays = 7
)

$ErrorActionPreference = "Stop"

$repoRoot = "C:\dev\aroha\aroha-matrix"
$logsDir  = Join-Path $repoRoot "logs"

Set-Location -LiteralPath $repoRoot
New-Item -ItemType Directory -Path $logsDir -Force | Out-Null

$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"
$pipelineLog = Join-Path $logsDir "prepush_pipeline_$timestamp.log"
$pwLog       = Join-Path $logsDir "playwright_prepush_$timestamp.log"
$activeLogs  = @($pipelineLog, $pwLog)

Start-Transcript -Path $pipelineLog -Append | Out-Null

try {
    # =========================================================================
    # STEP 1: Case-Safe PM2 Process Status Check
    # =========================================================================
    Write-Host "=== 1. Checking PM2 Services (Case-Safe) ==="
    $pm2Raw = (& pm2 jlist 2>$null) -join "`n"
    if ([string]::IsNullOrWhiteSpace($pm2Raw)) {
        throw "PM2 returned empty output from 'pm2 jlist'. Ensure PM2 daemon is running."
    }

    $pm2Parser = Join-Path $env:TEMP ("aroha_pm2_parse_" + $PID + ".cjs")
    $pm2RawFile = Join-Path $env:TEMP ("aroha_pm2_raw_" + $PID + ".txt")
    $pm2Js = @(
        'const fs = require("fs");',
        'const raw = fs.readFileSync(process.argv[2], "utf8");',
        'const s = raw.indexOf("[");',
        'const e = raw.lastIndexOf("]");',
        'if (s === -1 || e === -1) process.exit(1);',
        'const list = JSON.parse(raw.slice(s, e + 1));',
        'const targets = ["aroha-matrix", "aroha-fastapi"];',
        'const rows = list',
        '  .filter(p => targets.some(t => String(p.name || "").toLowerCase().includes(t)))',
        '  .map(p => ({',
        '    name: p.name,',
        '    pm_id: p.pm_id,',
        '    pid: p.pid,',
        '    status: p.pm2_env ? p.pm2_env.status : "unknown",',
        '    restarts: p.pm2_env ? p.pm2_env.restart_time : -1',
        '  }));',
        'console.log(JSON.stringify(rows));'
    ) -join "`n"
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($pm2Parser, $pm2Js, $utf8NoBom)
    [System.IO.File]::WriteAllText($pm2RawFile, $pm2Raw, $utf8NoBom)
    try {
        $pm2Json = (& node $pm2Parser $pm2RawFile) -join "`n"
    } finally {
        Remove-Item -LiteralPath $pm2Parser, $pm2RawFile -Force -ErrorAction SilentlyContinue
    }
    $pm2Rows = if ([string]::IsNullOrWhiteSpace($pm2Json)) { @() } else { @($pm2Json | ConvertFrom-Json) }
    if ($pm2Rows.Count -eq 0) {
        throw "Neither 'aroha-matrix' nor 'aroha-fastapi' was found in PM2."
    }

    $pm2Rows | Format-Table -AutoSize

    $offlineSvcs = @($pm2Rows | Where-Object { $_.status -ne "online" })
    if ($offlineSvcs.Count -gt 0) {
        $badNames = ($offlineSvcs | ForEach-Object { "$($_.name) ($($_.status))" }) -join ", "
        throw "Aborting: PM2 service(s) not online: $badNames"
    }

    # =========================================================================
    # STEP 2: Verify Ports 3013 & 8000 and /health Endpoints
    # =========================================================================
    Write-Host "`n=== 2. Verifying Ports 3013 & 8000 and /health Endpoints ==="
    foreach ($port in @(3013, 8000)) {
        $listener = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
        if ($listener.Count -eq 0) {
            throw "Aborting: Nothing is listening on local port $port."
        }
        $pidsStr = ($listener | Select-Object -ExpandProperty OwningProcess -Unique) -join ", "
        Write-Host "[OK] Port $port LISTENING (PID: $pidsStr)"
    }

    $health3013 = Invoke-WebRequest -Uri "http://127.0.0.1:3013/health" -UseBasicParsing -TimeoutSec 5
    if ([int]$health3013.StatusCode -ne 200) {
        throw "Aborting: http://127.0.0.1:3013/health returned HTTP $($health3013.StatusCode)"
    }
    Write-Host "[OK] http://127.0.0.1:3013/health -> HTTP 200"

    $fastApiHealthy = $false
    foreach ($url8000 in @("http://127.0.0.1:8000/health", "http://100.64.150.117:8000/health")) {
        try {
            $resp8000 = Invoke-WebRequest -Uri $url8000 -UseBasicParsing -TimeoutSec 5
            if ([int]$resp8000.StatusCode -eq 200) {
                Write-Host "[OK] $url8000 -> HTTP 200"
                $fastApiHealthy = $true
                break
            }
        } catch {
            Write-Host "[WARN] $url8000 check failed: $($_.Exception.Message)"
        }
    }
    if (-not $fastApiHealthy) {
        throw "Aborting: Port 8000 /health check failed on both 127.0.0.1 and 100.64.150.117."
    }

    # =========================================================================
    # STEP 3: Run Full Playwright Test Suite
    # =========================================================================
    Write-Host "`n=== 3. Running Full Playwright Test Suite -> $pwLog ==="
    npx playwright test --reporter=line 2>&1 | Tee-Object -FilePath $pwLog
    $pwExitCode = $LASTEXITCODE

    $pwLines = Get-Content -LiteralPath $pwLog -ErrorAction SilentlyContinue
    $summaryLines = @($pwLines | Select-String -Pattern "\b\d+\s+(passed|failed|flaky|skipped)\b")
    foreach ($sl in $summaryLines) { Write-Host "  $($sl.Line.Trim())" }

    $failedCount = 0
    foreach ($sl in $summaryLines) {
        if ($sl.Line -match '\b(\d+)\s+failed\b') {
            $failedCount += [int]$Matches[1]
        }
    }

    if ($pwExitCode -ne 0 -or $failedCount -gt 0) {
        Write-Host "`n--- Playwright Failure Lines ---"
        $pwLines | Select-String -Pattern "^\s*(\d+\)|[x✘×])\s+|Error:|AssertionError|TimeoutError|expect\(|pageerror|console\.error" | ForEach-Object {
            Write-Host "  $($_.Line)"
        }
        throw "Aborting Git stage/push: Playwright exited with code $pwExitCode (failed=$failedCount). See $pwLog"
    }

    Write-Host "[OK] All Playwright tests passed. Proceeding to Git gate..."

    # =========================================================================
    # STEP 4: Stage & Push chladni_live.html and tests/ to origin main
    # =========================================================================
    Write-Host "`n=== 4. Git Diff, Stage & Push to origin main ==="
    $inside = (& git rev-parse --is-inside-work-tree 2>$null).Trim()
    if ($inside -ne "true") {
        throw "$repoRoot is not a valid Git repository."
    }

    $candidatePaths = @(
        "public/chladni_live.html",
        "public/js/aroha_ubo_chladni.js",
        "tests"
    )
    $stagePaths = @($candidatePaths | Where-Object { Test-Path -LiteralPath (Join-Path $repoRoot $_) })
    if ($stagePaths.Count -eq 0) {
        throw "No target paths found to stage in $repoRoot"
    }

    & git status -sb
    & git diff --stat -- @stagePaths

    & git add -- @stagePaths
    if ($LASTEXITCODE -ne 0) {
        throw "git add failed with exit code $LASTEXITCODE"
    }

    $stagedFiles = @(& git diff --cached --name-only)
    if ($stagedFiles.Count -eq 0) {
        Write-Host "`nNo staged changes in $($stagePaths -join ', '). Skipping commit and push."
        return
    }

    Write-Host "Staged files:"
    $stagedFiles | ForEach-Object { Write-Host "  + $_" }

    if ($SkipPush) {
        Write-Host "`n'-SkipPush' specified: staged changes remain ready for manual commit/push."
        return
    }

    $msg = if (-not [string]::IsNullOrWhiteSpace($CommitMessage)) {
        $CommitMessage
    } else {
        "feat(chladni): verified chladni_live.html and tests suite ($timestamp)"
    }

    & git commit -m $msg
    if ($LASTEXITCODE -ne 0) {
        throw "git commit failed with exit code $LASTEXITCODE"
    }

    & git push origin main
    if ($LASTEXITCODE -ne 0) {
        throw "git push origin main failed with exit code $LASTEXITCODE"
    }

    Write-Host "`n[SUCCESS] Verified PM2 + /health + Playwright and pushed to origin main."
    & git log -1 --stat
}
finally {
    Stop-Transcript | Out-Null

    # =========================================================================
    # STEP 5: Prune Stale Logs Older Than $LogRetentionDays (After Transcript)
    # =========================================================================
    if ($LogRetentionDays -gt 0 -and (Test-Path -LiteralPath $logsDir)) {
        $cutoff = (Get-Date).AddDays(-$LogRetentionDays)
        $staleLogs = @(
            Get-ChildItem -LiteralPath $logsDir -File -ErrorAction SilentlyContinue |
                Where-Object {
                    $_.LastWriteTime -lt $cutoff -and
                    ($activeLogs -notcontains $_.FullName)
                }
        )

        Write-Host "`n=== 5. Pruning Logs Older Than $LogRetentionDays Days (Cutoff: $($cutoff.ToString('yyyy-MM-dd HH:mm:ss'))) ==="
        if ($staleLogs.Count -eq 0) {
            Write-Host "No stale log files to prune."
        } else {
            $pruned = 0
            $skipped = 0
            foreach ($sf in $staleLogs) {
                try {
                    Remove-Item -LiteralPath $sf.FullName -Force -ErrorAction Stop
                    Write-Host "[PRUNED]  $($sf.Name)"
                    $pruned++
                } catch {
                    Write-Host "[SKIPPED] $($sf.Name) -> $($_.Exception.Message)"
                    $skipped++
                }
            }
            Write-Host "Log retention complete: Pruned=$pruned | Skipped=$skipped"
        }
    }

    Write-Host "`nPipeline log: $pipelineLog | Playwright log: $pwLog"
}
