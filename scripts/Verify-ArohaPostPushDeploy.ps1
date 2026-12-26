param(
    [string]$ProjectName = "aroha-matrix",
    [string]$Domain      = "starmaps13.com",
    [string]$ExpectedCname = "d1440240342f534b.vercel-dns-017.com",
    [string[]]$ExpectedVercelIps = @("216.198.79.1", "64.29.17.1"),
    [switch]$SkipPlaywright
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Set-Location C:\dev\aroha\aroha-matrix

$RepoRoot = (Get-Location).Path
$LocalSha  = (git rev-parse HEAD).Trim()
$ShortSha  = $LocalSha.Substring(0, 7)
$RemoteSha = ((git ls-remote origin refs/heads/main) -split '\s+')[0]

Write-Host "=== 1. Git Local HEAD vs. Remote origin/main ==="
Write-Host ("  Local  HEAD        : {0}" -f $LocalSha)
Write-Host ("  Remote origin/main : {0}" -f $RemoteSha)
Write-Host ("  Synced             : {0}" -f ($LocalSha -eq $RemoteSha))

Write-Host ("`n=== 2. Vercel Production Deployment & Commit SHA Check ({0}) ===" -f $ProjectName)
$LatestVercelUrl = $null
if (Get-Command vercel -ErrorAction SilentlyContinue) {
    $LsOut = & vercel ls $ProjectName --environment production 2>&1 | ForEach-Object { $_.ToString() }
    $LsOut | Select-Object -First 14 | ForEach-Object { Write-Host ("  {0}" -f $_) }

    $LatestVercelUrl = ($LsOut |
        Select-String -Pattern 'https://[a-zA-Z0-9.-]+\.vercel\.app' -AllMatches |
        ForEach-Object { $_.Matches.Value } |
        Select-Object -First 1)

    if ($LatestVercelUrl) {
        Write-Host ("`n  Inspecting latest prod URL: {0}" -f $LatestVercelUrl)
        $InspectOut = & vercel inspect $LatestVercelUrl 2>&1 | ForEach-Object { $_.ToString() }
        $InspectOut | Select-Object -First 25 | ForEach-Object { Write-Host ("    {0}" -f $_) }

        $InspectBlob = $InspectOut -join "`n"
        $ShaFound = ($InspectBlob -match [regex]::Escape($LocalSha)) -or ($InspectBlob -match [regex]::Escape($ShortSha))
        if ($ShaFound) {
            Write-Host ("  [PASS] Latest Vercel production deployment matches commit {0}." -f $ShortSha)
        } else {
            Write-Warning ("Commit {0} did not appear in 'vercel inspect' output. Either Vercel is still building, Git integration is disconnected, or CLI omitted commit metadata (check Status/Age above; run 'vercel --prod --yes' if stale)." -f $ShortSha)
        }
    } else {
        Write-Warning "Could not extract a *.vercel.app URL from 'vercel ls'."
    }
} else {
    Write-Warning "Vercel CLI not found in PATH."
}

Write-Host ("`n=== 3. DNS Conflict Audit (Authoritative Squarespace vs. 1.1.1.1) ===")
$AuthServer = "nse1.squarespacedns.com"

$AuthA    = @(Resolve-DnsName -Name $Domain        -Type A     -Server $AuthServer -DnsOnly -ErrorAction SilentlyContinue)
$AuthAAAA = @(Resolve-DnsName -Name $Domain        -Type AAAA  -Server $AuthServer -DnsOnly -ErrorAction SilentlyContinue)
$AuthWwwA = @(Resolve-DnsName -Name "www.$Domain"  -Type A     -Server $AuthServer -DnsOnly -ErrorAction SilentlyContinue)
$AuthWwwC = @(Resolve-DnsName -Name "www.$Domain"  -Type CNAME -Server $AuthServer -DnsOnly -ErrorAction SilentlyContinue)
$AuthMx   = @(Resolve-DnsName -Name $Domain        -Type MX    -Server $AuthServer -DnsOnly -ErrorAction SilentlyContinue)

$PubA     = @(Resolve-DnsName -Name $Domain        -Type A     -Server "1.1.1.1"   -ErrorAction SilentlyContinue)
$PubWwwC  = @(Resolve-DnsName -Name "www.$Domain"  -Type CNAME -Server "1.1.1.1"   -ErrorAction SilentlyContinue)
$PubMx    = @(Resolve-DnsName -Name $Domain        -Type MX    -Server "1.1.1.1"   -ErrorAction SilentlyContinue)

$AuthIps    = @($AuthA | ForEach-Object { $_.IPAddress } | Where-Object { $_ })
$AuthIpv6   = @($AuthAAAA | ForEach-Object { $_.IPAddress } | Where-Object { $_ })
$AuthWwwIps = @($AuthWwwA | Where-Object { $_.QueryType -eq "A" -and $_.Name -eq "www.$Domain" } | ForEach-Object { $_.IPAddress })
$AuthCnames = @($AuthWwwC | ForEach-Object { $_.NameHost } | Where-Object { $_ })
$AuthMxs    = @($AuthMx | ForEach-Object { $_.NameExchange } | Where-Object { $_ })

$PubIps     = @($PubA | ForEach-Object { $_.IPAddress } | Where-Object { $_ })
$PubCnames  = @($PubWwwC | ForEach-Object { $_.NameHost } | Where-Object { $_ })
$PubMxs     = @($PubMx | ForEach-Object { $_.NameExchange } | Where-Object { $_ })

$SummaryRows = @(
    [PSCustomObject]@{ Check = "Auth Apex A";       Observed = ($AuthIps -join ", ");    Status = if (($AuthIps | Where-Object { $_ -like "185.199.*" }).Count -eq 0 -and ($ExpectedVercelIps | Where-Object { $AuthIps -contains $_ }).Count -ge 1) { "PASS" } else { "ACTION NEEDED" } }
    [PSCustomObject]@{ Check = "Auth Apex AAAA";    Observed = $(if ($AuthIpv6) { $AuthIpv6 -join ", " } else { "(none)" }); Status = if ($AuthIpv6.Count -eq 0) { "PASS" } else { "CONFLICT (delete GitHub AAAA)" } }
    [PSCustomObject]@{ Check = "Auth www CNAME";    Observed = ($AuthCnames -join ", "); Status = if ($AuthCnames -contains $ExpectedCname) { "PASS" } else { "ACTION NEEDED" } }
    [PSCustomObject]@{ Check = "Auth www A Clash";  Observed = $(if ($AuthWwwIps) { $AuthWwwIps -join ", " } else { "(none)" }); Status = if ($AuthWwwIps.Count -eq 0) { "PASS" } else { "CONFLICT (delete www A)" } }
    [PSCustomObject]@{ Check = "Auth Google MX";    Observed = ($AuthMxs -join ", ");    Status = if ($AuthMxs -contains "smtp.google.com") { "PASS" } else { "CRITICAL: MX MISSING" } }
    [PSCustomObject]@{ Check = "Public 1.1.1.1 A";  Observed = ($PubIps -join ", ");     Status = if (($PubIps | Where-Object { $_ -like "185.199.*" }).Count -eq 0 -and $PubIps.Count -gt 0) { "PASS" } else { "STALE TTL / GITHUB" } }
    [PSCustomObject]@{ Check = "Public 1.1.1.1 www";Observed = ($PubCnames -join ", ");  Status = if ($PubCnames -contains $ExpectedCname) { "PASS" } else { "STALE TTL / GITHUB" } }
    [PSCustomObject]@{ Check = "Public 1.1.1.1 MX"; Observed = ($PubMxs -join ", ");     Status = if ($PubMxs -contains "smtp.google.com") { "PASS" } else { "CHECK MX" } }
)
$SummaryRows | Format-Table -AutoSize

Write-Host "=== 4. Live Port-443 TLS Certificate & Canonical Redirect Audit ==="
function Inspect-TlsCert {
    param([string]$HostName)
    $Tcp = New-Object System.Net.Sockets.TcpClient
    try {
        $Tcp.Connect($HostName, 443)
        $Script:LastSslErrors = "None"
        $Callback = [System.Net.Security.RemoteCertificateValidationCallback]{
            param($sender, $cert, $chain, $sslPolicyErrors)
            $Script:LastSslErrors = $sslPolicyErrors.ToString()
            return $true
        }
        $Ssl = New-Object System.Net.Security.SslStream($Tcp.GetStream(), $false, $Callback)
        $Ssl.AuthenticateAsClient($HostName)
        $Cert2 = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($Ssl.RemoteCertificate)
        $SanExt = $Cert2.Extensions | Where-Object { $_.Oid.Value -eq "2.5.29.17" } | Select-Object -First 1
        $SanText = if ($SanExt) { ($SanExt.Format($false)) } else { "" }
        $Ssl.Close()
        return [PSCustomObject]@{
            Host      = $HostName
            SslErrors = $Script:LastSslErrors
            Subject   = $Cert2.Subject
            Issuer    = $Cert2.Issuer
            NotAfter  = $Cert2.NotAfter.ToString("yyyy-MM-dd")
            SAN       = $SanText
        }
    } catch {
        return [PSCustomObject]@{
            Host      = $HostName
            SslErrors = "CONNECT_ERR"
            Subject   = $_.Exception.Message.Split("`n")[0]
            Issuer    = ""
            NotAfter  = ""
            SAN       = ""
        }
    } finally {
        $Tcp.Close()
    }
}

@(
    Inspect-TlsCert $Domain
    Inspect-TlsCert "www.$Domain"
) | Format-Table Host, SslErrors, Subject, Issuer, NotAfter -AutoSize

# Check canonical redirect on www -> apex using HttpWebRequest (PS 5.1 safe)
try {
    $Req = [System.Net.HttpWebRequest]::Create(("https://www.{0}/" -f $Domain))
    $Req.Method = "HEAD"
    $Req.Timeout = 6000
    $Req.AllowAutoRedirect = $false
    $Resp = $Req.GetResponse()
    Write-Host ("  https://www.{0}/ -> HTTP {1} | Location: {2} | Server: {3}" -f $Domain, [int]$Resp.StatusCode, $Resp.Headers["Location"], $Resp.Headers["Server"])
    $Resp.Close()
} catch [System.Net.WebException] {
    $R = $_.Exception.Response
    if ($R) {
        Write-Host ("  https://www.{0}/ -> HTTP {1} | Location: {2} | Server: {3}" -f $Domain, [int]$R.StatusCode, $R.Headers["Location"], $R.Headers["Server"])
        $R.Close()
    } else {
        Write-Host ("  https://www.{0}/ -> {1}" -f $Domain, $_.Exception.Message)
    }
}

Write-Host "`n=== 5. Vercel CLI Domain Status ==="
if (Get-Command vercel -ErrorAction SilentlyContinue) {
    vercel domains verify $Domain --project $ProjectName
    vercel domains verify "www.$Domain" --project $ProjectName
}

if (-not $SkipPlaywright) {
    $VerifyLive = Join-Path $RepoRoot "scripts\Verify-StarMaps13Live.ps1"
    if (Test-Path $VerifyLive) {
        $PublicCutoverDone = (($PubIps | Where-Object { $_ -like "185.199.*" }).Count -eq 0) -and ($PubIps.Count -gt 0)
        if ($PublicCutoverDone) {
            Write-Host ("`n=== 6. Running 5-Route Live Playwright Smoke Against https://{0} ===" -f $Domain)
            & $VerifyLive -TargetOrigin ("https://{0}" -f $Domain) -PollAttempts 2 -PollDelaySec 5
        } elseif ($LatestVercelUrl) {
            Write-Warning ("Public 1.1.1.1 still points to GitHub Pages for {0}; running 5-route smoke against {1} instead so you can verify the fresh build right now." -f $Domain, $LatestVercelUrl)
            & $VerifyLive -TargetOrigin $LatestVercelUrl -PollAttempts 1 -PollDelaySec 3
        }
    }
}
