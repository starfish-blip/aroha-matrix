param(
  [switch]$Deploy
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

Write-Host "=== [1] LOCAL GATE CHECK (ALL THREE) ===" -ForegroundColor Cyan
& .\scripts\Invoke-ArohaAllThreeAudit.ps1
$localExit = $LASTEXITCODE
if ($localExit -ne 0) {
  Write-Host "BLOCKED: Local audit exited with $localExit failure(s). Fix local gates before deploying." -ForegroundColor Red
  exit $localExit
}

Write-Host "`n=== [2] PUBLIC HYGIENE & GIT STATUS ===" -ForegroundColor Cyan
$strayBaks = Get-ChildItem -Path .\public -Recurse -Filter "*.bak*" -ErrorAction SilentlyContinue
if ($strayBaks) {
  Write-Host "BLOCKED: Stray backup files found in public\:" -ForegroundColor Red
  $strayBaks | Select-Object FullName
  exit 2
}
git status -sb

if ($Deploy) {
  Write-Host "`n=== [3] VERCEL PRODUCTION DEPLOY ===" -ForegroundColor Cyan
  vercel --prod --yes
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Vercel deploy failed (exit $LASTEXITCODE)." -ForegroundColor Red
    exit $LASTEXITCODE
  }
} else {
  Write-Host "`n[INFO] Skipping vercel --prod --yes (pass -Deploy to publish first)." -ForegroundColor Yellow
}

Write-Host "`n=== [4] LIVE SMOKE PARITY (starmaps13.com & aroha-matrix.vercel.app) ===" -ForegroundColor Cyan
$smokeScript = ".\scripts\smoke-live-starmaps13.mjs"
if (Test-Path $smokeScript) {
  node $smokeScript
  exit $LASTEXITCODE
} else {
  Write-Host "MISSING: $smokeScript — running direct HTTP status fallback." -ForegroundColor Yellow
  $urls = @(
    "https://starmaps13.com/",
    "https://starmaps13.com/checkin.html",
    "https://starmaps13.com/chladni_emergent_stage.html",
    "https://starmaps13.com/phonetic_emergent_wheels.html",
    "https://starmaps13.com/js/aroha-emergent-engine.js",
    "https://starmaps13.com/sw.js"
  )
  foreach ($u in $urls) {
    $line = & curl.exe -sS -I --max-time 8 $u 2>&1 | Select-String -Pattern "^HTTP/" | Select-Object -First 1
    Write-Host "$u -> $line"
  }
}