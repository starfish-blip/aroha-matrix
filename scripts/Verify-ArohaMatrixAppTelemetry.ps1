[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [string]$AppName = "aroha-matrix-app",
    [int]$Port = 0,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot
$PSDefaultParameterValues["Invoke-WebRequest:UseBasicParsing"] = $true

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$reportPath = Join-Path $logDir ("aroha_v35_matrix_app_verify_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".txt")
$out = New-Object System.Collections.Generic.List[string]

function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

function Invoke-JsonEndpoint {
    param(
        [string]$Method,
        [string]$Uri,
        [string]$BodyJson = ""
    )
    try {
        if ($Method -eq "GET") {
            $resp = Invoke-WebRequest -Uri $Uri -Method Get -UseBasicParsing -TimeoutSec 10
        } else {
            $resp = Invoke-WebRequest -Uri $Uri -Method $Method -ContentType "application/json" -Body $BodyJson -UseBasicParsing -TimeoutSec 10
        }
        return [pscustomobject]@{
            StatusCode = [int]$resp.StatusCode
            RawBody    = $resp.Content
            Json       = ($resp.Content | ConvertFrom-Json)
        }
    } catch {
        $webResp = $_.Exception.Response
        if ($null -ne $webResp) {
            $code = [int]$webResp.StatusCode
            $stream = $webResp.GetResponseStream()
            $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
            $errBody = $reader.ReadToEnd()
            $reader.Close()
            $parsed = $null
            try { $parsed = $errBody | ConvertFrom-Json } catch {}
            return [pscustomobject]@{
                StatusCode = $code
                RawBody    = $errBody
                Json       = $parsed
            }
        }
        throw
    }
}

Log-Line ("AROHA v35 PM2 & CHECKPOINT ENDPOINT VERIFICATION - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)

# 1. Verify server.cjs route registration & compiled dist\v35 bundle
Log-Line "`n=== 1. PRE-FLIGHT CHECK (server.cjs & dist\v35) ===" ([ConsoleColor]::Cyan)
$serverCjs = Join-Path $RepoRoot "server.cjs"
if (-not (Test-Path $serverCjs)) {
    Log-Line "[FAIL] server.cjs not found at $serverCjs" ([ConsoleColor]::Red)
    exit 1
}

$serverRaw = [System.IO.File]::ReadAllText($serverCjs, [System.Text.Encoding]::UTF8)
if ($serverRaw -notmatch "/api/checkpoint/telemetry") {
    Log-Line "[FAIL] server.cjs does not contain /api/checkpoint/telemetry. Run the server.cjs wiring patch first." ([ConsoleColor]::Red)
    exit 1
}

if (Get-Command node -ErrorAction SilentlyContinue) {
    (& node --check $serverCjs 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
    if ($LASTEXITCODE -ne 0) {
        Log-Line "[FAIL] node --check server.cjs failed." ([ConsoleColor]::Red)
        exit 1
    }
    Log-Line "  [OK] node --check server.cjs passed." ([ConsoleColor]::Green)
}

$distBridge = Join-Path $RepoRoot "dist\v35\verification\TelemetryCheckpointBridge.js"
$distTsconfig = Join-Path $RepoRoot "dist\v35\tsconfig.build.json"
if (-not (Test-Path $distBridge)) {
    if (Test-Path $distTsconfig) {
        Log-Line "  Rebuilding dist\v35 bundle via local tsc.cmd..." ([ConsoleColor]::Yellow)
        & (Join-Path $RepoRoot "node_modules\.bin\tsc.cmd") -p $distTsconfig
        if ($LASTEXITCODE -ne 0) {
            Log-Line "[FAIL] Failed to compile dist\v35 bundle." ([ConsoleColor]::Red)
            exit 1
        }
    } else {
        Log-Line "[FAIL] Missing $distBridge and $distTsconfig." ([ConsoleColor]::Red)
        exit 1
    }
}
Log-Line "  [OK] Verified dist\v35 runtime bundle." ([ConsoleColor]::Green)

# 2. Restart aroha-matrix-app in PM2
Log-Line ("`n=== 2. RESTART PM2 PROCESS (" + $AppName + ") ===") ([ConsoleColor]::Cyan)
if (-not (Get-Command pm2 -ErrorAction SilentlyContinue)) {
    Log-Line "[FAIL] pm2 not found on PATH." ([ConsoleColor]::Red)
    exit 1
}

$jlistRaw = (& pm2 jlist 2>$null) -join ""
$appExists = $false
if ($jlistRaw) {
    try {
        $procs = $jlistRaw | ConvertFrom-Json
        foreach ($p in $procs) {
            if ($p.name -eq $AppName) {
                $appExists = $true
                break
            }
        }
    } catch {}
}

if ($appExists) {
    (& pm2 restart $AppName --update-env 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
} else {
    (& pm2 start $serverCjs --name $AppName 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
}

if ($LASTEXITCODE -ne 0) {
    Log-Line ("[FAIL] PM2 failed to restart/start " + $AppName + " (exit $LASTEXITCODE).") ([ConsoleColor]::Red)
    exit 1
}

# 3. Resolve listening port from PID / ecosystem / server.cjs (default 3013)
if ($Port -le 0) {
    Start-Sleep -Milliseconds 750
    $jlistAfter = (& pm2 jlist 2>$null) -join ""
    $appPid = 0
    if ($jlistAfter) {
        try {
            $procsAfter = $jlistAfter | ConvertFrom-Json
            foreach ($p in $procsAfter) {
                if ($p.name -eq $AppName -and $p.pid) {
                    $appPid = [int]$p.pid
                    break
                }
            }
        } catch {}
    }

    if ($appPid -gt 0 -and (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue)) {
        $listener = Get-NetTCPConnection -OwningProcess $appPid -State Listen -ErrorAction SilentlyContinue |
            Where-Object { $_.LocalAddress -in @("127.0.0.1", "0.0.0.0", "::", "::1") } |
            Select-Object -First 1
        if ($listener) {
            $Port = [int]$listener.LocalPort
        }
    }

    if ($Port -le 0) {
        $Port = 3013
        if ($serverRaw -match '(?:PORT\s*\|\|\s*|listen\(\s*)(\d{4,5})') {
            $Port = [int]$Matches[1]
        }
    }
}

$baseUrl = "http://127.0.0.1:$Port"
Log-Line ("  Resolved target URL: " + $baseUrl) ([ConsoleColor]::Yellow)

# 4. Poll GET /api/checkpoint/ledger until ready
Log-Line "`n=== 3. WAIT FOR ENDPOINT READINESS ===" ([ConsoleColor]::Cyan)
$ready = $false
for ($i = 1; $i -le 16; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $probe = Invoke-JsonEndpoint -Method "GET" -Uri ($baseUrl + "/api/checkpoint/ledger")
        if ($probe.StatusCode -eq 200 -or $probe.StatusCode -eq 409) {
            $ready = $true
            Log-Line ("  [OK] Ready in " + ($i * 500) + " ms (HTTP " + $probe.StatusCode + ").") ([ConsoleColor]::Green)
            break
        }
    } catch {}
}

if (-not $ready) {
    Log-Line ("[FAIL] Timed out waiting for " + $baseUrl + "/api/checkpoint/ledger") ([ConsoleColor]::Red)
    (& pm2 logs $AppName --lines 25 --nostream 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
    exit 1
}

# 5. Baseline GET /api/checkpoint/ledger
Log-Line "`n=== 4. GET /api/checkpoint/ledger (BASELINE) ===" ([ConsoleColor]::Cyan)
$baseline = Invoke-JsonEndpoint -Method "GET" -Uri ($baseUrl + "/api/checkpoint/ledger")
$initialState = [string]$baseline.Json.currentState
$initialCount = [int]$baseline.Json.verification.entryCount
Log-Line ("  HTTP " + $baseline.StatusCode + " | valid=" + $baseline.Json.verification.valid + " | state=" + $initialState + " | entries=" + $initialCount + " | headHash=" + $baseline.Json.headHash) ([ConsoleColor]::Green)

if ($baseline.Json.circuitTripped -eq $true) {
    Log-Line "  Circuit breaker was tripped; clearing via POST /api/checkpoint/clear..." ([ConsoleColor]::Yellow)
    $null = Invoke-JsonEndpoint -Method "POST" -Uri ($baseUrl + "/api/checkpoint/clear") -BodyJson "{}"
}

# 6. POST /api/checkpoint/telemetry (Valid Fresh Frame -> COMMITTED)
Log-Line "`n=== 5. POST /api/checkpoint/telemetry (FRESH FRAME -> COMMITTED) ===" ([ConsoleColor]::Cyan)
$runStamp = Get-Date -Format "yyyyMMddHHmmss"
$nextState = if ($initialState -eq "CALIBRATED") { "ACTIVE" } else { "CALIBRATED" }
$freshBody = @{
    eventId    = "pm2-verify-ok-" + $runStamp
    channel    = "ws_relay_chladni"
    nodeSource = "localhost-pm2-verify"
    actor      = "aroha-operator"
    fromState  = $initialState
    toState    = $nextState
    observedAt = (Get-Date).ToUniversalTime().ToString("o")
    payload    = @{
        freqHz   = 408.3
        mode     = "equilateral-60"
        coherent = $true
    }
} | ConvertTo-Json -Depth 5

$freshResp = Invoke-JsonEndpoint -Method "POST" -Uri ($baseUrl + "/api/checkpoint/telemetry") -BodyJson $freshBody
Log-Line ("  HTTP " + $freshResp.StatusCode + " | outcome=" + $freshResp.Json.outcome + " | committed=" + $freshResp.Json.transition.committed + " | state=" + $freshResp.Json.transition.currentState + " | record=" + $freshResp.Json.transition.changeRecord.outcome) ([ConsoleColor]::Green)

if ($freshResp.StatusCode -ne 200 -or $freshResp.Json.transition.committed -ne $true) {
    Log-Line ("[FAIL] Expected HTTP 200 + committed=true. Raw: " + $freshResp.RawBody) ([ConsoleColor]::Red)
    exit 1
}

# 7. POST /api/checkpoint/telemetry (Stale Frame -> QUARANTINED per Article II.3)
Log-Line "`n=== 6. POST /api/checkpoint/telemetry (STALE FRAME -> QUARANTINED) ===" ([ConsoleColor]::Cyan)
$staleBody = @{
    eventId    = "pm2-verify-stale-" + $runStamp
    channel    = "ws_relay_chladni"
    nodeSource = "localhost-pm2-verify"
    actor      = "aroha-operator"
    fromState  = $nextState
    toState    = "LOCKED"
    observedAt = "2020-01-01T00:00:00.000Z"
    payload    = @{
        freqHz = 432.0
    }
} | ConvertTo-Json -Depth 5

$staleResp = Invoke-JsonEndpoint -Method "POST" -Uri ($baseUrl + "/api/checkpoint/telemetry") -BodyJson $staleBody
Log-Line ("  HTTP " + $staleResp.StatusCode + " | outcome=" + $staleResp.Json.outcome + " | committed=" + $staleResp.Json.transition.committed + " | record=" + $staleResp.Json.transition.changeRecord.outcome) ([ConsoleColor]::Green)

if ($staleResp.StatusCode -ne 409 -or $staleResp.Json.outcome -ne "QUARANTINED") {
    Log-Line ("[FAIL] Expected HTTP 409 + outcome=QUARANTINED. Raw: " + $staleResp.RawBody) ([ConsoleColor]::Red)
    exit 1
}

# 8. Clear degraded counter & re-verify GET /api/checkpoint/ledger
Log-Line "`n=== 7. POST /api/checkpoint/clear & FINAL GET /api/checkpoint/ledger ===" ([ConsoleColor]::Cyan)
$clearResp = Invoke-JsonEndpoint -Method "POST" -Uri ($baseUrl + "/api/checkpoint/clear") -BodyJson "{}"
Log-Line ("  Clear HTTP " + $clearResp.StatusCode + " | degradedCount=" + $clearResp.Json.consecutiveDegradedTransitions + " | tripped=" + $clearResp.Json.circuitTripped) ([ConsoleColor]::Green)

$finalLedger = Invoke-JsonEndpoint -Method "GET" -Uri ($baseUrl + "/api/checkpoint/ledger")
$finalCount = [int]$finalLedger.Json.verification.entryCount
Log-Line ("  Ledger HTTP " + $finalLedger.StatusCode + " | valid=" + $finalLedger.Json.verification.valid + " | entries=" + $finalCount + " (delta +" + ($finalCount - $initialCount) + ") | headHash=" + $finalLedger.Json.headHash) ([ConsoleColor]::Green)

if ($finalLedger.Json.verification.valid -ne $true -or $finalCount -ne ($initialCount + 2)) {
    Log-Line "[FAIL] Ledger chain validation failed or entry count delta != +2." ([ConsoleColor]::Red)
    exit 1
}

[System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
Write-Host ("`n[PASS] aroha-matrix-app restarted and verified. Log: " + $reportPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($out -join "`r`n")
        Write-Host "Copied verification report to clipboard." -ForegroundColor Green
    } catch {}
}