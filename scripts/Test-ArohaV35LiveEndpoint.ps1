[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [int]$Port = 0,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$reportPath = Join-Path $logDir ("aroha_v35_live_endpoint_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".txt")
$out = New-Object System.Collections.Generic.List[string]

function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

function Invoke-ArohaJson {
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
            $reader = New-Object System.IO.StreamReader($webResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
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

Log-Line ("AROHA v35 LIVE PM2 & ENDPOINT VERIFICATION - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)

# 1. Verify server.cjs wiring & dist\v35 bundle exist
$serverCjs = Join-Path $RepoRoot "server.cjs"
$distBridge = Join-Path $RepoRoot "dist\v35\verification\TelemetryCheckpointBridge.js"
if (-not (Test-Path $serverCjs)) {
    Log-Line "[FAIL] server.cjs not found at $serverCjs" ([ConsoleColor]::Red)
    exit 1
}
$serverText = [System.IO.File]::ReadAllText($serverCjs, [System.Text.Encoding]::UTF8)
if ($serverText -notmatch "/api/checkpoint/telemetry") {
    Log-Line "[FAIL] server.cjs does not contain /api/checkpoint/telemetry yet. Run the server wiring patch first." ([ConsoleColor]::Red)
    exit 1
}
if (-not (Test-Path $distBridge)) {
    Log-Line "[FAIL] Missing compiled $distBridge. Run the dist\v35 build step first." ([ConsoleColor]::Red)
    exit 1
}

# 2. Detect target port (default 3013 or PORT from server.cjs)
if ($Port -le 0) {
    $Port = 3013
    if ($serverText -match 'PORT\s*\|\|\s*(\d{4,5})') {
        $Port = [int]$Matches[1]
    } elseif ($serverText -match 'listen\(\s*(\d{4,5})') {
        $Port = [int]$Matches[1]
    }
}
$baseUrl = "http://127.0.0.1:$Port"
Log-Line ("Target Base URL: " + $baseUrl) ([ConsoleColor]::Cyan)

# 3. Restart or Start aroha-matrix in PM2
Log-Line "`n=== 1. PM2 RESTART (aroha-matrix) ===" ([ConsoleColor]::Cyan)
$pm2Cmd = Get-Command pm2 -ErrorAction SilentlyContinue
if (-not $pm2Cmd) {
    Log-Line "[FAIL] pm2 not found on PATH." ([ConsoleColor]::Red)
    exit 1
}

$pm2JsonRaw = (& pm2 jlist 2>$null) -join ""
$hasApp = $false
if ($pm2JsonRaw) {
    try {
        $pm2List = $pm2JsonRaw | ConvertFrom-Json
        foreach ($proc in $pm2List) {
            if ($proc.name -eq "aroha-matrix") {
                $hasApp = $true
                break
            }
        }
    } catch {}
}

if ($hasApp) {
    (& pm2 restart aroha-matrix --update-env 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
} else {
    (& pm2 start server.cjs --name aroha-matrix 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
}

if ($LASTEXITCODE -ne 0) {
    Log-Line "[FAIL] PM2 command returned non-zero exit code ($LASTEXITCODE)." ([ConsoleColor]::Red)
    exit 1
}

# 4. Wait for localhost port readiness
Log-Line "`n=== 2. WAIT FOR PORT $Port READINESS ===" ([ConsoleColor]::Cyan)
$ready = $false
for ($attempt = 1; $attempt -le 20; $attempt++) {
    Start-Sleep -Milliseconds 500
    try {
        $probe = Invoke-ArohaJson -Method "GET" -Uri ($baseUrl + "/api/checkpoint/ledger")
        if ($probe.StatusCode -eq 200 -or $probe.StatusCode -eq 409) {
            $ready = $true
            Log-Line ("  Ready after " + ($attempt * 500) + " ms (HTTP " + $probe.StatusCode + ").") ([ConsoleColor]::Green)
            break
        }
    } catch {}
}

if (-not $ready) {
    Log-Line ("[FAIL] Timed out waiting for " + $baseUrl + "/api/checkpoint/ledger") ([ConsoleColor]::Red)
    (& pm2 logs aroha-matrix --lines 25 --nostream 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
    exit 1
}

# 5. Live HTTP Verification Sequence
Log-Line "`n=== 3. GET /api/checkpoint/ledger (BASELINE) ===" ([ConsoleColor]::Cyan)
$baseline = Invoke-ArohaJson -Method "GET" -Uri ($baseUrl + "/api/checkpoint/ledger")
$initialState = $baseline.Json.currentState
$initialCount = [int]$baseline.Json.verification.entryCount
Log-Line ("  HTTP " + $baseline.StatusCode + " | valid=" + $baseline.Json.verification.valid + " | state=" + $initialState + " | entries=" + $initialCount + " | headHash=" + $baseline.Json.headHash) ([ConsoleColor]::Green)

if ($baseline.Json.circuitTripped -eq $true) {
    Log-Line "  Circuit breaker was tripped; clearing before test..." ([ConsoleColor]::Yellow)
    $null = Invoke-ArohaJson -Method "POST" -Uri ($baseUrl + "/api/checkpoint/clear") -BodyJson "{}"
}

Log-Line "`n=== 4. POST /api/checkpoint/telemetry (VALID FRESH FRAME -> COMMITTED) ===" ([ConsoleColor]::Cyan)
$runId = (Get-Date -Format "yyyyMMddHHmmss")
$targetState = if ($initialState -eq "CALIBRATED") { "ACTIVE" } else { "CALIBRATED" }
$validPayload = @{
    eventId    = "live-smoke-ok-" + $runId
    channel    = "ws_relay_chladni"
    nodeSource = "localhost-smoke-test"
    actor      = "aroha-operator"
    fromState  = $initialState
    toState    = $targetState
    observedAt = (Get-Date).ToUniversalTime().ToString("o")
    payload    = @{
        freqHz    = 408.3
        mode      = "equilateral-60"
        coherent  = $true
    }
} | ConvertTo-Json -Depth 5

$resOk = Invoke-ArohaJson -Method "POST" -Uri ($baseUrl + "/api/checkpoint/telemetry") -BodyJson $validPayload
Log-Line ("  HTTP " + $resOk.StatusCode + " | outcome=" + $resOk.Json.outcome + " | committed=" + $resOk.Json.transition.committed + " | newState=" + $resOk.Json.transition.currentState + " | recordOutcome=" + $resOk.Json.transition.changeRecord.outcome) ([ConsoleColor]::Green)

if ($resOk.StatusCode -ne 200 -or $resOk.Json.transition.committed -ne $true) {
    Log-Line ("[FAIL] Expected HTTP 200 + committed=true. Body: " + $resOk.RawBody) ([ConsoleColor]::Red)
    exit 1
}

Log-Line "`n=== 5. POST /api/checkpoint/telemetry (STALE FRAME -> QUARANTINED) ===" ([ConsoleColor]::Cyan)
$stalePayload = @{
    eventId    = "live-smoke-stale-" + $runId
    channel    = "ws_relay_chladni"
    nodeSource = "localhost-smoke-test"
    actor      = "aroha-operator"
    fromState  = $targetState
    toState    = "LOCKED"
    observedAt = "2020-01-01T00:00:00.000Z"
    payload    = @{
        freqHz = 432.0
    }
} | ConvertTo-Json -Depth 5

$resStale = Invoke-ArohaJson -Method "POST" -Uri ($baseUrl + "/api/checkpoint/telemetry") -BodyJson $stalePayload
Log-Line ("  HTTP " + $resStale.StatusCode + " | outcome=" + $resStale.Json.outcome + " | committed=" + $resStale.Json.transition.committed + " | recordOutcome=" + $resStale.Json.transition.changeRecord.outcome) ([ConsoleColor]::Green)

if ($resStale.StatusCode -ne 409 -or $resStale.Json.outcome -ne "QUARANTINED") {
    Log-Line ("[FAIL] Expected HTTP 409 + outcome=QUARANTINED. Body: " + $resStale.RawBody) ([ConsoleColor]::Red)
    exit 1
}

Log-Line "`n=== 6. POST /api/checkpoint/clear & GET /api/checkpoint/ledger (FINAL VERIFY) ===" ([ConsoleColor]::Cyan)
$resClear = Invoke-ArohaJson -Method "POST" -Uri ($baseUrl + "/api/checkpoint/clear") -BodyJson "{}"
Log-Line ("  Clear HTTP " + $resClear.StatusCode + " | consecutiveDegraded=" + $resClear.Json.consecutiveDegradedTransitions + " | tripped=" + $resClear.Json.circuitTripped) ([ConsoleColor]::Green)

$finalLedger = Invoke-ArohaJson -Method "GET" -Uri ($baseUrl + "/api/checkpoint/ledger")
$finalCount = [int]$finalLedger.Json.verification.entryCount
Log-Line ("  Ledger HTTP " + $finalLedger.StatusCode + " | valid=" + $finalLedger.Json.verification.valid + " | entries=" + $finalCount + " (delta +" + ($finalCount - $initialCount) + ") | headHash=" + $finalLedger.Json.headHash) ([ConsoleColor]::Green)

if ($finalLedger.Json.verification.valid -ne $true -or $finalCount -ne ($initialCount + 2)) {
    Log-Line ("[FAIL] Ledger chain verification failed or entry count mismatch.") ([ConsoleColor]::Red)
    exit 1
}

[System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
Write-Host ("`n[PASS] All live PM2 & checkpoint endpoint checks passed. Log: " + $reportPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($out -join "`r`n")
        Write-Host "Copied live endpoint report to clipboard." -ForegroundColor Green
    } catch {}
}