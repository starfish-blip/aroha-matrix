[CmdletBinding()]
param(
    [string]$ExpectedPm2 = 'aroha-matrix-app,aroha-fastapi,aroha-ws-relay',
    [string]$Ports       = '8080,8000,8765',
    [int]$ExpressPort    = 8080,
    [int]$FastApiPort    = 8000,
    [string]$WsUrl       = 'ws://127.0.0.1:8765',
    [int]$TimeoutSec     = 4
)

$ErrorActionPreference = 'Stop'
$results = New-Object System.Collections.Generic.List[object]

function Add-Check {
    param([string]$Category, [string]$Target, [bool]$Passed, [string]$Detail)
    $results.Add([pscustomobject]@{
        Category = $Category
        Target   = $Target
        Status   = if ($Passed) { 'PASS' } else { 'FAIL' }
        Detail   = $Detail
    })
}

$pm2Names = $ExpectedPm2.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
$portList = $Ports.Split(',')       | ForEach-Object { [int]$_.Trim() }

# 1. PM2 Process Audit (parsed via Node to avoid PS 5.1 duplicate-key ConvertFrom-Json bug)
try {
    $nodeJs = "const fs=require('fs');const d=JSON.parse(fs.readFileSync(0,'utf8'));console.log(JSON.stringify(d.map(p=>({name:p.name,pid:p.pid,status:p.pm2_env&&p.pm2_env.status,restarts:p.pm2_env&&p.pm2_env.restart_time}))));"
    $pm2Json = (& pm2 jlist 2>$null | Out-String) | & node -e $nodeJs
    $pm2List = if ($pm2Json) { $pm2Json | ConvertFrom-Json } else { @() }
    foreach ($name in $pm2Names) {
        $proc = $pm2List | Where-Object { $_.name -eq $name } | Select-Object -First 1
        if ($null -eq $proc) {
            Add-Check 'PM2' $name $false 'Not registered in PM2'
        } else {
            $isOnline = ($proc.status -eq 'online')
            Add-Check 'PM2' $name $isOnline ("status=$($proc.status), pid=$($proc.pid), restarts=$($proc.restarts)")
        }
    }
} catch {
    Add-Check 'PM2' 'pm2 jlist' $false $_.Exception.Message
}

# 2. TCP Port Listeners
foreach ($port in $portList) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($conns) {
        $owners = ($conns | ForEach-Object {
            $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
            "$($_.LocalAddress):$port (PID $($_.OwningProcess) $($p.ProcessName))"
        }) -join '; '
        Add-Check 'Port' "TCP/$port" $true $owners
    } else {
        Add-Check 'Port' "TCP/$port" $false 'No LISTEN socket found'
    }
}

# 3. HTTP /health Probes
$httpTargets = @(
    @{ Name = "aroha-matrix-app ($ExpressPort)"; Url = "http://127.0.0.1:$ExpressPort/health" },
    @{ Name = "aroha-fastapi ($FastApiPort)";    Url = "http://127.0.0.1:$FastApiPort/health" }
)
foreach ($t in $httpTargets) {
    try {
        $resp = Invoke-WebRequest -Uri $t.Url -UseBasicParsing -TimeoutSec $TimeoutSec
        $ok = ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 300)
        Add-Check 'HTTP' $t.Name $ok ("HTTP $($resp.StatusCode)")
    } catch {
        Add-Check 'HTTP' $t.Name $false $_.Exception.Message
    }
}

# 4. ws_relay.py Process & WebSocket Handshake
$wsProc = Get-CimInstance Win32_Process -Filter "CommandLine LIKE '%ws_relay.py%'" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($wsProc) {
    Add-Check 'Process' 'ws_relay.py' $true ("PID $($wsProc.ProcessId) running")
} else {
    Add-Check 'Process' 'ws_relay.py' $false 'No python process matching ws_relay.py'
}

$client = New-Object System.Net.WebSockets.ClientWebSocket
$cts    = New-Object System.Threading.CancellationTokenSource ([TimeSpan]::FromSeconds($TimeoutSec))
try {
    $uri = [System.Uri]$WsUrl
    $null = $client.ConnectAsync($uri, $cts.Token).GetAwaiter().GetResult()
    $isOpen = ($client.State -eq [System.Net.WebSockets.WebSocketState]::Open)
    Add-Check 'WebSocket' $WsUrl $isOpen ("State=$($client.State)")
    if ($isOpen) {
        $closeCts = New-Object System.Threading.CancellationTokenSource ([TimeSpan]::FromSeconds(2))
        $null = $client.CloseAsync(
            [System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure,
            'HealthCheckComplete',
            $closeCts.Token
        ).GetAwaiter().GetResult()
        $closeCts.Dispose()
    }
} catch {
    Add-Check 'WebSocket' $WsUrl $false $_.Exception.Message
} finally {
    $cts.Dispose()
    $client.Dispose()
}

# Summary Output
$results | Format-Table -AutoSize
$failed = @($results | Where-Object { $_.Status -eq 'FAIL' })
if ($failed.Count -gt 0) {
    Write-Host "`nHealth check finished with $($failed.Count) failure(s)." -ForegroundColor Red
    exit 1
} else {
    Write-Host "`nAll local AROHA services and ws_relay.py are healthy." -ForegroundColor Green
    exit 0
}