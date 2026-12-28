[CmdletBinding()]
param(
    [string]$RepoRoot         = 'C:\dev\aroha\aroha-matrix',
    [int]$PruneOlderThanDays  = 7,
    [switch]$WhatIfPrune
)

$ErrorActionPreference = 'Stop'
Set-Location $RepoRoot

$archiveDir = Join-Path $RepoRoot '_backups\archived_public'
if (-not (Test-Path $archiveDir)) {
    New-Item -ItemType Directory -Path $archiveDir -Force | Out-Null
}

# 1. Evacuate any .bak* files out of public\
$publicDir  = Join-Path $RepoRoot 'public'
$publicBaks = Get-ChildItem -Path $publicDir -Recurse -File -Filter '*.bak*' -ErrorAction SilentlyContinue
foreach ($f in $publicBaks) {
    $dest = Join-Path $archiveDir $f.Name
    if (Test-Path $dest) {
        $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
        $dest  = Join-Path $archiveDir ("{0}_{1}" -f $stamp, $f.Name)
    }
    Move-Item -Path $f.FullName -Destination $dest -Force
    Write-Host "[MOVED] $($f.FullName) -> $dest" -ForegroundColor Yellow
}

$publicBakDir = Join-Path $publicDir '_backups'
if ((Test-Path $publicBakDir) -and -not (Get-ChildItem -Path $publicBakDir -Force)) {
    Remove-Item -Path $publicBakDir -Force
    Write-Host "[REMOVED EMPTY DIR] $publicBakDir" -ForegroundColor DarkYellow
}

# 2. Prune _backups\ files older than threshold
$cutoff   = (Get-Date).AddDays(-$PruneOlderThanDays)
$bakRoot  = Join-Path $RepoRoot '_backups'
$oldBaks  = Get-ChildItem -Path $bakRoot -Recurse -File -Filter '*.bak*' -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -lt $cutoff }

foreach ($f in $oldBaks) {
    if ($WhatIfPrune) {
        Write-Host "[WHATIF PRUNE] $($f.FullName) ($($f.LastWriteTime))" -ForegroundColor Cyan
    } else {
        Remove-Item -Path $f.FullName -Force
        Write-Host "[PRUNED] $($f.FullName) ($($f.LastWriteTime))" -ForegroundColor Green
    }
}

# 3. Verify repo state
Write-Host "`n--- Remaining .bak* in public\ ---" -ForegroundColor White
$rem = Get-ChildItem -Path $publicDir -Recurse -File -Filter '*.bak*' -ErrorAction SilentlyContinue
if ($rem) { $rem | Select-Object FullName, LastWriteTime | Format-Table -AutoSize } else { Write-Host "None." -ForegroundColor Green }

Write-Host "--- git status -s ---" -ForegroundColor White
git status -s

Write-Host "`n--- git diff --stat public/chladni_live.html ---" -ForegroundColor White
git diff --stat public/chladni_live.html