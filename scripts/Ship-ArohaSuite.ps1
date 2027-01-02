param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080,
  [string]$LiveUrl = 'https://starmaps13.com',
  [string]$CommitMessage = 'feat: release AROHA Journey, MIDI Sound-to-Object TinyLev bridge, choreographer, and verification suite',
  [switch]$Ship,
  [switch]$AllowUnrelatedDirty
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$Allowlist = @(
  # Documentation & OpenSCAD Hardware
  'docs/AROHA_JOURNEY_SOUND_OBJECT_MAP.md',
  'hardware/tinylev_aroha_frame.scad',
  'scripts/Generate-TinyLevHardware.ps1',

  # AROHA Journey (Hopf-Chladni 1+1=3) + Live Bus + Reel Recorder
  'public/aroha_journey.html',
  'public/js/aroha-hopf-engine.js',
  'public/js/aroha-journey-chapters.js',
  'public/js/aroha-journey-store.js',
  'public/js/aroha-trail-buffer.js',
  'public/js/aroha-live-bus.js',
  'public/js/aroha-reel-recorder.js',
  'scripts/verify-aroha-journey-playwright.mjs',
  'scripts/Verify-ArohaJourney.ps1',

  # AROHA Sound-to-Object + TinyLev 40kHz Firmware, Serial & Choreographer
  'public/aroha_sound_object.html',
  'public/aroha_meaning_lab.html',
  'aroha_meaning_lab.html',
  'public/js/aroha-sound-object-engine.js',
  'public/js/aroha-tinylev-serial.js',
  'public/js/aroha-tinylev-choreographer.js',
  'firmware/tinylev_aroha_serial/tinylev_aroha_serial.ino',
  'scripts/verify-aroha-sound-object-playwright.mjs',
  'scripts/Verify-ArohaSoundObject.ps1',

  # Cross-Tab Bus, Offline PWA, Studio, Bench, Reel MP4 & Master CLI
  'scripts/verify-aroha-live-bus-playwright.mjs',
  'scripts/Verify-ArohaLiveBus.ps1',
  'scripts/verify-aroha-offline-pwa-playwright.mjs',
  'scripts/Verify-ArohaOfflinePwa.ps1',
  'scripts/Test-TinyLevSerialBench.ps1',
  'scripts/Start-ArohaStudioSession.ps1',
  'scripts/Convert-ArohaReelToMp4.ps1',
  'scripts/Invoke-ArohaSuite.ps1',

  # Portal Registration, Vercel Rewrites & Release Gates
  'scripts/Register-ArohaJourneyAndObject.ps1',
  'scripts/Patch-VercelArohaRewrites.ps1',
  'scripts/Release-ArohaPortal.ps1',
  'scripts/Verify-LiveArohaDeploy.ps1',
  'scripts/Check-ArohaLiveStatus.ps1',
  'scripts/Ship-ArohaSuite.ps1',
  'public/index.html',
  'index.html',
  'public/sw.js',
  'sw.js',
  'vercel.json',
  'scripts/smoke-live-starmaps13.mjs'
)

Write-Host "=== [1/4] Syncing sw.js Parity & Running Local 5-Suite Pre-Flight ===" -ForegroundColor Cyan
if ((Test-Path '.\public\sw.js') -and (Test-Path '.\sw.js')) {
  $pubBytes  = [System.IO.File]::ReadAllBytes((Join-Path $RepoRoot 'public\sw.js'))
  $rootBytes = [System.IO.File]::ReadAllBytes((Join-Path $RepoRoot 'sw.js'))
  if ([System.Convert]::ToBase64String($pubBytes) -ne [System.Convert]::ToBase64String($rootBytes)) {
    [System.IO.File]::WriteAllBytes((Join-Path $RepoRoot 'sw.js'), $pubBytes)
    Write-Host "Synced .\public\sw.js -> .\sw.js" -ForegroundColor Green
  }
}

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Invoke-ArohaSuite.ps1') -Action verify -Port $Port
if ($LASTEXITCODE -ne 0) {
  throw "Local 5-suite verification failed (exit $LASTEXITCODE)."
}

Write-Host "`n=== [2/4] Auditing Allowlist & Unrelated Dirty Files ===" -ForegroundColor Cyan
$existingAllowlist = New-Object System.Collections.Generic.List[string]
foreach ($rel in $Allowlist) {
  if (Test-Path ($rel -replace '/', '\')) {
    $existingAllowlist.Add($rel)
  }
}
Write-Host ("Allowlist files present: {0} / {1}" -f $existingAllowlist.Count, $Allowlist.Count) -ForegroundColor Green

$statusLines = @(git status --porcelain)
$outsideFiles = New-Object System.Collections.Generic.List[string]
foreach ($line in $statusLines) {
  if ($line.Length -lt 4) { continue }
  $pathPart = $line.Substring(3).Trim().Trim('"')
  if ($pathPart -match ' -> ') { $pathPart = ($pathPart -split ' -> ')[-1].Trim('"') }
  if ($Allowlist -notcontains $pathPart) {
    $outsideFiles.Add($line)
  }
}

if ($outsideFiles.Count -gt 0) {
  Write-Host "Files modified/untracked OUTSIDE this release allowlist:" -ForegroundColor Yellow
  $outsideFiles | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
} else {
  Write-Host "No unrelated dirty files outside allowlist." -ForegroundColor Green
}

if (-not $Ship) {
  Write-Host "`nDRY-RUN COMPLETE. No git commit, deploy, or push was executed." -ForegroundColor Yellow
  Write-Host "Run with -Ship to stage allowlist, commit, deploy to Vercel, verify live HTTPS, and push." -ForegroundColor Yellow
  exit 0
}

if ($outsideFiles.Count -gt 0 -and -not $AllowUnrelatedDirty) {
  throw "Aborting -Ship because unrelated dirty files exist. Stash them or pass -AllowUnrelatedDirty."
}

Write-Host "`n=== [3/4] Staging Allowlist & Committing ===" -ForegroundColor Cyan
foreach ($rel in $existingAllowlist) {
  git add -- $rel
  if ($LASTEXITCODE -ne 0) { throw "git add failed on $rel" }
}

git diff --cached --stat
git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Host "Nothing new to commit (allowlist already clean in HEAD)." -ForegroundColor DarkGray
} else {
  git commit -m $CommitMessage
  if ($LASTEXITCODE -ne 0) { throw "git commit failed (exit $LASTEXITCODE)" }
}

Write-Host "`n=== [4/4] Deploying to Vercel, Verifying Live HTTPS & Pushing ===" -ForegroundColor Cyan
$relArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $RepoRoot 'scripts\Invoke-ArohaSuite.ps1'), '-Action', 'release', '-Port', "$Port", '-LiveUrl', $LiveUrl)
if ($AllowUnrelatedDirty) { $relArgs += '-AllowDirty' }
& powershell.exe @relArgs
if ($LASTEXITCODE -ne 0) {
  throw "Release & live HTTPS verification failed (exit $LASTEXITCODE). Skipping git push."
}

$branch = (git rev-parse --abbrev-ref HEAD).Trim()
git push origin $branch
if ($LASTEXITCODE -ne 0) { throw "git push failed (exit $LASTEXITCODE)" }

Write-Host "`nSHIP COMPLETE: Committed, Deployed, Live-Verified & Pushed on $branch." -ForegroundColor Green