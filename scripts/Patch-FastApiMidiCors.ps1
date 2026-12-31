param(
  [switch]$Apply,
  [string]$TargetFile = ""
)

$ErrorActionPreference = "Stop"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

function Find-BalancedCloseParen {
  param([string]$Text, [int]$OpenIndex)
  $depth = 0
  $inSingle = $false
  $inDouble = $false
  $escaped = $false
  for ($i = $OpenIndex; $i -lt $Text.Length; $i++) {
    $ch = $Text[$i]
    if ($escaped) { $escaped = $false; continue }
    if ($ch -eq '\') { $escaped = $true; continue }
    if (-not $inDouble -and $ch -eq "'") { $inSingle = -not $inSingle; continue }
    if (-not $inSingle -and $ch -eq '"') { $inDouble = -not $inDouble; continue }
    if ($inSingle -or $inDouble) { continue }
    if ($ch -eq '(') { $depth++ }
    elseif ($ch -eq ')') {
      $depth--
      if ($depth -eq 0) { return $i }
    }
  }
  return -1
}

if (-not $TargetFile) {
  $pyFiles = Get-ChildItem -Path . -Recurse -Filter "*.py" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch "\\\.venv\\|\\venv\\|\\node_modules\\|\\__pycache__\\|\\archive\\" }

  $match = $pyFiles | Select-String -Pattern "midi-note" | Select-Object -First 1
  if (-not $match) {
    $match = $pyFiles | Select-String -Pattern "FastAPI\(" | Select-Object -First 1
  }
  if (-not $match) {
    throw "No FastAPI .py file containing 'midi-note' or 'FastAPI(' found. Pass -TargetFile explicitly."
  }
  $TargetFile = $match.Path
}

if (-not (Test-Path $TargetFile)) {
  throw "Target file does not exist: $TargetFile"
}

$content = [System.IO.File]::ReadAllText($TargetFile)
$appMatch = [regex]::Match($content, "(?m)^([A-Za-z_]\w*)\s*=\s*FastAPI\s*\(")
if (-not $appMatch.Success) {
  throw "Could not find '<app> = FastAPI(' in $TargetFile. Inspect file and patch manually."
}
$appVar = $appMatch.Groups[1].Value

$corsBlock = @"
# AROHA_MIDI_CORS_START
AROHA_ALLOWED_ORIGINS = [
    "http://127.0.0.1:8080",
    "http://localhost:8080",
    "http://127.0.0.1:3013",
    "http://localhost:3013",
    "https://starmaps13.com",
    "https://www.starmaps13.com",
]

$appVar.add_middleware(
    CORSMiddleware,
    allow_origins=AROHA_ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)
# AROHA_MIDI_CORS_END
"@

$updated = $content

if ($updated -notmatch "from\s+fastapi\.middleware\.cors\s+import\s+CORSMiddleware") {
  $importMatch = [regex]::Match($updated, "(?m)^from\s+fastapi\b[^\r\n]*")
  if ($importMatch.Success) {
    $insertAt = $importMatch.Index + $importMatch.Length
    $updated = $updated.Insert($insertAt, "`nfrom fastapi.middleware.cors import CORSMiddleware")
  } else {
    $updated = "from fastapi.middleware.cors import CORSMiddleware`n" + $updated
  }
}

$markerRegex = "(?s)# AROHA_MIDI_CORS_START.*?# AROHA_MIDI_CORS_END"
if ($updated -match $markerRegex) {
  $updated = [regex]::Replace($updated, $markerRegex, $corsBlock)
  $mode = "REPLACED_MARKER_BLOCK"
} else {
  $mwPattern = "(?m)^[ \t]*" + [regex]::Escape($appVar) + "\.add_middleware\s*\(\s*CORSMiddleware\b"
  $mwMatch = [regex]::Match($updated, $mwPattern)
  if ($mwMatch.Success) {
    $openIdx = $updated.IndexOf("(", $mwMatch.Index)
    $closeIdx = Find-BalancedCloseParen -Text $updated -OpenIndex $openIdx
    if ($closeIdx -lt 0) { throw "Unbalanced parentheses in existing add_middleware(CORSMiddleware, ...) call." }
    $updated = $updated.Substring(0, $mwMatch.Index) + $corsBlock + $updated.Substring($closeIdx + 1)
    $mode = "REPLACED_EXISTING_MIDDLEWARE"
  } else {
    $appMatch2 = [regex]::Match($updated, "(?m)^" + [regex]::Escape($appVar) + "\s*=\s*FastAPI\s*\(")
    $openIdx = $updated.IndexOf("(", $appMatch2.Index)
    $closeIdx = Find-BalancedCloseParen -Text $updated -OpenIndex $openIdx
    if ($closeIdx -lt 0) { throw "Unbalanced parentheses in $appVar = FastAPI(...) call." }
    $lineEnd = $updated.IndexOf("`n", $closeIdx)
    if ($lineEnd -lt 0) { $lineEnd = $updated.Length } else { $lineEnd++ }
    $updated = $updated.Insert($lineEnd, "`n$corsBlock`n")
    $mode = "INSERTED_AFTER_FASTAPI_INIT"
  }
}

Write-Host "Target file : $TargetFile" -ForegroundColor Cyan
Write-Host "FastAPI var : $appVar"
Write-Host "Patch mode  : $mode"

if (-not $Apply) {
  Write-Host "`n[DRY RUN] Block to be written:" -ForegroundColor Yellow
  Write-Host $corsBlock
  Write-Host "`nRe-run with -Apply to back up to archive\backups\, patch, and verify syntax via py_compile." -ForegroundColor Yellow
  exit 0
}

New-Item -ItemType Directory -Path .\archive\backups -Force | Out-Null
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$leaf = Split-Path -Leaf $TargetFile
$backupPath = Join-Path $repoRoot "archive\backups\$leaf.$ts.bak"
Copy-Item -Path $TargetFile -Destination $backupPath -Force

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($TargetFile, $updated, $utf8NoBom)

$pyExe = if (Test-Path ".\.venv\Scripts\python.exe") { ".\.venv\Scripts\python.exe" }
         elseif (Test-Path ".\venv\Scripts\python.exe") { ".\venv\Scripts\python.exe" }
         else { "python" }

& $pyExe -m py_compile $TargetFile
if ($LASTEXITCODE -ne 0) {
  Copy-Item -Path $backupPath -Destination $TargetFile -Force
  throw "py_compile failed; restored original file from $backupPath"
}

Write-Host "Backup saved : $backupPath" -ForegroundColor Green
Write-Host "Patched file : $TargetFile (py_compile OK)" -ForegroundColor Green
Write-Host "Next step    : pm2 restart aroha-fastapi" -ForegroundColor Cyan