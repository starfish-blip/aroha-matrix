param(
    [string]$Domain = "starmaps13.com",
    [string]$TailscaleIp = "100.64.150.117"
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Write-Host ("=== 1. DNS Audit for {0} ===" -f $Domain)
foreach ($HostName in @($Domain, "www.$Domain")) {
    try {
        Resolve-DnsName -Name $HostName -ErrorAction Stop |
            Where-Object { $_.QueryType -in @("A", "AAAA", "CNAME") } |
            Select-Object Name, QueryType, IPAddress, NameHost, TTL |
            Format-Table -AutoSize
    } catch {
        Write-Host ("  {0}: DNS lookup failed -> {1}" -f $HostName, $_.Exception.Message)
    }
}

function Probe-Http {
    param([string]$Target, [string]$Url)
    $Sw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        $Resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
        $Sw.Stop()
        return [PSCustomObject]@{
            Target = $Target; Status = [int]$Resp.StatusCode; Ms = $Sw.ElapsedMilliseconds
            Server = $Resp.Headers["Server"]; VercelCache = $Resp.Headers["x-vercel-cache"]
            VercelId = $Resp.Headers["x-vercel-id"]; Note = "OK"
        }
    } catch {
        $Sw.Stop()
        $Code = if ($_.Exception.Response -and $_.Exception.Response.StatusCode) { [int]$_.Exception.Response.StatusCode } else { 0 }
        return [PSCustomObject]@{
            Target = $Target; Status = $Code; Ms = $Sw.ElapsedMilliseconds
            Server = ""; VercelCache = ""; VercelId = ""; Note = $_.Exception.Message.Split("`n")[0]
        }
    }
}

Write-Host ("`n=== 2. Live HTTPS & Vercel Header Audit ({0}) ===" -f $Domain)
@(
    Probe-Http "starmaps13 root" "https://$Domain/"
    Probe-Http "starmaps13 www"  "https://www.$Domain/"
    Probe-Http "chladni_live"    "https://$Domain/chladni_live.html"
    Probe-Http "relational"      "https://$Domain/relational_explorer.html"
) | Format-Table Target, Status, Ms, Server, VercelCache, VercelId, Note -AutoSize

Write-Host "`n=== 3. Localhost vs. Tailscale Mesh Port Matrix ==="
$Services = @(
    @{ Name = "aroha-matrix-app";     Port = 8080;  Path = "/chladni_live.html" },
    @{ Name = "aroha-fastapi";        Port = 8000;  Path = "/api/v1/puna/chronos/verify" },
    @{ Name = "aroha-marimo";         Port = 8085;  Path = "/" },
    @{ Name = "aroha-chronos-marimo"; Port = 8086;  Path = "/" },
    @{ Name = "aroha-ws-relay";       Port = 8765;  Path = "/" },
    @{ Name = "hermes-mesh";          Port = 51379; Path = "/" }
)

$Rows = New-Object System.Collections.Generic.List[object]
foreach ($Svc in $Services) {
    foreach ($Ip in @("127.0.0.1", $TailscaleIp)) {
        $TcpOk = $false
        $Client = New-Object System.Net.Sockets.TcpClient
        try {
            $Ar = $Client.BeginConnect($Ip, $Svc.Port, $null, $null)
            if ($Ar.AsyncWaitHandle.WaitOne(1000, $false)) { $Client.EndConnect($Ar); $TcpOk = $true }
        } catch {} finally { $Client.Close() }

        $HttpStatus = "-"
        $Detail = if ($TcpOk) { "TCP OPEN" } else { "TCP REFUSED/TIMEOUT" }
        if ($TcpOk -and $Svc.Port -in @(8080, 8000, 8085, 8086)) {
            $P = Probe-Http $Svc.Name ("http://{0}:{1}{2}" -f $Ip, $Svc.Port, $Svc.Path)
            $HttpStatus = if ($P.Status -gt 0) { "HTTP $($P.Status) ($($P.Ms)ms)" } else { "ERR" }
            if ($P.Status -ne 200) { $Detail = $P.Note }
        }
        $Rows.Add([PSCustomObject]@{
            Service = $Svc.Name; Endpoint = "{0}:{1}" -f $Ip, $Svc.Port
            Tcp = if ($TcpOk) { "UP" } else { "DOWN" }; HttpProbe = $HttpStatus; Detail = $Detail
        })
    }
}
$Rows | Format-Table -AutoSize