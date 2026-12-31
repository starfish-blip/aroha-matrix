param(
  [switch]$SyncFromPublic
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

$assets = @(
  "index.html",
  "sw.js",
  "checkin.html",
  "chladni_emergent_stage.html",
  "phonetic_emergent_wheels.html",
  "js\aroha-emergent-engine.js",
  "js\LivingStateRuntime.js"
)

Write-Host "=== [1] ROOT vs PUBLIC\ ASSET PARITY ===" -ForegroundColor Cyan
$driftCount = 0
$rows = foreach ($rel in $assets) {
  $rootPath = Join-Path $repoRoot $rel
  $pubPath = Join-Path $repoRoot (Join-Path "public" $rel)
  $hasRoot = Test-Path $rootPath
  $hasPub = Test-Path $pubPath

  $rootHash = if ($hasRoot) { (Get-FileHash $rootPath -Algorithm SHA256).Hash.Substring(0, 12) } else { "-" }
  $pubHash = if ($hasPub) { (Get-FileHash $pubPath -Algorithm SHA256).Hash.Substring(0, 12) } else { "-" }

  $state = if ($hasRoot -and $hasPub -and ($rootHash -eq $pubHash)) {
    "MATCH"
  } elseif ($hasRoot -and $hasPub) {
    $driftCount++
    "DRIFT"
  } elseif ($hasPub -and -not $hasRoot) {
    "PUBLIC_ONLY"
  } elseif ($hasRoot -and -not $hasPub) {
    $driftCount++
    "ROOT_ONLY"
  } else {
    "MISSING_BOTH"
  }

  [PSCustomObject]@{
    Asset    = $rel
    Status   = $state
    RootHash = $rootHash
    PubHash  = $pubHash
  }
}
$rows | Format-Table -AutoSize

Write-Host "=== [2] VERCEL.JSON REWRITES & OUTPUT CONFIG ===" -ForegroundColor Cyan
if (Test-Path ".\vercel.json") {
  Get-Content .\vercel.json
} else {
  Write-Host "vercel.json NOT FOUND in repo root." -ForegroundColor Yellow
}

Write-Host "`n=== [3] SERVER.CJS STATIC & REDIRECT ROUTES ===" -ForegroundColor Cyan
if (Test-Path ".\server.cjs") {
  Select-String -Path .\server.cjs -Pattern "express\.static|tab1-checkin|checkin|chladni|phonetic|emergent|LivingState|redirect|sendFile"
}

Write-Host "`n=== [4] PUBLIC\ STRAY BACKUP CHECK ===" -ForegroundColor Cyan
$baks = Get-ChildItem -Path .\public -Recurse -Include *.bak, *.bak.*, *.old, *.tmp -ErrorAction SilentlyContinue
if ($baks) {
  Write-Host "STRAY BACKUPS IN PUBLIC\:" -ForegroundColor Red
  $baks | Select-Object FullName
  $driftCount++
} else {
  Write-Host "Clean: zero stray backup files in public\." -ForegroundColor Green
}

if ($SyncFromPublic) {
  Write-Host "`n=== [5] SYNCING DRIFTED ROOT FILES FROM PUBLIC\ ===" -ForegroundColor Cyan
  New-Item -ItemType Directory -Path .\archive\backups -Force | Out-Null
  $ts = Get-Date -Format "yyyyMMdd-HHmmss"
  foreach ($r in $rows) {
    if ($r.Status -eq "DRIFT") {
      $src = Join-Path $repoRoot (Join-Path "public" $r.Asset)
      $dst = Join-Path $repoRoot $r.Asset
      $safeName = ($r.Asset -replace "[\\/]", "_")
      $bak = Join-Path $repoRoot "archive\backups\root_${safeName}.${ts}.bak"
      Copy-Item -Path $dst -Destination $bak -Force
      Copy-Item -Path $src -Destination $dst -Force
      Write-Host "Synced $($r.Asset) from public\ -> root (backup: $bak)" -ForegroundColor Green
    }
  }
}

exit $driftCount