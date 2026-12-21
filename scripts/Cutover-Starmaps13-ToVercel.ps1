param(
    [switch]$VerifyCutover
)

$ErrorActionPreference = 'Stop'
$repoRoot = 'C:\dev\aroha\aroha-matrix'
$vercelProdUrl = 'https://aroha-matrix-eg45u0fcz-starfish4.vercel.app'

Push-Location $repoRoot
try {
    if (-not $VerifyCutover) {
        # =====================================================================
        # MODE 1: PRE-CUTOVER AUDIT (MX/TXT Safety + Local 8080/8765 Check)
        # =====================================================================
        Write-Host "[1/3] Checking existing MX / TXT / A / CNAME records on starmaps13.com..." -ForegroundColor Cyan
        $hasMx = $false
        foreach ($q in @(
            @{ Name = 'starmaps13.com'; Type = 'MX' },
            @{ Name = 'starmaps13.com'; Type = 'TXT' },
            @{ Name = 'starmaps13.com'; Type = 'A' },
            @{ Name = 'www.starmaps13.com'; Type = 'CNAME' }
        )) {
            try {
                $recs = Resolve-DnsName -Name $q.Name -Type $q.Type -Server 1.1.1.1 -ErrorAction Stop
                if ($q.Type -eq 'MX' -and ($recs | Where-Object { $_.Type -eq 'MX' })) { $hasMx = $true }
                Write-Host "  $($q.Name) [$($q.Type)]:" -ForegroundColor DarkCyan
                $recs | Select-Object Name, Type, TTL, IPAddress, NameHost, NameExchange, Strings | Format-Table -AutoSize
            } catch {
                Write-Host "  $($q.Name) [$($q.Type)]: none" -ForegroundColor DarkGray
            }
        }

        if ($hasMx) {
            Write-Host "  [IMPORTANT] Active MX records detected on starmaps13.com." -ForegroundColor Yellow
            Write-Host "  -> Use Squarespace A + CNAME edits (KEEP Squarespace nameservers) so email does not break." -ForegroundColor Yellow
        } else {
            Write-Host "  [INFO] No MX records detected; either Squarespace A/CNAME edits or Vercel nameservers (ns1/ns2.vercel-dns.com) are safe." -ForegroundColor Green
        }

        Write-Host "`n[2/3] Checking Vercel domain settings & local ports 8080 / 8765..." -ForegroundColor Cyan
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        vercel domains inspect starmaps13.com 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
        $ErrorActionPreference = $prevEap

        $portTable = foreach ($p in @(8080, 8765, 8000)) {
            $c = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
            [PSCustomObject]@{
                Port   = $p
                Status = if ($c) { 'LISTENING' } else { 'DOWN' }
                PID    = if ($c) { $c.OwningProcess } else { '' }
            }
        }
        $portTable | Format-Table -AutoSize

        Write-Host "[3/3] Checking local /chladni_live.html on port 8080..." -ForegroundColor Cyan
        try {
            $localResp = Invoke-WebRequest -Uri 'http://127.0.0.1:8080/chladni_live.html' -Method Head -UseBasicParsing -TimeoutSec 5
            Write-Host "  + http://127.0.0.1:8080/chladni_live.html -> HTTP $([int]$localResp.StatusCode)" -ForegroundColor Green
        } catch {
            Write-Warning "http://127.0.0.1:8080/chladni_live.html failed: $($_.Exception.Message)"
        }

        Write-Host "`nNext: Update DNS in Squarespace Domains using the exact A/CNAME values shown at:" -ForegroundColor Cyan
        Write-Host "  https://vercel.com/starfish4/aroha-matrix/settings/domains" -ForegroundColor White
        Write-Host "Then run:" -ForegroundColor Cyan
        Write-Host "  & `"$repoRoot\scripts\Cutover-Starmaps13-ToVercel.ps1`" -VerifyCutover" -ForegroundColor Green
    }
    else {
        # =====================================================================
        # MODE 2: POST-CUTOVER VERIFICATION (Public DNS, Vercel Cert & HTTP 200)
        # =====================================================================
        Write-Host "[1/3] Querying public DNS (1.1.1.1) for starmaps13.com cutover..." -ForegroundColor Cyan
        $aRecs = Resolve-DnsName -Name 'starmaps13.com' -Type A -Server 1.1.1.1 -ErrorAction SilentlyContinue |
            Where-Object { $_.Type -eq 'A' }
        $wwwRecs = Resolve-DnsName -Name 'www.starmaps13.com' -Type CNAME -Server 1.1.1.1 -ErrorAction SilentlyContinue |
            Where-Object { $_.Type -eq 'CNAME' }

        $aRecs   | Select-Object Name, Type, TTL, IPAddress | Format-Table -AutoSize
        $wwwRecs | Select-Object Name, Type, TTL, NameHost  | Format-Table -AutoSize

        $stillGitHub = ($aRecs | Where-Object { $_.IPAddress -like '185.199.*' }) -or
                       ($wwwRecs | Where-Object { $_.NameHost -like '*github.io*' })

        if ($stillGitHub) {
            Write-Warning "Public DNS (1.1.1.1) still returns GitHub Pages records (185.199.* or github.io). Wait for TTL expiry and re-run -VerifyCutover."
            return
        }

        Write-Host "[2/3] Triggering Vercel domain verification & alias binding..." -ForegroundColor Cyan
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        vercel domains verify starmaps13.com 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
        vercel alias set $vercelProdUrl starmaps13.com 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
        vercel alias set $vercelProdUrl www.starmaps13.com 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
        $ErrorActionPreference = $prevEap

        Write-Host "[3/3] Probing live HTTPS routes on starmaps13.com..." -ForegroundColor Cyan
        $urls = @(
            'https://starmaps13.com/chladni_live.html',
            'https://starmaps13.com/checkin.html',
            'https://www.starmaps13.com/chladni_live.html'
        )
        $results = foreach ($u in $urls) {
            try {
                $r = Invoke-WebRequest -Uri $u -Method Get -UseBasicParsing -TimeoutSec 20
                [PSCustomObject]@{
                    URL         = $u
                    Status      = [int]$r.StatusCode
                    Server      = ($r.Headers['Server'] -join ',')
                    VercelCache = ($r.Headers['X-Vercel-Cache'] -join ',')
                    Result      = if ([int]$r.StatusCode -eq 200 -and ($r.Headers['Server'] -join ',') -match 'Vercel') { 'PASS' } else { 'CHECK' }
                }
            } catch {
                $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
                [PSCustomObject]@{
                    URL         = $u
                    Status      = $code
                    Server      = ''
                    VercelCache = 'ERROR'
                    Result      = 'FAIL'
                }
            }
        }
        $results | Format-Table -AutoSize
    }
} finally {
    Pop-Location
}