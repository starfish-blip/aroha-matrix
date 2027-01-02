param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [string]$LiveUrl = 'https://starmaps13.com'
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$Base = $LiveUrl.TrimEnd('/')
$Failures = New-Object System.Collections.Generic.List[string]

Write-Host "=== [1/4] Checking Live Service Worker Precache ($Base/sw.js) ===" -ForegroundColor Cyan
$ExpectedSwAssets = @(
  '/aroha_journey.html',
  '/js/aroha-hopf-engine.js',
  '/js/aroha-journey-chapters.js',
  '/js/aroha-journey-store.js',
  '/js/aroha-trail-buffer.js',
  '/aroha_sound_object.html',
  '/js/aroha-sound-object-engine.js',
  '/js/aroha-tinylev-serial.js'
)

try {
  $swResp = Invoke-WebRequest -Uri "$Base/sw.js" -UseBasicParsing -TimeoutSec 20
  if ($swResp.StatusCode -ne 200) {
    $Failures.Add("Live /sw.js returned HTTP $($swResp.StatusCode)")
  } else {
    $swBody = [string]$swResp.Content
    $missing = @($ExpectedSwAssets | Where-Object { $swBody -notlike "*$_*" })
    if ($missing.Count -gt 0) {
      Write-Host ("FAIL: Live /sw.js missing {0} assets: {1}" -f $missing.Count, ($missing -join ', ')) -ForegroundColor Red
      $Failures.Add("Live /sw.js missing assets: $($missing -join ', ')")
    } else {
      Write-Host "PASS: Live /sw.js includes all 8 Journey & Sound-Object assets." -ForegroundColor Green
    }
  }
} catch {
  Write-Host ("FAIL: Could not fetch $Base/sw.js -> {0}" -f $_.Exception.Message) -ForegroundColor Red
  $Failures.Add("Live /sw.js request failed")
}

Write-Host "`n=== [2/4] Live Playwright WebGL2 Gate: /aroha_journey.html ===" -ForegroundColor Cyan
$journeyPw = Join-Path $RepoRoot 'scripts\verify-aroha-journey-playwright.mjs'
if (-not (Test-Path $journeyPw)) {
  $Failures.Add("Missing $journeyPw")
} else {
  & node $journeyPw "$Base/aroha_journey.html"
  if ($LASTEXITCODE -ne 0) {
    Write-Host "FAIL: Live aroha_journey.html Playwright check failed (exit $LASTEXITCODE)" -ForegroundColor Red
    $Failures.Add("Live Playwright failed on /aroha_journey.html")
  } else {
    Write-Host "PASS: Live /aroha_journey.html rendered WebGL2 with 0 console/GL errors." -ForegroundColor Green
  }
}

Write-Host "`n=== [3/4] Live Playwright WebGL2 Gate: /aroha_sound_object.html ===" -ForegroundColor Cyan
$objPw = Join-Path $RepoRoot 'scripts\verify-aroha-sound-object-playwright.mjs'
if (-not (Test-Path $objPw)) {
  $Failures.Add("Missing $objPw")
} else {
  & node $objPw "$Base/aroha_sound_object.html"
  if ($LASTEXITCODE -ne 0) {
    Write-Host "FAIL: Live aroha_sound_object.html Playwright check failed (exit $LASTEXITCODE)" -ForegroundColor Red
    $Failures.Add("Live Playwright failed on /aroha_sound_object.html")
  } else {
    Write-Host "PASS: Live /aroha_sound_object.html passed WebGL2, triad, OBJ & serial checks." -ForegroundColor Green
  }
}

Write-Host "`n=== [4/4] Local server.cjs Route Audit (Read-Only) ===" -ForegroundColor Cyan
$serverCjs = Join-Path $RepoRoot 'server.cjs'
if (Test-Path $serverCjs) {
  $hits = Select-String -Path $serverCjs -Pattern 'express\.static|public|aroha_journey|aroha_sound_object|listen\(' -ErrorAction SilentlyContinue | Select-Object -First 15
  foreach ($h in $hits) {
    Write-Host ("  L{0}: {1}" -f $h.LineNumber, $h.Line.Trim()) -ForegroundColor DarkGray
  }
} else {
  Write-Host "  INFO: server.cjs not found in repo root." -ForegroundColor DarkGray
}

Write-Host "`n=== Live Verification Summary ===" -ForegroundColor Cyan
if ($Failures.Count -gt 0) {
  $Failures | ForEach-Object { Write-Host " - $_" -ForegroundColor Red }
  exit 1
}
Write-Host "ALL LIVE PRODUCTION CHECKS PASSED on $Base." -ForegroundColor Green
exit 0