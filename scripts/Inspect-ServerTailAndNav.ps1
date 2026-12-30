[CmdletBinding()]
param(
    [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix'
)

$ErrorActionPreference = 'Stop'
Set-Location $RepoRoot

# 1. Print lines 95 to end of server.cjs (check Vercel export & listen guard)
Write-Host "[1/4] Reading server.cjs from line 95 to EOF..." -ForegroundColor Cyan
$serverCjs = Join-Path $RepoRoot 'server.cjs'
if (Test-Path $serverCjs) {
    $allLines = Get-Content -Path $serverCjs
    for ($i = 94; $i -lt $allLines.Count; $i++) {
        Write-Host ("{0,3}: {1}" -f ($i + 1), $allLines[$i])
    }
}

# 2. Check whether dist/v35-cjs exists on disk and is tracked by Git
Write-Host "`n[2/4] Checking dist/v35-cjs disk & Git status..." -ForegroundColor Cyan
$distV35 = Join-Path $RepoRoot 'dist\v35-cjs'
Write-Host ("  Disk exists : {0}" -f (Test-Path $distV35))
$trackedCount = @(& git ls-files dist/v35-cjs).Count
Write-Host ("  Git tracked : {0} file(s)" -f $trackedCount)
if ($trackedCount -eq 0) {
    Write-Host "  WARNING: dist/v35-cjs is NOT tracked in Git; Vercel serverless functions will fail to require it unless guarded or included." -ForegroundColor Yellow
}

# 3. Inspect commit 99b0aaf to see where unified nav was added
Write-Host "`n[3/4] Inspecting commit 99b0aaf (unified nav)..." -ForegroundColor Cyan
& git show --stat 99b0aaf
Write-Host "--- Nav lines in public\index.html (lines 139-260) ---" -ForegroundColor Gray
$idxLines = Get-Content -Path (Join-Path $RepoRoot 'public\index.html')
$maxLine  = [Math]::Min(260, $idxLines.Count)
for ($i = 138; $i -lt $maxLine; $i++) {
    if ($idxLines[$i] -match 'nav|href=|chladni|workstation|checkin|journey|toolkit|harmonic') {
        Write-Host ("{0,3}: {1}" -f ($i + 1), $idxLines[$i])
    }
}

# 4. Pull runtime error logs from current production Vercel deployment
Write-Host "`n[4/4] Fetching recent Vercel runtime logs for aroha-matrix-dbi4o41wj-starfish4.vercel.app..." -ForegroundColor Cyan
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    & vercel logs aroha-matrix-dbi4o41wj-starfish4.vercel.app 2>&1 | Select-Object -First 25 | ForEach-Object { Write-Host "  $_" }
} finally {
    $ErrorActionPreference = $prevEap
}