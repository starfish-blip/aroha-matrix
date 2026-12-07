param(
    [Parameter(Mandatory = $false)]
    [int]$RelayPort = 8765,

    [Parameter(Mandatory = $false)]
    [int]$HttpPort = 8090,

    [Parameter(Mandatory = $false)]
    [string]$TailscaleIp = '100.64.150.117'
)

$ErrorActionPreference = 'Stop'
$repoRoot = 'C:\Users\terry\aroha-matrix'
$targetHtml = Join-Path $repoRoot 'public\chladni_live.html'
$relayScript = Join-Path $repoRoot 'ws_relay.py'

if (-not (Test-Path $targetHtml)) {
    throw "Target page not found: $targetHtml"
}
if (-not (Test-Path $relayScript)) {
    throw "Relay script not found: $relayScript"
}

# Start ws_relay.py if RelayPort is not yet listening
$wsListener = Get-NetTCPConnection -LocalPort $RelayPort -State Listen -ErrorAction SilentlyContinue
if (-not $wsListener) {
    Write-Host "[INFO] Starting ws_relay.py on port $RelayPort..." -ForegroundColor Yellow
    Start-Process -FilePath 'python' `
        -ArgumentList "`"$relayScript`"" `
        -WorkingDirectory $repoRoot `
        -WindowStyle Minimized | Out-Null
    Start-Sleep -Seconds 2
    $wsListener = Get-NetTCPConnection -LocalPort $RelayPort -State Listen -ErrorAction SilentlyContinue
}

if ($wsListener) {
    Write-Host "[OK] ws_relay.py listening on TCP $RelayPort (PID $($wsListener[0].OwningProcess))" -ForegroundColor Green
} else {
    Write-Warning "Port $RelayPort is still not listening."
}

# Ensure static HTTP server is serving C:\Users\terry\aroha-matrix on HttpPort
$httpListener = Get-NetTCPConnection -LocalPort $HttpPort -State Listen -ErrorAction SilentlyContinue
if (-not $httpListener) {
    Write-Host "[INFO] Starting static HTTP server on 0.0.0.0:$HttpPort serving $repoRoot ..." -ForegroundColor Yellow
    Start-Process -FilePath 'python' `
        -ArgumentList "-m http.server $HttpPort --bind 0.0.0.0 --directory `"$repoRoot`"" `
        -WorkingDirectory $repoRoot `
        -WindowStyle Minimized | Out-Null
    Start-Sleep -Seconds 1
    $httpListener = Get-NetTCPConnection -LocalPort $HttpPort -State Listen -ErrorAction SilentlyContinue
}

if ($httpListener) {
    Write-Host "[OK] HTTP server listening on TCP $HttpPort (PID $($httpListener[0].OwningProcess))" -ForegroundColor Green
}

$tsPageUrl = "http://${TailscaleIp}:${HttpPort}/public/chladni_live.html"
$tsWsUrl   = "ws://${TailscaleIp}:${RelayPort}"
$localUrl  = "http://127.0.0.1:${HttpPort}/public/chladni_live.html"

Write-Host "`n=== TWO-DEVICE LIVE DRIFT TEST (TAILSCALE $TailscaleIp) ===" -ForegroundColor Cyan
Write-Host "Device 1 (Laptop)       : $localUrl"
Write-Host "Device 2 (S24 Ultra/TS) : $tsPageUrl"
Write-Host "WebSocket Relay URL     : $tsWsUrl" -ForegroundColor Green
Write-Host "In the dock on BOTH devices: set WS URL to $tsWsUrl and tap WS, then move/dwell to observe PEER drift." -ForegroundColor Yellow