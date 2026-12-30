[CmdletBinding()]
param(
    [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
    [string]$Domain   = 'starmaps13.com'
)

$ErrorActionPreference = 'Stop'
Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$bakDir    = Join-Path $RepoRoot '_backups'
if (-not (Test-Path $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }
$ts = Get-Date -Format 'yyyyMMdd_HHmmss'

# 1. Locate unified nav files from commit 99b0aaf
Write-Host "[1/3] Locating unified nav from commit 99b0aaf..." -ForegroundColor Cyan
$navFiles = @(& git diff-tree --no-commit-id --name-only -r 99b0aaf 2>$null)
$navCandidates = @($navFiles | Where-Object { $_ -match 'nav|index\.html|header' })
if ($navCandidates.Count -gt 0) {
    Write-Host "  99b0aaf nav-related files:" -ForegroundColor Gray
    $navCandidates | ForEach-Object { Write-Host "    $_" -ForegroundColor Gray }
}

# Check for a shared nav JS file first, otherwise fall back to public\index.html
$sharedNav = Get-ChildItem -Path (Join-Path $RepoRoot 'public') -Recurse -File -Include '*nav*.js','*nav*.html' -ErrorAction SilentlyContinue | Select-Object -First 1
$targetFile = if ($sharedNav) { $sharedNav.FullName } else { Join-Path $RepoRoot 'public\index.html' }

Write-Host "  Target nav file: $targetFile" -ForegroundColor White
$raw = [System.IO.File]::ReadAllText($targetFile, [System.Text.Encoding]::UTF8)

if ($raw -like '*phonetic_emergent_wheels.html*') {
    Write-Host "[OK] Emergent Wheels link already present in $targetFile" -ForegroundColor Green
} else {
    $bakFile = Join-Path $bakDir ("{0}.{1}.bak" -f (Split-Path -Leaf $targetFile), $ts)
    Copy-Item -Path $targetFile -Destination $bakFile -Force
    Write-Host "[BACKUP] $bakFile" -ForegroundColor DarkGray

    $linkHtml = '<a class="btn" href="/phonetic_emergent_wheels.html">Emergent Wheels</a>'
    $patched  = $null

    if ($raw -match '(?i)(<a[^>]+href="/checkin\.html"[^>]*>.*?</a>)') {
        $patched = [regex]::Replace($raw, '(?i)(<a[^>]+href="/checkin\.html"[^>]*>.*?</a>)', "`$1`n      $linkHtml", 1)
    } elseif ($raw -match '(?i)</nav>') {
        $patched = [regex]::Replace($raw, '(?i)</nav>', "  $linkHtml`n</nav>", 1)
    } elseif ($raw -match '(?i)</header>') {
        $patched = [regex]::Replace($raw, '(?i)</header>', "  $linkHtml`n</header>", 1)
    }

    if ($patched) {
        [System.IO.File]::WriteAllText($targetFile, $patched, $utf8NoBom)
        Write-Host "[OK] Injected Emergent Wheels link into $targetFile" -ForegroundColor Green
    } else {
        Write-Host "[WARN] Could not auto-locate insertion point in $targetFile -- inspect manually." -ForegroundColor Yellow
    }
}

# 2. Snapshot current DNS for starmaps13.com (A, CNAME, MX)
Write-Host "`n[2/3] Current DNS snapshot for $Domain..." -ForegroundColor Cyan
foreach ($type in @('A', 'MX')) {
    Write-Host "  -- $Domain ($type) --" -ForegroundColor Gray
    Resolve-DnsName -Name $Domain -Type $type -ErrorAction SilentlyContinue |
        Select-Object Name, Type, IPAddress, NameExchange, Preference, TTL |
        Format-Table -AutoSize
}
Write-Host "  -- www.$Domain (CNAME/A) --" -ForegroundColor Gray
Resolve-DnsName -Name "www.$Domain" -ErrorAction SilentlyContinue |
    Select-Object Name, Type, NameHost, IPAddress, TTL |
    Format-Table -AutoSize

# 3. Show git diff for the nav change
Write-Host "[3/3] Git diff on nav target..." -ForegroundColor Cyan
$relTarget = $targetFile.Substring($RepoRoot.Length + 1)
& git diff -- $relTarget