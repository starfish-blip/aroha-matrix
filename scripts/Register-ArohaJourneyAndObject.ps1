param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [switch]$Apply,
  [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$StrictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
$Utf8NoBom  = New-Object System.Text.UTF8Encoding($false)

$SwAssets = @(
  '/aroha_journey.html',
  '/js/aroha-hopf-engine.js',
  '/js/aroha-journey-chapters.js',
  '/js/aroha-journey-store.js',
  '/js/aroha-trail-buffer.js',
  '/aroha_sound_object.html',
  '/js/aroha-sound-object-engine.js',
  '/js/aroha-tinylev-serial.js'
)

$SmokeRoutes = @(
  '/aroha_journey.html',
  '/aroha_sound_object.html',
  '/js/aroha-hopf-engine.js',
  '/js/aroha-sound-object-engine.js',
  '/js/aroha-tinylev-serial.js'
)

function Resolve-FirstExisting {
  param([string[]]$Candidates)
  foreach ($rel in $Candidates) {
    $full = Join-Path $RepoRoot $rel
    if (Test-Path $full) { return $full }
  }
  return $null
}

function Test-NoBomUtf8 {
  param([string]$Path)
  $b = [System.IO.File]::ReadAllBytes($Path)
  $bom8  = ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
  $bom16 = ($b.Length -ge 2 -and (($b[0] -eq 0xFF -and $b[1] -eq 0xFE) -or ($b[0] -eq 0xFE -and $b[1] -eq 0xFF)))
  $okUtf8 = $true
  try { [void]$StrictUtf8.GetString($b) } catch { $okUtf8 = $false }
  return [PSCustomObject]@{
    Path      = $Path
    Bytes     = $b.Length
    HasBom    = ($bom8 -or $bom16)
    ValidUtf8 = $okUtf8
  }
}

function Show-Matches {
  param([string]$Label, [string]$Path, [string]$Pattern, [int]$MaxLines = 18)
  Write-Host ("--- {0} ({1}) ---" -f $Label, $Path) -ForegroundColor Cyan
  $hits = Select-String -Path $Path -Pattern $Pattern -ErrorAction SilentlyContinue | Select-Object -First $MaxLines
  if (-not $hits) {
    Write-Host "  (no pattern matches)" -ForegroundColor DarkGray
    return
  }
  foreach ($h in $hits) {
    Write-Host ("  L{0}: {1}" -f $h.LineNumber, $h.Line.Trim())
  }
}

function Backup-File {
  param([string]$SourcePath, [string]$BackupDir)
  if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null }
  $safeName = ($SourcePath.Replace($RepoRoot, '').TrimStart('\') -replace '[\\/:*?"<>|]', '__')
  $dest = Join-Path $BackupDir $safeName
  Copy-Item -Path $SourcePath -Destination $dest -Force
  return $dest
}

function Invoke-NodeSyntaxCheck {
  param([string]$JsPath)
  $out = & node --check $JsPath 2>&1
  return ($LASTEXITCODE -eq 0), ($out -join "`n")
}

# 1. Resolve target files
$IndexPath  = Resolve-FirstExisting @('public\index.html', 'index.html')
$SwPath     = Resolve-FirstExisting @('public\sw.js', 'sw.js')
$SmokePath  = Resolve-FirstExisting @('scripts\smoke-live-starmaps13.mjs')
$VercelPath = Resolve-FirstExisting @('vercel.json')
$ServerPath = Resolve-FirstExisting @('server.cjs')

Write-Host "=== [1/4] Target Discovery & Encoding Audit ===" -ForegroundColor Cyan
$TargetMap = [ordered]@{
  'index.html'               = $IndexPath
  'sw.js'                    = $SwPath
  'smoke-live-starmaps13.mjs'= $SmokePath
  'vercel.json'              = $VercelPath
  'server.cjs'               = $ServerPath
}
foreach ($k in $TargetMap.Keys) {
  $p = $TargetMap[$k]
  if (-not $p) {
    Write-Host ("MISSING: {0}" -f $k) -ForegroundColor Yellow
  } else {
    $enc = Test-NoBomUtf8 -Path $p
    $color = if ($enc.HasBom -or -not $enc.ValidUtf8) { 'Red' } else { 'Green' }
    Write-Host ("FOUND:   {0} -> {1} ({2} bytes, BOM={3}, UTF8={4})" -f $k, $p, $enc.Bytes, $enc.HasBom, $enc.ValidUtf8) -ForegroundColor $color
  }
}

# Verify the 8 new local assets actually exist under public\ before registering them
Write-Host "`n=== [2/4] Verifying Local Assets Under .\public ===" -ForegroundColor Cyan
$MissingLocal = New-Object System.Collections.Generic.List[string]
foreach ($asset in $SwAssets) {
  $localPath = Join-Path $RepoRoot ('public' + ($asset -replace '/', '\'))
  if (Test-Path $localPath) {
    Write-Host ("PASS: {0}" -f $localPath) -ForegroundColor Green
  } else {
    Write-Host ("MISSING LOCAL ASSET: {0}" -f $localPath) -ForegroundColor Red
    $MissingLocal.Add($asset)
  }
}

# 2. Inspect contents
Write-Host "`n=== [3/4] Structure Inspection ===" -ForegroundColor Cyan
if ($IndexPath)  { Show-Matches -Label 'index.html' -Path $IndexPath -Pattern '<nav|</nav>|</main>|aroha_journey|aroha_sound_object|checkin\.html|chladni' }
if ($SwPath)     { Show-Matches -Label 'sw.js' -Path $SwPath -Pattern 'CACHE|ASSETS|PRECACHE|urls|checkin\.html|/js/|aroha_journey|aroha_sound_object' }
if ($SmokePath)  { Show-Matches -Label 'smoke-live-starmaps13.mjs' -Path $SmokePath -Pattern 'checkin\.html|/sw\.js|aroha_journey|aroha_sound_object|routes|paths|urls|http' }
if ($VercelPath) { Show-Matches -Label 'vercel.json' -Path $VercelPath -Pattern 'rewrites|redirects|public|destination|source|js|html' }
if ($ServerPath) { Show-Matches -Label 'server.cjs' -Path $ServerPath -Pattern 'static|public|aroha_journey|aroha_sound_object|checkin|html' }

# Compute deltas
$MissingInSw = @()
if ($SwPath) {
  $swText = [System.IO.File]::ReadAllText($SwPath, $StrictUtf8)
  $MissingInSw = @($SwAssets | Where-Object { $swText -notlike "*$_*" })
}

$MissingInSmoke = @()
if ($SmokePath) {
  $smokeText = [System.IO.File]::ReadAllText($SmokePath, $StrictUtf8)
  $MissingInSmoke = @($SmokeRoutes | Where-Object { $smokeText -notlike "*$_*" })
}

$MissingInIndex = @()
if ($IndexPath) {
  $idxText = [System.IO.File]::ReadAllText($IndexPath, $StrictUtf8)
  $MissingInIndex = @('/aroha_journey.html', '/aroha_sound_object.html' | Where-Object { $idxText -notlike "*$_*" })
}

Write-Host "`n=== [4/4] Planned Registration Delta ===" -ForegroundColor Cyan
Write-Host ("sw.js missing ({0}):    {1}" -f $MissingInSw.Count, ($MissingInSw -join ', '))
Write-Host ("smoke missing ({0}):    {1}" -f $MissingInSmoke.Count, ($MissingInSmoke -join ', '))
Write-Host ("index.html missing ({0}): {1}" -f $MissingInIndex.Count, ($MissingInIndex -join ', '))

if (-not $Apply) {
  Write-Host "`nDRY-RUN COMPLETE. No files were modified." -ForegroundColor Yellow
  Write-Host "Review the inspected lines above, then re-run with -Apply to patch cleanly." -ForegroundColor Yellow
  exit 0
}

if ($MissingLocal.Count -gt 0) {
  throw ("Aborting -Apply: local assets missing under .\public: {0}" -f ($MissingLocal -join ', '))
}

# Git dirty-file guard on the 3 files we may modify
$GitAvailable = $null -ne (Get-Command git -ErrorAction SilentlyContinue)
if ($GitAvailable -and -not $AllowDirty) {
  $targetsToGuard = @($IndexPath, $SwPath, $SmokePath) | Where-Object { $_ }
  foreach ($tp in $targetsToGuard) {
    $relGit = $tp.Replace($RepoRoot, '').TrimStart('\').Replace('\', '/')
    $st = (& git status --porcelain -- $relGit 2>$null)
    if ($st) {
      throw ("Refusing to patch dirty file '{0}' ({1}). Commit/stash it or pass -AllowDirty." -f $relGit, ($st -join '; '))
    }
  }
}

$BackupDir = Join-Path $env:TEMP ("aroha-register-backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
Write-Host "`n=== Applying Guarded Patches (Backups: $BackupDir) ===" -ForegroundColor Cyan

# --- Patch A: sw.js ---
if ($SwPath -and $MissingInSw.Count -gt 0) {
  $bak = Backup-File -SourcePath $SwPath -BackupDir $BackupDir
  $text = [System.IO.File]::ReadAllText($SwPath, $StrictUtf8)

  # Match a string-literal precache array containing '/', '/index.html', '/checkin.html', or '/chladni...'
  $arrPattern = '(?s)(\[\s*(?:[''"]\/[^''"]*[''"]\s*,\s*)*[''"]\/(?:index\.html|checkin\.html|chladni[^''"]*|sw\.js)?[''"])'
  $m = [regex]::Match($text, $arrPattern)
  if (-not $m.Success) {
    Write-Host "WARN: Could not safely match a string-array precache list in $SwPath; skipped sw.js." -ForegroundColor Yellow
  } else {
    $quote = if ($m.Value -match '"') { '"' } else { "'" }
    $insertItems = ($MissingInSw | ForEach-Object { "  {0}{1}{0}," -f $quote, $_ }) -join "`n"
    $openIdx = $m.Index + 1
    $updated = $text.Insert($openIdx, "`n$insertItems")

    # Bump version suffix like v12 -> v13 inside CACHE constant if present
    $verRegex = [regex]'((?:CACHE_NAME|CACHE_VERSION|STATIC_CACHE|CACHE)\s*=\s*[''"][^''"]*?-v)(\d+)([''"])'
    if ($verRegex.IsMatch($updated)) {
      $updated = $verRegex.Replace($updated, {
        param($vm)
        $nextVer = ([int]$vm.Groups[2].Value) + 1
        Write-Host ("Bumping SW cache version: v{0} -> v{1}" -f $vm.Groups[2].Value, $nextVer) -ForegroundColor Green
        return ($vm.Groups[1].Value + $nextVer + $vm.Groups[3].Value)
      }, 1)
    } else {
      Write-Host "INFO: No -v<N> cache version token matched in sw.js; bump cache name manually if needed." -ForegroundColor Yellow
    }

    [System.IO.File]::WriteAllText($SwPath, $updated, $Utf8NoBom)
    $ok, $errOut = Invoke-NodeSyntaxCheck -JsPath $SwPath
    if (-not $ok) {
      Copy-Item -Path $bak -Destination $SwPath -Force
      throw "Rolled back sw.js after node --check failed:`n$errOut"
    }
    Write-Host ("PATCHED & VERIFIED: {0} (+{1} assets)" -f $SwPath, $MissingInSw.Count) -ForegroundColor Green
  }
}

# --- Patch B: scripts/smoke-live-starmaps13.mjs ---
if ($SmokePath -and $MissingInSmoke.Count -gt 0) {
  $bak = Backup-File -SourcePath $SmokePath -BackupDir $BackupDir
  $text = [System.IO.File]::ReadAllText($SmokePath, $StrictUtf8)

  # Match a plain string array of routes (refuse to blindly edit object arrays like { path: '/...' })
  $strArrPattern = '(?s)(\[\s*(?:[''"]\/[^''"]*[''"]\s*,\s*)*[''"]\/(?:checkin\.html|sw\.js|chladni[^''"]*|js\/[^''"]*)[''"])'
  $m = [regex]::Match($text, $strArrPattern)
  if (-not $m.Success) {
    Write-Host "WARN: $SmokePath does not appear to use a plain string route array (likely object entries); skipped to avoid syntax damage." -ForegroundColor Yellow
  } else {
    $quote = if ($m.Value -match '"') { '"' } else { "'" }
    $insertItems = ($MissingInSmoke | ForEach-Object { "  {0}{1}{0}," -f $quote, $_ }) -join "`n"
    $updated = $text.Insert($m.Index + 1, "`n$insertItems")

    [System.IO.File]::WriteAllText($SmokePath, $updated, $Utf8NoBom)
    $ok, $errOut = Invoke-NodeSyntaxCheck -JsPath $SmokePath
    if (-not $ok) {
      Copy-Item -Path $bak -Destination $SmokePath -Force
      throw "Rolled back smoke-live-starmaps13.mjs after node --check failed:`n$errOut"
    }
    Write-Host ("PATCHED & VERIFIED: {0} (+{1} routes)" -f $SmokePath, $MissingInSmoke.Count) -ForegroundColor Green
  }
}

# --- Patch C: index.html ---
if ($IndexPath -and $MissingInIndex.Count -gt 0) {
  $bak = Backup-File -SourcePath $IndexPath -BackupDir $BackupDir
  $text = [System.IO.File]::ReadAllText($IndexPath, $StrictUtf8)

  $links = New-Object System.Collections.Generic.List[string]
  if ($MissingInIndex -contains '/aroha_journey.html') {
    $links.Add('    <a href="/aroha_journey.html">AROHA Journey (Hopf-Chladni 1+1=3)</a>')
  }
  if ($MissingInIndex -contains '/aroha_sound_object.html') {
    $links.Add('    <a href="/aroha_sound_object.html">AROHA Sound-to-Object (MIDI 3D Sculptor)</a>')
  }

  $block = @(
    '  <!-- aroha-journey-object-links:start -->',
    '  <div class="aroha-extra-routes" style="display:flex;flex-wrap:wrap;gap:10px;margin:12px 0;">',
    ($links -join "`n"),
    '  </div>',
    '  <!-- aroha-journey-object-links:end -->'
  ) -join "`n"

  $anchorRegex = [regex]'(?i)(</nav>|</main>|</body>)'
  $am = $anchorRegex.Match($text)
  if (-not $am.Success) {
    Write-Host "WARN: No </nav>, </main>, or </body> anchor found in $IndexPath; skipped." -ForegroundColor Yellow
  } else {
    $updated = $text.Insert($am.Index, "`n$block`n")
    [System.IO.File]::WriteAllText($IndexPath, $updated, $Utf8NoBom)
    Write-Host ("PATCHED: {0} (+{1} links before {2})" -f $IndexPath, $MissingInIndex.Count, $am.Value) -ForegroundColor Green
  }
}

Write-Host "`n=== Post-Patch Encoding & Git Diff Check ===" -ForegroundColor Cyan
foreach ($p in @($IndexPath, $SwPath, $SmokePath) | Where-Object { $_ }) {
  $enc = Test-NoBomUtf8 -Path $p
  Write-Host ("{0} | bytes={1} | BOM={2} | UTF8={3}" -f $p, $enc.Bytes, $enc.HasBom, $enc.ValidUtf8)
}
if ($GitAvailable) {
  & git status -s
  & git diff --stat
}