[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [string]$ProdDomain = "starmaps13.com",
    [int]$WsPort = 8765,
    [int]$AppPort = 0,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot
$PSDefaultParameterValues["Invoke-WebRequest:UseBasicParsing"] = $true

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$reportPath = Join-Path $logDir ("aroha_v35_e2e_and_prod_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".txt")
$out = New-Object System.Collections.Generic.List[string]

function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

function Invoke-HttpProbe {
    param(
        [string]$Method = "GET",
        [string]$Uri,
        [string]$BodyJson = "",
        [int]$TimeoutSec = 15
    )
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        if ($Method -eq "GET") {
            $resp = Invoke-WebRequest -Uri $Uri -Method Get -UseBasicParsing -TimeoutSec $TimeoutSec -MaximumRedirection 5
        } else {
            $resp = Invoke-WebRequest -Uri $Uri -Method $Method -ContentType "application/json" -Body $BodyJson -UseBasicParsing -TimeoutSec $TimeoutSec
        }
        $sw.Stop()
        $parsed = $null
        try { $parsed = $resp.Content | ConvertFrom-Json } catch {}
        return [pscustomobject]@{
            Ok          = $true
            StatusCode  = [int]$resp.StatusCode
            ElapsedMs   = $sw.ElapsedMilliseconds
            Bytes       = if ($resp.RawContentLength -ge 0) { $resp.RawContentLength } else { $resp.Content.Length }
            ContentType = [string]$resp.Headers["Content-Type"]
            Server      = [string]$resp.Headers["Server"]
            VercelId    = [string]$resp.Headers["X-Vercel-Id"]
            RawBody     = $resp.Content
            Json        = $parsed
            Error       = ""
        }
    } catch {
        $sw.Stop()
        $webResp = $_.Exception.Response
        if ($null -ne $webResp) {
            $code = [int]$webResp.StatusCode
            $errBody = ""
            try {
                $reader = New-Object System.IO.StreamReader($webResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
                $errBody = $reader.ReadToEnd()
                $reader.Close()
            } catch {}
            $parsed = $null
            try { $parsed = $errBody | ConvertFrom-Json } catch {}
            return [pscustomobject]@{
                Ok          = $false
                StatusCode  = $code
                ElapsedMs   = $sw.ElapsedMilliseconds
                Bytes       = $errBody.Length
                ContentType = [string]$webResp.Headers["Content-Type"]
                Server      = [string]$webResp.Headers["Server"]
                VercelId    = [string]$webResp.Headers["X-Vercel-Id"]
                RawBody     = $errBody
                Json        = $parsed
                Error       = $_.Exception.Message
            }
        }
        return [pscustomobject]@{
            Ok          = $false
            StatusCode  = 0
            ElapsedMs   = $sw.ElapsedMilliseconds
            Bytes       = 0
            ContentType = ""
            Server      = ""
            VercelId    = ""
            RawBody     = ""
            Json        = $null
            Error       = $_.Exception.Message
        }
    }
}

Log-Line ("AROHA v35 E2E RELAY-TO-LEDGER & PRODUCTION SMOKE TEST - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)

# ============================================================================
# TRACK 1: END-TO-END WEBSOCKET (8765) -> SERVER.CJS -> PUNA LEDGER
# ============================================================================
Log-Line "`n=== 1. END-TO-END WEBSOCKET (ws_relay.py) -> PUNA LEDGER ===" ([ConsoleColor]::Cyan)

if ($AppPort -le 0) {
    if ((Get-Command pm2 -ErrorAction SilentlyContinue) -and (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue)) {
        $jlist = (& pm2 jlist 2>$null) -join ""
        if ($jlist -match '"name"\s*:\s*"aroha-matrix-app".*?"pid"\s*:\s*(\d+)') {
            $appPid = [int]$Matches[1]
            $conn = Get-NetTCPConnection -OwningProcess $appPid -State Listen -ErrorAction SilentlyContinue |
                Where-Object { $_.LocalAddress -in @("127.0.0.1", "0.0.0.0", "::", "::1") } |
                Select-Object -First 1
            if ($conn) {
                $AppPort = [int]$conn.LocalPort
            }
        }
    }
    if ($AppPort -le 0) {
        $AppPort = 3013
        $srvPath = Join-Path $RepoRoot "server.cjs"
        if (Test-Path $srvPath) {
            $srvText = [System.IO.File]::ReadAllText($srvPath, [System.Text.Encoding]::UTF8)
            if ($srvText -match '(?:PORT\s*\|\|\s*|listen\(\s*)(\d{4,5})') {
                $AppPort = [int]$Matches[1]
            }
        }
    }
}

$appBase = "http://127.0.0.1:$AppPort"
$ledgerUri = "$appBase/api/checkpoint/ledger"
$clearUri = "$appBase/api/checkpoint/clear"
Log-Line ("  App Ledger Endpoint : " + $ledgerUri)
Log-Line ("  WebSocket Relay     : ws://127.0.0.1:" + $WsPort)

$baseline = Invoke-HttpProbe -Method "GET" -Uri $ledgerUri -TimeoutSec 6
if ($baseline.StatusCode -ne 200 -and $baseline.StatusCode -ne 409) {
    Log-Line ("[FAIL] Local checkpoint endpoint unreachable (" + $baseline.Error + "). Ensure aroha-matrix-app is running.") ([ConsoleColor]::Red)
} else {
    if ($baseline.Json.circuitTripped -eq $true) {
        Log-Line "  Circuit breaker was tripped; clearing before E2E WebSocket probe..." ([ConsoleColor]::Yellow)
        $null = Invoke-HttpProbe -Method "POST" -Uri $clearUri -BodyJson "{}" -TimeoutSec 6
        $baseline = Invoke-HttpProbe -Method "GET" -Uri $ledgerUri -TimeoutSec 6
    }

    $beforeCount = [int]$baseline.Json.verification.entryCount
    $currState = [string]$baseline.Json.currentState
    $targetState = if ($currState -eq "ACTIVE") { "CALIBRATED" } else { "ACTIVE" }
    Log-Line ("  Baseline            : entries=" + $beforeCount + " | state=" + $currState + " | valid=" + $baseline.Json.verification.valid)

    $pyCmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pyCmd) {
        Log-Line "[FAIL] python runtime not found on PATH for WebSocket probe." ([ConsoleColor]::Red)
    } else {
        $wsEventId = "ws-e2e-" + (Get-Date -Format "yyyyMMddHHmmss")
        $pyScriptLines = @(
            'import base64, json, os, socket, sys',
            'host, port = "127.0.0.1", int(sys.argv[1])',
            'event_id, from_state, to_state = sys.argv[2], sys.argv[3], sys.argv[4]',
            'key = base64.b64encode(os.urandom(16)).decode("ascii")',
            'req = (',
            '    f"GET / HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\n"',
            '    f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"',
            ').encode("ascii")',
            'body = json.dumps({',
            '    "eventId": event_id,',
            '    "channel": "ws_relay_e2e",',
            '    "node": "stokes-valley-node",',
            '    "peerId": "aroha-e2e-test",',
            '    "fromState": from_state,',
            '    "toState": to_state,',
            '    "freqHz": 408.3,',
            '    "mode": "equilateral-60"',
            '}).encode("utf-8")',
            'mask = os.urandom(4)',
            'masked = bytes(body[i] ^ mask[i % 4] for i in range(len(body)))',
            'frame = bytearray([0x81, 0x80 | len(body)]) + mask + masked',
            'with socket.create_connection((host, port), timeout=5) as s:',
            '    s.sendall(req)',
            '    hs = s.recv(1024).decode("utf-8", errors="ignore")',
            '    if "101" not in hs:',
            '        print("HANDSHAKE_FAIL:" + hs.splitlines()[0] if hs else "EMPTY")',
            '        sys.exit(1)',
            '    s.sendall(bytes(frame))',
            '    s.sendall(b"\x88\x80" + os.urandom(4))',
            'print("SENT_OK:" + event_id)'
        )
        $tmpPy = Join-Path $env:TEMP ("aroha_ws_e2e_" + [guid]::NewGuid().ToString("N") + ".py")
        [System.IO.File]::WriteAllText($tmpPy, ($pyScriptLines -join "`n"), $utf8NoBom)

        $pyOut = ""
        $pyExit = 1
        try {
            $pyOut = (& python $tmpPy $WsPort $wsEventId $currState $targetState 2>&1) -join " "
            $pyExit = $LASTEXITCODE
        } finally {
            Remove-Item -Path $tmpPy -Force -ErrorAction SilentlyContinue
        }

        if ($pyExit -ne 0) {
            Log-Line ("  [FAIL] WebSocket frame send failed: " + $pyOut) ([ConsoleColor]::Red)
        } else {
            Log-Line ("  WebSocket Frame     : " + $pyOut) ([ConsoleColor]::Green)

            $landed = $false
            $afterProbe = $null
            for ($attempt = 1; $attempt -le 10; $attempt++) {
                Start-Sleep -Milliseconds 300
                $afterProbe = Invoke-HttpProbe -Method "GET" -Uri $ledgerUri -TimeoutSec 6
                if ($afterProbe.Json -and [int]$afterProbe.Json.verification.entryCount -gt $beforeCount) {
                    $landed = $true
                    break
                }
            }

            if ($landed) {
                $afterCount = [int]$afterProbe.Json.verification.entryCount
                $latestEntry = $afterProbe.Json.recentEntries | Select-Object -Last 1
                $recOutcome = if ($latestEntry.changeRecord) { $latestEntry.changeRecord.outcome } else { "<none>" }
                Log-Line ("  [PASS] Ledger updated: entries=" + $afterCount + " (+" + ($afterCount - $beforeCount) + ") | checkpoint=" + $latestEntry.checkpointId + " | outcome=" + $latestEntry.outcome + " | changeRecord=" + $recOutcome) ([ConsoleColor]::Green)
                Log-Line ("         New Head Hash : " + $afterProbe.Json.headHash) ([ConsoleColor]::Green)
            } else {
                Log-Line ("  [WARN] Frame sent to port $WsPort, but entryCount remained $beforeCount after 3s. Check AROHA_CHECKPOINT_URL in ws_relay.py.") ([ConsoleColor]::Yellow)
            }
        }
    }

    $inspectLedgerScript = Join-Path $RepoRoot "scripts\Inspect-PunaLedger.ps1"
    if (Test-Path $inspectLedgerScript) {
        Log-Line "`n--- Latest 2 Ledger Entries (Inspect-PunaLedger.ps1 -Tail 2) ---" ([ConsoleColor]::Yellow)
        (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $inspectLedgerScript -Tail 2 2>&1) | ForEach-Object {
            Log-Line ("  " + $_.ToString())
        }
    }
}

# ============================================================================
# TRACK 2: PRODUCTION DNS & CLEAN ROUTE SMOKE TEST (starmaps13.com)
# ============================================================================
Log-Line ("`n=== 2. PRODUCTION DNS & ROUTE SMOKE TEST (https://" + $ProdDomain + ") ===") ([ConsoleColor]::Cyan)

if (Get-Command Resolve-DnsName -ErrorAction SilentlyContinue) {
    foreach ($dnsHost in @($ProdDomain, ("www." + $ProdDomain))) {
        try {
            $recs = Resolve-DnsName -Name $dnsHost -ErrorAction Stop | Where-Object { $_.QueryType -in @("A", "CNAME") }
            $summaryParts = @()
            foreach ($r in $recs) {
                if ($r.QueryType -eq "A") {
                    $targetTag = if ($r.IPAddress -like "185.199.*") { "GitHub-Pages" } elseif ($r.IPAddress -eq "76.76.21.21") { "Vercel" } else { "Other" }
                    $summaryParts += ("A=" + $r.IPAddress + " (" + $targetTag + ")")
                } elseif ($r.QueryType -eq "CNAME") {
                    $summaryParts += ("CNAME=" + $r.NameHost)
                }
            }
            Log-Line ("  DNS " + $dnsHost.PadRight(20) + " -> " + ($summaryParts -join ", "))
        } catch {
            Log-Line ("  DNS " + $dnsHost.PadRight(20) + " -> lookup error: " + $_.Exception.Message) ([ConsoleColor]::Yellow)
        }
    }
}

Log-Line ""
$routes = @("/", "/checkin", "/workstation", "/journey", "/onboarding")
foreach ($route in $routes) {
    $url = "https://" + $ProdDomain + $route
    $res = Invoke-HttpProbe -Method "GET" -Uri $url -TimeoutSec 15
    $srvTag = if ($res.VercelId) { "Vercel (" + $res.VercelId + ")" } elseif ($res.Server) { $res.Server } else { "unknown-server" }
    if ($res.StatusCode -eq 200) {
        Log-Line ("  [OK]   " + $route.PadRight(14) + " -> HTTP 200 | " + $res.Bytes + " B | " + $res.ElapsedMs + " ms | " + $res.ContentType + " | " + $srvTag) ([ConsoleColor]::Green)
    } else {
        Log-Line ("  [FAIL] " + $route.PadRight(14) + " -> HTTP " + $res.StatusCode + " | " + $res.ElapsedMs + " ms | " + $srvTag + " | " + $res.Error) ([ConsoleColor]::Red)
    }
}

[System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
Write-Host ("`nSaved combined E2E & production smoke report (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($out -join "`r`n")
        Write-Host "Copied report to clipboard." -ForegroundColor Green
    } catch {}
}