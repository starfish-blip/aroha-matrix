$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

$patchedAnything = $false
$restartFastApi = $false

Write-Host "=== [1] CHECK & CONDITIONALLY FIX LIVINGSTATERUNTIME.JS ESM ===" -ForegroundColor Cyan
if (Test-Path .\scripts\Patch-LivingStateRuntimeEsm.ps1) {
  $lsrFound = Get-ChildItem -Path . -Recurse -Filter "LivingStateRuntime.js" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch "\\node_modules\\|\\\.git\\|\\archive\\|\\_backups\\" } |
    Select-Object -First 1
  if (-not $lsrFound) {
    Write-Host "[SKIP] LivingStateRuntime.js not found anywhere in repo; continuing remaining gates." -ForegroundColor Yellow
  } else {
    try {
      $lsrDry = & .\scripts\Patch-LivingStateRuntimeEsm.ps1 -TargetFile $lsrFound.FullName 2>&1 | Out-String
      Write-Host $lsrDry.TrimEnd()
      if ($lsrDry -notmatch "ALREADY_CLEAN" -and $lsrDry -match "\[DRY RUN\]") {
        Write-Host "-> Applying LivingStateRuntime.js ESM patch..." -ForegroundColor Yellow
        & .\scripts\Patch-LivingStateRuntimeEsm.ps1 -TargetFile $lsrFound.FullName -Apply
        $patchedAnything = $true
      }
    } catch {
      Write-Host "[WARN] LivingStateRuntime.js check failed: $($_.Exception.Message)" -ForegroundColor Red
    }
  }
}

Write-Host "`n=== [2] CHECK & CONDITIONALLY FIX FASTAPI PM2 + CORS ===" -ForegroundColor Cyan
$port8000 = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
if (-not $port8000 -and (Test-Path .\scripts\Repair-FastApiPm2.ps1)) {
  Write-Host "-> Port 8000 not listening; running Repair-FastApiPm2.ps1 -Fix..." -ForegroundColor Yellow
  & .\scripts\Repair-FastApiPm2.ps1 -Fix
  $patchedAnything = $true
}

$corsTest = & curl.exe -sS -D - -o NUL --max-time 3 -X OPTIONS "http://127.0.0.1:8000/api/midi-note" `
  -H "Origin: http://127.0.0.1:8080" `
  -H "Access-Control-Request-Method: POST" `
  -H "Access-Control-Request-Headers: content-type" 2>&1 | Out-String
$corsOk = ($corsTest -match "(?m)^HTTP/\S+\s+200\b") -and ($corsTest -match "(?im)^access-control-allow-origin:\s*(http://127\.0\.0\.1:8080|\*)\s*$")
if (-not $corsOk -and (Test-Path .\scripts\Patch-FastApiMidiCors.ps1)) {
  Write-Host "-> /api/midi-note CORS preflight failed; applying Patch-FastApiMidiCors.ps1 -Apply..." -ForegroundColor Yellow
  & .\scripts\Patch-FastApiMidiCors.ps1 -Apply
  $patchedAnything = $true
  $restartFastApi = $true
} else {
  Write-Host "FastAPI /api/midi-note CORS preflight: OK" -ForegroundColor Green
}

if ($restartFastApi) {
  pm2 restart aroha-fastapi
  Start-Sleep -Seconds 2
}

Write-Host "`n=== [3] CHECK & CONDITIONALLY SYNC ROOT vs PUBLIC\ PARITY ===" -ForegroundColor Cyan
if (Test-Path .\scripts\Audit-RootPublicParity.ps1) {
  & .\scripts\Audit-RootPublicParity.ps1
  if ($LASTEXITCODE -ne 0) {
    Write-Host "-> Drift detected; syncing drifted root files from public\ (with backups)..." -ForegroundColor Yellow
    & .\scripts\Audit-RootPublicParity.ps1 -SyncFromPublic
    $patchedAnything = $true
  }
}

Write-Host "`n=== [4] CHECK & CONDITIONALLY APPLY VERCEL.JSON /PUBLIC/ REWRITES ===" -ForegroundColor Cyan
if (Test-Path .\scripts\Patch-VercelPublicRewrites.mjs) {
  $vDry = & node .\scripts\Patch-VercelPublicRewrites.mjs 2>&1 | Out-String
  Write-Host $vDry.TrimEnd()
  if ($vDry -match "\[DRY RUN\]") {
    Write-Host "-> Applying vercel.json /public/ rewrites..." -ForegroundColor Yellow
    node .\scripts\Patch-VercelPublicRewrites.mjs --apply
    $patchedAnything = $true
  }
}

Write-Host "`n=== [5] VERIFY 48-BYTE STD140 UBO (PRINTS MACRO PLAN IF FAILED) ===" -ForegroundColor Cyan
if (Test-Path .\scripts\verify-std140-ubo48.mjs) {
  node .\scripts\verify-std140-ubo48.mjs
  if ($LASTEXITCODE -ne 0) {
    Write-Host "-> UBO layout failed 48-byte std140 check. Generating exact macro-preserving rewrite for your real field names:" -ForegroundColor Yellow
    node .\scripts\plan-std140-ubo48-macros.mjs
  }
}

Write-Host "`n=== [6] FINAL LOCAL AUDIT SUMMARY ===" -ForegroundColor Cyan
if (Test-Path .\scripts\Invoke-ArohaAllThreeAudit.ps1) {
  & .\scripts\Invoke-ArohaAllThreeAudit.ps1
  $finalExit = $LASTEXITCODE
} else {
  $finalExit = 0
}

Write-Host "`nAuto-fix modified files: $patchedAnything | Final audit failures: $finalExit" -ForegroundColor $(if ($finalExit -eq 0) { "Green" } else { "Yellow" })
exit $finalExit