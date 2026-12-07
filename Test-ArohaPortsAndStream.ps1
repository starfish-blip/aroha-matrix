param(
    [Parameter(Mandatory = $false)]
    [int[]]$Ports = @(3013, 8000, 8085),

    [Parameter(Mandatory = $false)]
    [string]$BindHost = '127.0.0.1',

    [Parameter(Mandatory = $false)]
    [string]$TailscaleHost = '100.64.150.117',

    [Parameter(Mandatory = $false)]
    [int[]]$TailscaleHealthPorts = @(3013, 8000, 8765),

    [Parameter(Mandatory = $false)]
    [int]$SsePort = 3013,

    [Parameter(Mandatory = $false)]
    [string]$SsePath = '/api/v1/portal/telemetry/stream',

    [Parameter(Mandatory = $false)]
    [int]$SseReadTimeoutMs = 3500
)

$ErrorActionPreference = 'Stop'

function Test-HealthEndpoint {
    param(
        [string]$TargetHost,
        [int]$Port
    )

    $url = "http://${TargetHost}:${Port}/health"
    try {
        $resp = Invoke-WebRequest -Uri $url -Method Get -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
        $snippet = ($resp.Content -replace '\s+', ' ').Trim()
        if ($snippet.Length -gt 120) {
            $snippet = $snippet.Substring(0, 120) + '...'
        }
        return [PSCustomObject]@{
            Reachable = $true
            Status    = [int]$resp.StatusCode
            Summary   = $snippet
        }
    } catch {
        $msg = $_.Exception.Message
        if ($msg.Length -gt 120) { $msg = $msg.Substring(0, 120) + '...' }
        return [PSCustomObject]@{
            Reachable = $false
            Status    = 'ERR'
            Summary   = $msg
        }
    }
}

function Probe-SseStream {
    param(
        [string]$TargetHost,
        [int]$Port,
        [string]$Path,
        [int]$TimeoutMs
    )

    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $client.BeginConnect($TargetHost, $Port, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(2000, $false)) {
            throw "TCP connect timeout to ${TargetHost}:${Port}"
        }
        $client.EndConnect($async)

        $client.ReceiveTimeout = $TimeoutMs
        $stream = $client.GetStream()
        $writer = New-Object System.IO.StreamWriter($stream, [System.Text.Encoding]::ASCII)
        $writer.NewLine = "`r`n"
        $writer.AutoFlush = $true

        $writer.WriteLine("GET $Path HTTP/1.1")
        $writer.WriteLine("Host: ${TargetHost}:${Port}")
        $writer.WriteLine("Accept: text/event-stream")
        $writer.WriteLine("Connection: close")
        $writer.WriteLine("")

        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $lines = New-Object System.Collections.Generic.List[string]
        $statusLine = $null

        while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
            if ($stream.DataAvailable) {
                $line = $reader.ReadLine()
                if ($null -eq $line) { break }
                if (-not $statusLine -and $line -match '^HTTP/') {
                    $statusLine = $line.Trim()
                }
                if ($line.Length -gt 0) {
                    $lines.Add($line)
                }
                if ($lines | Where-Object { $_ -match '^(data:|event:)' }) {
                    break
                }
            } else {
                Start-Sleep -Milliseconds 50
            }
        }
        $sw.Stop()

        return [PSCustomObject]@{
            Connected   = $true
            HttpStatus  = if ($statusLine) { $statusLine } else { '(no HTTP status line)' }
            FramesSeen  = @($lines | Where-Object { $_ -match '^(data:|event:)' }).Count
            SampleLines = ($lines | Select-Object -First 6) -join ' | '
            ElapsedMs   = $sw.ElapsedMilliseconds
        }
    } catch {
        return [PSCustomObject]@{
            Connected   = $false
            HttpStatus  = 'ERR'
            FramesSeen  = 0
            SampleLines = $_.Exception.Message
            ElapsedMs   = 0
        }
    } finally {
        try { $client.Close() } catch {}
    }
}

Write-Host "`n=== LOCAL TCP LISTENERS & /HEALTH PROBE (HOST: $BindHost | PORTS: $($Ports -join ', ')) ===" -ForegroundColor Cyan

$portRows = foreach ($p in $Ports) {
    $conns = @(Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue)
    $pids = if ($conns.Count -gt 0) {
        ($conns | Select-Object -ExpandProperty OwningProcess -Unique) -join ','
    } else {
        '-'
    }
    $procs = if ($conns.Count -gt 0) {
        ($conns | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object {
            $proc = Get-Process -Id $_ -ErrorAction SilentlyContinue
            if ($proc) { "$($proc.ProcessName)($_)" } else { "pid($_)" }
        }) -join ', '
    } else {
        'none'
    }

    $health = Test-HealthEndpoint -TargetHost $BindHost -Port $p

    [PSCustomObject]@{
        Port          = $p
        Listening     = ($conns.Count -gt 0)
        PIDs          = $pids
        Processes     = $procs
        HealthStatus  = $health.Status
        HealthSummary = $health.Summary
    }
}

$portRows | Format-Table -AutoSize

Write-Host "=== TAILSCALE /HEALTH PROBE (HOST: $TailscaleHost | PORTS: $($TailscaleHealthPorts -join ', ')) ===" -ForegroundColor Cyan

$tsRows = foreach ($tp in $TailscaleHealthPorts) {
    $tsHealth = Test-HealthEndpoint -TargetHost $TailscaleHost -Port $tp
    [PSCustomObject]@{
        Host          = $TailscaleHost
        Port          = $tp
        HealthUrl     = "http://${TailscaleHost}:${tp}/health"
        Reachable     = $tsHealth.Reachable
        HealthStatus  = $tsHealth.Status
        HealthSummary = $tsHealth.Summary
    }
}

$tsRows | Format-Table -AutoSize

Write-Host "=== SSE STREAM PROBE: http://${BindHost}:${SsePort}${SsePath} ===" -ForegroundColor Cyan
$sse = Probe-SseStream -TargetHost $BindHost -Port $SsePort -Path $SsePath -TimeoutMs $SseReadTimeoutMs
$sse | Format-List
