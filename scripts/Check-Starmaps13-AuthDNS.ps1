$ErrorActionPreference = 'Stop'
$authNs = 'nse1.squarespacedns.com'
$repoRoot = 'C:\dev\aroha\aroha-matrix'

function Get-AuthDns {
    param([string]$Name, [string]$Type)
    try {
        return Resolve-DnsName -Name $Name -Type $Type -Server $authNs -DnsOnly -ErrorAction Stop |
            Where-Object { $_.Type -eq $Type }
    } catch {
        return @()
    }
}

Write-Host "[1/3] Querying AUTHORITATIVE Squarespace DNS ($authNs) directly..." -ForegroundColor Cyan
$aRecs   = Get-AuthDns -Name 'starmaps13.com'     -Type 'A'
$wwwRecs = Get-AuthDns -Name 'www.starmaps13.com' -Type 'CNAME'
$mxRecs  = Get-AuthDns -Name 'starmaps13.com'     -Type 'MX'

Write-Host "  starmaps13.com [A]:" -ForegroundColor DarkCyan
$aRecs   | Select-Object Name, Type, TTL, IPAddress    | Format-Table -AutoSize
Write-Host "  www.starmaps13.com [CNAME]:" -ForegroundColor DarkCyan
$wwwRecs | Select-Object Name, Type, TTL, NameHost     | Format-Table -AutoSize
Write-Host "  starmaps13.com [MX] (must remain smtp.google.com):" -ForegroundColor DarkCyan
$mxRecs  | Select-Object Name, Type, TTL, NameExchange | Format-Table -AutoSize

if (-not $mxRecs) {
    Write-Warning "MX record missing on $authNs! Restore smtp.google.com immediately."
}

$stillGitHub = ($aRecs | Where-Object { $_.IPAddress -like '185.199.*' }) -or
               ($wwwRecs | Where-Object { $_.NameHost -like '*github.io*' })

if ($stillGitHub) {
    Write-Host "[2/3] RESULT: Squarespace authoritative DNS has NOT been updated yet." -ForegroundColor Yellow
    Write-Host "  Do these 3 edits in Squarespace (KEEP Squarespace nameservers & MX/TXT untouched):" -ForegroundColor White
    Write-Host "    1. Delete all four A records (185.199.108.153 - 185.199.111.153)." -ForegroundColor Gray
    Write-Host "    2. Add the apex @ A record shown in Vercel Domains (usually 76.76.21.21 or 216.198.79.x)." -ForegroundColor Gray
    Write-Host "    3. Change www CNAME from starfish-blip.github.io to the CNAME shown in Vercel Domains." -ForegroundColor Gray
    Write-Host "[3/3] Opening Vercel Domains and Squarespace Domains..." -ForegroundColor Cyan
    Start-Process 'https://vercel.com/starfish4/aroha-matrix/settings/domains'
    Start-Process 'https://account.squarespace.com/domains'
    Write-Host "After clicking Save in Squarespace, re-run: & `"$repoRoot\scripts\Check-Starmaps13-AuthDNS.ps1`"" -ForegroundColor Green
    return
}

Write-Host "[2/3] RESULT: Squarespace authoritative DNS is UPDATED (GitHub Pages removed)." -ForegroundColor Green
$vercelIp = ($aRecs | Select-Object -First 1).IPAddress

Push-Location $repoRoot
try {
    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    Write-Host "  Running vercel domains verify starmaps13.com..." -ForegroundColor DarkCyan
    vercel domains verify starmaps13.com 2>&1 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
    $ErrorActionPreference = $prevEap
} finally {
    Pop-Location
}

Write-Host "[3/3] Bypassing 1.1.1.1 cache via curl.exe --resolve against $vercelIp ..." -ForegroundColor Cyan
if ($vercelIp -and (Get-Command curl.exe -ErrorAction SilentlyContinue)) {
    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    foreach ($route in @('/chladni_live.html', '/checkin.html')) {
        Write-Host "  Probing https://starmaps13.com$route (forced -> $vercelIp):" -ForegroundColor DarkCyan
        curl.exe -sSI --max-time 15 --resolve "starmaps13.com:443:$vercelIp" "https://starmaps13.com$route" |
            Select-String -Pattern '^(HTTP/|server:|x-vercel-cache:|location:)'
    }
    $ErrorActionPreference = $prevEap
} else {
    Write-Warning "Could not determine new A record IP or curl.exe not found."
}