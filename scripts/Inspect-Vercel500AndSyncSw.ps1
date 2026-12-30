[CmdletBinding()]
param(
    [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
    [string]$BaseUrl  = 'http://localhost:8080'
)

$ErrorActionPreference = 'Stop'
Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$bakDir    = Join-Path $RepoRoot '_backups'
if (-not (Test-Path $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }
$ts = Get-Date -Format 'yyyyMMdd_HHmmss'

# 1. Sync root sw.js -> public\sw.js and verify syntax + localhost:8080/sw.js
Write-Host "[1/4] Syncing sw.js -> public\sw.js..." -ForegroundColor Cyan
$rootSw   = Join-Path $RepoRoot 'sw.js'
$publicSw = Join-Path $RepoRoot 'public\sw.js'

if (Test-Path $rootSw) {
    if (Test-Path $publicSw) {
        Copy-Item -Path $publicSw -Destination (Join-Path $bakDir "public_sw.js.$ts.bak") -Force
    }
    $swBody = [System.IO.File]::ReadAllText($rootSw, [System.Text.Encoding]::UTF8)
    [System.IO.File]::WriteAllText($publicSw, $swBody, $utf8NoBom)
    & node --check $publicSw
    if ($LASTEXITCODE -ne 0) { throw "node --check failed on public\sw.js" }
    Write-Host "[OK] Wrote and syntax-checked public\sw.js" -ForegroundColor Green

    try {
        $r = Invoke-WebRequest -Uri "$BaseUrl/sw.js" -UseBasicParsing -TimeoutSec 3
        Write-Host "[HTTP $($r.StatusCode)] $BaseUrl/sw.js" -ForegroundColor Green
    } catch {
        Write-Host "[HTTP WARN] $BaseUrl/sw.js -> $($_.Exception.Message)" -ForegroundColor Yellow
    }
} else {
    Write-Host "[WARN] Root sw.js not found." -ForegroundColor Yellow
}

# 2. Inspect server.cjs and package.json to diagnose Vercel 500 error
Write-Host "`n[2/4] Inspecting server.cjs & package.json..." -ForegroundColor Cyan
$serverCjs = Join-Path $RepoRoot 'server.cjs'
if (Test-Path $serverCjs) {
    Write-Host "--- server.cjs (first 95 lines) ---" -ForegroundColor Gray
    $lines = Get-Content -Path $serverCjs -TotalCount 95
    for ($i = 0; $i -lt $lines.Count; $i++) {
        Write-Host ("{0,3}: {1}" -f ($i + 1), $lines[$i])
    }
} else {
    Write-Host "[MISSING] server.cjs not found at repo root!" -ForegroundColor Red
}

$pkgJson = Join-Path $RepoRoot 'package.json'
if (Test-Path $pkgJson) {
    Write-Host "`n--- package.json ---" -ForegroundColor Gray
    Get-Content -Path $pkgJson
}

# 3. Check latest Vercel deployment status and runtime logs
Write-Host "`n[3/4] Checking Vercel deployment status..." -ForegroundColor Cyan
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    & vercel ls 2>&1 | Select-Object -First 15 | ForEach-Object { Write-Host "  $_" }
} finally {
    $ErrorActionPreference = $prevEap
}

# 4. Print header/nav section of public\index.html (lines 1-145)
Write-Host "`n[4/4] Inspecting header/nav markup in public\index.html (lines 1-145)..." -ForegroundColor Cyan
$indexHtml = Join-Path $RepoRoot 'public\index.html'
if (Test-Path $indexHtml) {
    $idxLines = Get-Content -Path $indexHtml -TotalCount 145
    for ($i = 0; $i -lt $idxLines.Count; $i++) {
        if ($idxLines[$i] -match 'header|nav|href=|topbar|links|brand|menu|starmaps|checkin|chladni|workstation') {
            Write-Host ("{0,3}: {1}" -f ($i + 1), $idxLines[$i])
        }
    }
}