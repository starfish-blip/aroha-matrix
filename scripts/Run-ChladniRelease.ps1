$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$repoRoot = 'C:\dev\aroha\aroha-matrix'

if (-not (Test-Path $repoRoot)) { throw "Repository not found at $repoRoot" }

Push-Location $repoRoot
try {
    # =========================================================================
    # 1. Patch PowerShell 5.1 Quote Stripping on node -e & Run Verify Chain
    # =========================================================================
    Write-Host "[1/6] Patching Base64 node -e wrapper in scripts\Verify-ArohaV35Chain.ps1..." -ForegroundColor Cyan
    $verifyScript = Join-Path $repoRoot 'scripts\Verify-ArohaV35Chain.ps1'
    if (-not (Test-Path $verifyScript)) { throw "Missing $verifyScript" }

    $verifyContent = [System.IO.File]::ReadAllText($verifyScript, $utf8NoBom)

    # 1a. Multi-line backtick-continued node -e / --eval $Var
    $multiNodePattern = '(?m)^([ \t]*)((?:[^\r\n]*?[ \t])?(?:&\s+)?(?:"[^"\r\n]*node(?:\.exe)?"|\bnode(?:\.exe)?\b)[ \t]*`\r?\n(?:[ \t]+[^\r\n]*`\r?\n)*?[ \t]+(?:-e|--eval)(?:[ \t]+|[ \t]*`\r?\n[ \t]+))"?(\$[A-Za-z_][A-Za-z0-9_]*)"?([^\r\n]*)'
    $verifyUpdated = [regex]::Replace(
        $verifyContent,
        $multiNodePattern,
        [System.Text.RegularExpressions.MatchEvaluator]{
            param($m)
            $indent = $m.Groups[1].Value
            $prefix = $m.Groups[2].Value
            $varRef = $m.Groups[3].Value
            $suffix = $m.Groups[4].Value
            return $indent + '$env:__AROHA_EVAL_B64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(' + $varRef + "))`r`n" +
                   $indent + $prefix + '"eval(Buffer.from(process.env.__AROHA_EVAL_B64,''base64'').toString(''utf8''))"' + $suffix
        }
    )

    # 1b. Single-line node -e / --eval $Var
    $singleNodePattern = '(?m)^([ \t]*)([^\r\n]*?\bnode(?:\.exe)?\b[^\r\n]*?[ \t]+(?:-e|--eval)[ \t]+)"?(\$[A-Za-z_][A-Za-z0-9_]*)"?([^\r\n]*)'
    $verifyUpdated = [regex]::Replace(
        $verifyUpdated,
        $singleNodePattern,
        [System.Text.RegularExpressions.MatchEvaluator]{
            param($m)
            $indent = $m.Groups[1].Value
            $prefix = $m.Groups[2].Value
            $varRef = $m.Groups[3].Value
            $suffix = $m.Groups[4].Value
            return $indent + '$env:__AROHA_EVAL_B64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(' + $varRef + "))`r`n" +
                   $indent + $prefix + '"eval(Buffer.from(process.env.__AROHA_EVAL_B64,''base64'').toString(''utf8''))"' + $suffix
        }
    )

    if ($verifyUpdated -ne $verifyContent) {
        [System.IO.File]::WriteAllText($verifyScript, $verifyUpdated, $utf8NoBom)
        Write-Host "  + Patched Base64 node -e wrapper (UTF-8 No BOM)" -ForegroundColor Green
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        git diff -- scripts/Verify-ArohaV35Chain.ps1
        $ErrorActionPreference = $prevEap
    } elseif ($verifyContent -match '__AROHA_EVAL_B64') {
        Write-Host "  + Base64 node -e wrapper already present." -ForegroundColor DarkGray
    } else {
        Write-Host "  ! No node -e `$Var pattern matched; lines 215-232:" -ForegroundColor Yellow
        $lines = $verifyContent -split "\r?\n"
        for ($i = 214; $i -lt [Math]::Min(232, $lines.Count); $i++) {
            Write-Host ("  {0,3}: {1}" -f ($i + 1), $lines[$i]) -ForegroundColor DarkGray
        }
    }

    Write-Host "  Re-running Verify-ArohaV35Chain.ps1..." -ForegroundColor DarkCyan
    & $verifyScript
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
        throw "Verify-ArohaV35Chain.ps1 failed with exit code $LASTEXITCODE"
    }
    Write-Host "  + Verify-ArohaV35Chain.ps1 passed." -ForegroundColor Green

    # =========================================================================
    # 2. Inspect PM2 Processes & TCP Listeners (3013, 8000, 8085, 8090, 8765)
    # =========================================================================
    Write-Host "[2/6] Checking PM2 processes and TCP ports..." -ForegroundColor Cyan
    if (Get-Command pm2 -ErrorAction SilentlyContinue) {
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        pm2 list
        $ErrorActionPreference = $prevEap
    } else {
        Write-Warning "PM2 not found in PATH."
    }

    $portReport = foreach ($p in @(3013, 8000, 8085, 8090, 8765)) {
        $conn = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        $procName = ''
        $procId = ''
        if ($conn) {
            $procId = $conn.OwningProcess
            $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
            if ($proc) { $procName = $proc.ProcessName }
        }
        [PSCustomObject]@{
            Port      = $p
            Status    = if ($conn) { 'LISTENING' } else { 'DOWN' }
            PID       = $procId
            Process   = $procName
            LocalAddr = if ($conn) { $conn.LocalAddress } else { '' }
        }
    }
    $portReport | Format-Table -AutoSize

    # =========================================================================
    # 3. Wire ws_relay.py WebSocket Telemetry Bridge into chladni_live.html
    # =========================================================================
    Write-Host "[3/6] Wiring ws_relay.py WebSocket telemetry bridge..." -ForegroundColor Cyan
    $htmlTargets = @(
        (Join-Path $repoRoot 'public\chladni_live.html'),
        (Join-Path $repoRoot 'chladni_live.html')
    ) | Where-Object { Test-Path $_ }

    $wsBridgeBlock = @(
        '<script id="aroha-ws-relay-bridge">'
        '// AROHA_WS_RELAY_INSTALLED'
        '(() => {'
        '  if (window.__arohaWsRelayActive) return;'
        '  window.__arohaWsRelayActive = true;'
        '  window.arohaUboData = window.arohaUboData || new Float32Array(12);'
        '  const ubo = window.arohaUboData;'
        '  const host = window.location.hostname || "127.0.0.1";'
        '  const isHttps = window.location.protocol === "https:";'
        '  const relayCandidates = isHttps ? [] : ['
        '    "ws://" + host + ":8090/ws/telemetry",'
        '    "ws://" + host + ":8765",'
        '    "ws://127.0.0.1:8090/ws/telemetry",'
        '    "ws://127.0.0.1:8765",'
        '    "ws://100.64.150.117:8090/ws/telemetry"'
        '  ];'
        '  let ws = null, candidateIdx = 0, lastSentSig = "";'
        '  function connectRelay() {'
        '    if (!relayCandidates.length) return;'
        '    const url = relayCandidates[candidateIdx % relayCandidates.length];'
        '    try { ws = new WebSocket(url); } catch (_) { candidateIdx++; setTimeout(connectRelay, 3000); return; }'
        '    ws.onopen = () => {'
        '      window.__arohaWsRelayUrl = url;'
        '      ws.send(JSON.stringify({ type: "hello", source: "chladni_live", carrierHz: 408.3, ts: Date.now() }));'
        '    };'
        '    ws.onmessage = (evt) => {'
        '      try {'
        '        const msg = JSON.parse(evt.data);'
        '        if (typeof msg.morseGate === "number") ubo[11] = Math.max(0, Math.min(1, msg.morseGate));'
        '        if (Array.isArray(msg.uboSlots) && msg.uboSlots.length === 12) {'
        '          for (let i = 0; i < 12; i++) { if (Number.isFinite(msg.uboSlots[i])) ubo[i] = msg.uboSlots[i]; }'
        '        }'
        '        if (msg.cc && typeof msg.val === "number" && typeof window.handleMidiMessage === "function") {'
        '          window.handleMidiMessage({ data: [0xB0, msg.cc, msg.val] });'
        '        }'
        '      } catch (_) {}'
        '    };'
        '    ws.onclose = () => { ws = null; candidateIdx++; setTimeout(connectRelay, 2500); };'
        '    ws.onerror = () => { if (ws) { try { ws.close(); } catch (_) {} } };'
        '  }'
        '  setInterval(() => {'
        '    if (!ws || ws.readyState !== WebSocket.OPEN) return;'
        '    const sig = [ubo[7], ubo[8], ubo[9], ubo[10], ubo[11]].map((n) => Number(n || 0).toFixed(3)).join("|");'
        '    if (sig === lastSentSig) return;'
        '    lastSentSig = sig;'
        '    ws.send(JSON.stringify({ type: "aroha_ubo_telemetry", carrierHz: 408.3, slots: Array.from(ubo), morse408_3Hz: ubo[11], ts: performance.now() }));'
        '  }, 33);'
        '  connectRelay();'
        '})();'
        '</script>'
    ) -join "`r`n"

    foreach ($htmlFile in $htmlTargets) {
        $content = [System.IO.File]::ReadAllText($htmlFile, $utf8NoBom)
        if ($content -notmatch 'AROHA_WS_RELAY_INSTALLED') {
            if ($content -match '</body>') {
                $content = $content -replace '</body>', "$wsBridgeBlock`r`n</body>"
            } else {
                $content += "`r`n$wsBridgeBlock"
            }
            [System.IO.File]::WriteAllText($htmlFile, $content, $utf8NoBom)
            Write-Host "  + Injected ws_relay.py bridge into $htmlFile (UTF-8 No BOM)" -ForegroundColor Green
        } else {
            Write-Host "  + ws_relay.py bridge already present in $htmlFile" -ForegroundColor DarkGray
        }
    }

    # =========================================================================
    # 4. Sanitize, Commit & Push Verified Changes to origin main
    # =========================================================================
    Write-Host "[4/6] Running sanitizer, committing, and pushing to origin main..." -ForegroundColor Cyan
    $sanitizer = Join-Path $repoRoot 'scripts\Sanitize-ArohaV35Sources.ps1'
    if (Test-Path $sanitizer) { & $sanitizer }

    $stagePaths = @('scripts/Verify-ArohaV35Chain.ps1')
    if (Test-Path (Join-Path $repoRoot 'public\chladni_live.html')) { $stagePaths += 'public/chladni_live.html' }
    if (Test-Path (Join-Path $repoRoot 'chladni_live.html'))        { $stagePaths += 'chladni_live.html' }

    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    git add -- $stagePaths
    $staged = git diff --cached --name-only
    if ($staged) {
        git commit -m "fix(v35): fix PS5.1 node -e quoting and wire ws_relay.py bridge in chladni_live"
        if ($LASTEXITCODE -ne 0) { $ErrorActionPreference = $prevEap; throw "git commit failed" }
        Write-Host "  + Committed: $($staged -join ', ')" -ForegroundColor Green
    } else {
        Write-Host "  + No new staged changes to commit." -ForegroundColor DarkGray
    }

    git push origin main
    $pushExit = $LASTEXITCODE
    git log -n 5 --oneline --decorate
    $ErrorActionPreference = $prevEap
    if ($pushExit -ne 0) { throw "git push origin main failed with exit code $pushExit" }

    # =========================================================================
    # 5. Deploy aroha-matrix to Vercel Production & Re-bind starmaps13.com Aliases
    # =========================================================================
    Write-Host "[5/6] Deploying aroha-matrix to Vercel production..." -ForegroundColor Cyan
    if (-not (Get-Command vercel -ErrorAction SilentlyContinue)) { throw "Vercel CLI not found in PATH." }

    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $vercelOutput = vercel --prod --yes 2>&1
    $vercelExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEap

    $vercelOutput | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
    if ($vercelExit -ne 0) { throw "vercel --prod --yes failed with exit code $vercelExit" }

    $vercelUrl = ($vercelOutput | Out-String) -split "\r?\n" |
        Where-Object { $_ -match 'https://[a-zA-Z0-9\-]+\.vercel\.app' } |
        ForEach-Object { if ($_ -match '(https://[a-zA-Z0-9\-]+\.vercel\.app)') { $Matches[1] } } |
        Select-Object -Last 1

    if ($vercelUrl) {
        Write-Host "  + Production deployment URL: $vercelUrl" -ForegroundColor Green
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        foreach ($aliasDomain in @('starmaps13.com', 'www.starmaps13.com')) {
            Write-Host "  Assigning alias $aliasDomain -> $vercelUrl ..." -ForegroundColor DarkCyan
            vercel alias set $vercelUrl $aliasDomain 2>&1 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
        }
        $ErrorActionPreference = $prevEap
    }

    # =========================================================================
    # 6. Inspect starmaps13.com DNS, Vercel Domains & Live HTTP 200 Endpoints
    # =========================================================================
    Write-Host "[6/6] Verifying DNS, Vercel domain state, and HTTP 200 routes..." -ForegroundColor Cyan
    foreach ($domain in @('starmaps13.com', 'www.starmaps13.com')) {
        Write-Host "  DNS lookup for ${domain}:" -ForegroundColor DarkCyan
        try {
            Resolve-DnsName -Name $domain -ErrorAction Stop |
                Select-Object Name, Type, TTL, IPAddress, NameHost |
                Format-Table -AutoSize
        } catch {
            Write-Warning "  Resolve-DnsName failed for ${domain}: $($_.Exception.Message)"
        }
    }

    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    vercel domains inspect starmaps13.com 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
    $ErrorActionPreference = $prevEap

    Start-Sleep -Seconds 4
    $probeUrls = @('https://starmaps13.com/chladni_live.html', 'https://starmaps13.com/checkin.html')
    if ($vercelUrl) { $probeUrls = @("$vercelUrl/chladni_live.html", "$vercelUrl/checkin.html") + $probeUrls }

    $probeResults = foreach ($u in $probeUrls) {
        try {
            $r = Invoke-WebRequest -Uri $u -Method Get -UseBasicParsing -TimeoutSec 15
            [PSCustomObject]@{
                URL         = $u
                Status      = [int]$r.StatusCode
                VercelCache = ($r.Headers['X-Vercel-Cache'] -join ',')
                Result      = if ([int]$r.StatusCode -eq 200) { 'PASS' } else { 'FAIL' }
            }
        } catch {
            $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
            [PSCustomObject]@{ URL = $u; Status = $code; VercelCache = 'ERROR'; Result = 'FAIL' }
        }
    }
    $probeResults | Format-Table -AutoSize
} finally {
    Pop-Location
}