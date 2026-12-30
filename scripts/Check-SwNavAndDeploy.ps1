[CmdletBinding()]
param(
    [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix'
)

$ErrorActionPreference = 'Stop'
Set-Location $RepoRoot

$bakDir = Join-Path $RepoRoot '_backups'
if (-not (Test-Path $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }

# 1. Evacuate stray root backup html and duplicate helper script (idempotent)
$strayBak = Join-Path $RepoRoot 'checkin-truncated-backup.html'
if (Test-Path $strayBak) {
    Move-Item -Path $strayBak -Destination (Join-Path $bakDir 'checkin-truncated-backup.html') -Force
    Write-Host "[MOVED] checkin-truncated-backup.html -> _backups\" -ForegroundColor DarkGray
}
$dupScript = Join-Path $RepoRoot 'scripts\Resolve-SwRebaseAndPush.ps1'
if (Test-Path $dupScript) {
    Remove-Item -Path $dupScript -Force
    Write-Host "[REMOVED] Duplicate scripts\Resolve-SwRebaseAndPush.ps1" -ForegroundColor DarkGray
}

# 2. Check sw.js locations and routing in vercel.json / Express
Write-Host "`n--- Service Worker File & Route Check ---" -ForegroundColor Cyan
foreach ($rel in @('sw.js', 'public\sw.js', 'vercel.json')) {
    $p = Join-Path $RepoRoot $rel
    if (Test-Path $p) {
        $item = Get-Item $p
        Write-Host ("[FOUND] {0} ({1} bytes, modified {2})" -f $rel, $item.Length, $item.LastWriteTime) -ForegroundColor Green
    } else {
        Write-Host ("[MISSING] {0}" -f $rel) -ForegroundColor Yellow
    }
}

$scanDirs = @($RepoRoot, (Join-Path $RepoRoot 'public'), (Join-Path $RepoRoot 'src')) | Where-Object { Test-Path $_ }
foreach ($dir in $scanDirs) {
    Get-ChildItem -Path $dir -File -Include '*.js','*.cjs','*.mjs','*.json' -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -notlike 'package-lock*' } |
        Select-String -Pattern 'sw\.js' |
        ForEach-Object { Write-Host ("  {0}:{1}  {2}" -f $_.Path.Substring($RepoRoot.Length + 1), $_.LineNumber, $_.Line.Trim()) -ForegroundColor Gray }
}

$vercelPath = Join-Path $RepoRoot 'vercel.json'
if (Test-Path $vercelPath) {
    Write-Host "`n--- vercel.json ---" -ForegroundColor Cyan
    Get-Content -Path $vercelPath
}

# 3. Inspect unified nav markup in public\index.html from commit 99b0aaf
Write-Host "`n--- Unified Nav Markup in public\index.html ---" -ForegroundColor Cyan
$indexPath = Join-Path $RepoRoot 'public\index.html'
if (Test-Path $indexPath) {
    Select-String -Path $indexPath -Pattern 'nav|checkin\.html|chladni_live\.html|starmaps' -Context 1,2 |
        Select-Object -First 30 |
        ForEach-Object { Write-Host ("Line {0}: {1}" -f $_.LineNumber, $_.Line.Trim()) }
}

# 4. Probe live Vercel alias for the new Emergent Wheels page and sw.js
Write-Host "`n--- Live Vercel Smoke Probe ---" -ForegroundColor Cyan
foreach ($url in @(
    'https://aroha-matrix.vercel.app/phonetic_emergent_wheels.html',
    'https://aroha-matrix.vercel.app/chladni_emergent_stage.html',
    'https://aroha-matrix.vercel.app/sw.js'
)) {
    try {
        $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 8
        Write-Host ("[HTTP {0}] {1}" -f $resp.StatusCode, $url) -ForegroundColor Green
    } catch {
        Write-Host ("[HTTP FAIL] {0} -> {1}" -f $url, $_.Exception.Message) -ForegroundColor Yellow
    }
}

Write-Host "`n--- Git Status ---" -ForegroundColor Cyan
& git status -sb