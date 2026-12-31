param(
  [switch]$Fix,
  [string]$TargetPyFile = ""
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

Write-Host "=== [1] PM2 FASTAPI STATUS & RECENT STDERR ===" -ForegroundColor Cyan
pm2 describe aroha-fastapi 2>&1 | Select-String -Pattern "status|script path|script args|exec cwd|restarts|error log"
if (Test-Path ".\logs\pm2-aroha-fastapi-err.log") {
  Write-Host "`n-- Tail logs\pm2-aroha-fastapi-err.log (last 30 lines):" -ForegroundColor Yellow
  Get-Content .\logs\pm2-aroha-fastapi-err.log -Tail 30
} else {
  pm2 logs aroha-fastapi --err --lines 30 --nostream
}

Write-Host "`n=== [2] PYTHON INTERPRETER & DEPENDENCY PROBE ===" -ForegroundColor Cyan
$candidates = @(
  (Join-Path $repoRoot ".venv\Scripts\python.exe"),
  (Join-Path $repoRoot "venv\Scripts\python.exe"),
  (Join-Path $repoRoot "env\Scripts\python.exe")
)
$cmdPy = Get-Command python -ErrorAction SilentlyContinue
if ($cmdPy) { $candidates += $cmdPy.Source }
$cmdPyLauncher = Get-Command py -ErrorAction SilentlyContinue
if ($cmdPyLauncher) {
  $pyResolved = & py -3 -c "import sys; print(sys.executable)" 2>$null
  if ($pyResolved) { $candidates += $pyResolved.Trim() }
}
$candidates = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique

$validPy = $null
foreach ($py in $candidates) {
  $probe = & $py -c "import sys, fastapi, uvicorn; print('OK|' + sys.version.split()[0] + '|fastapi=' + fastapi.__version__ + '|uvicorn=' + uvicorn.__version__)" 2>&1
  if ($LASTEXITCODE -eq 0) {
    Write-Host "[PASS] $py -> $probe" -ForegroundColor Green
    if (-not $validPy) { $validPy = $py }
  } else {
    Write-Host "[FAIL] $py -> $($probe | Select-Object -First 1)" -ForegroundColor Red
  }
}

if (-not $validPy) {
  Write-Host "`nNO PYTHON INTERPRETER HAS BOTH fastapi AND uvicorn INSTALLED." -ForegroundColor Red
  Write-Host "Install into .venv with:" -ForegroundColor Yellow
  Write-Host "  python -m venv .venv; .\.venv\Scripts\pip.exe install fastapi uvicorn"
  exit 1
}

Write-Host "`n=== [3] FASTAPI ENTRYPOINT & MODULE IMPORT CHECK ===" -ForegroundColor Cyan
if (-not $TargetPyFile) {
  $pyFiles = Get-ChildItem -Path $repoRoot -Recurse -Filter "*.py" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch "\\\.venv\\|\\venv\\|\\env\\|\\node_modules\\|\\__pycache__\\|\\archive\\|\\_backups\\" }

  $match = $pyFiles | Select-String -Pattern "midi-note" | Select-Object -First 1
  if (-not $match) { $match = $pyFiles | Select-String -Pattern "FastAPI\s*\(" | Select-Object -First 1 }
  if (-not $match) {
    Write-Host "Could not locate any .py file defining FastAPI() or midi-note." -ForegroundColor Red
    exit 2
  }
  $TargetPyFile = $match.Path
}

$rawPy = [System.IO.File]::ReadAllText($TargetPyFile)
$varMatch = [regex]::Match($rawPy, "(?m)^([A-Za-z_]\w*)\s*=\s*FastAPI\s*\(")
$appVar = if ($varMatch.Success) { $varMatch.Groups[1].Value } else { "app" }

$pyDir = Split-Path -Parent $TargetPyFile
$pyLeafBase = [System.IO.Path]::GetFileNameWithoutExtension($TargetPyFile)
$relPath = $TargetPyFile.Substring($repoRoot.Length).TrimStart("\")
$dottedMod = ($relPath -replace "\.py$", "") -replace "\\", "."

# Test root-based dotted import first; fall back to file-directory cwd if subdir has no __init__.py or uses local imports
$resolvedCwd = $repoRoot
$resolvedTarget = "${dottedMod}:${appVar}"

$importTest1 = & $validPy -c "import importlib, sys; sys.path.insert(0, r'$repoRoot'); m=importlib.import_module('$dottedMod'); assert hasattr(m, '$appVar'); print('IMPORT_OK_ROOT')" 2>&1
if ($LASTEXITCODE -eq 0) {
  Write-Host "[PASS] Root import OK: cwd=$repoRoot target=$resolvedTarget" -ForegroundColor Green
} else {
  Write-Host "[WARN] Root import failed: $($importTest1 | Select-Object -Last 1)" -ForegroundColor Yellow
  $importTest2 = & $validPy -c "import importlib, sys; sys.path.insert(0, r'$pyDir'); m=importlib.import_module('$pyLeafBase'); assert hasattr(m, '$appVar'); print('IMPORT_OK_SUBDIR')" 2>&1
  if ($LASTEXITCODE -eq 0) {
    $resolvedCwd = $pyDir
    $resolvedTarget = "${pyLeafBase}:${appVar}"
    Write-Host "[PASS] Subdir import OK: cwd=$resolvedCwd target=$resolvedTarget" -ForegroundColor Green
  } else {
    Write-Host "[FAIL] Both root and subdir imports failed:" -ForegroundColor Red
    $importTest2 | ForEach-Object { Write-Host $_ }
    exit 3
  }
}

Write-Host "`nRecommended PM2 FastAPI settings:" -ForegroundColor Cyan
Write-Host "  cwd    : $resolvedCwd"
Write-Host "  script : $validPy"
Write-Host "  args   : -m uvicorn $resolvedTarget --host 127.0.0.1 --port 8000"

if (-not $Fix) {
  Write-Host "`nRe-run with -Fix to update ecosystem.config.cjs, restart aroha-fastapi, and verify port 8000." -ForegroundColor Yellow
  exit 0
}

$ecoPath = Join-Path $repoRoot "ecosystem.config.cjs"
if (-not (Test-Path $ecoPath)) {
  Write-Host "ecosystem.config.cjs not found. Generate it first." -ForegroundColor Red
  exit 4
}

$ts = Get-Date -Format "yyyyMMdd-HHmmss"
Copy-Item -Path $ecoPath -Destination (Join-Path $repoRoot "archive\backups\ecosystem.config.cjs.$ts.bak") -Force

$ecoRaw = [System.IO.File]::ReadAllText($ecoPath)
$cwdJs = $resolvedCwd.Replace("\", "\\")
$pyJs = $validPy.Replace("\", "\\")
$newArgs = "-m uvicorn $resolvedTarget --host 127.0.0.1 --port 8000"

$blockPattern = '(?s)(\{\s*name:\s*"aroha-fastapi".*?\})'
$blockMatch = [regex]::Match($ecoRaw, $blockPattern)
if (-not $blockMatch.Success) {
  Write-Host "Could not find aroha-fastapi block in ecosystem.config.cjs" -ForegroundColor Red
  exit 5
}

$block = $blockMatch.Groups[1].Value
$block = [regex]::Replace($block, 'cwd:\s*"[^"]*"', "cwd: `"$cwdJs`"")
$block = [regex]::Replace($block, 'script:\s*"[^"]*"', "script: `"$pyJs`"")
$block = [regex]::Replace($block, 'args:\s*"[^"]*"', "args: `"$newArgs`"")

$ecoUpdated = $ecoRaw.Substring(0, $blockMatch.Index) + $block + $ecoRaw.Substring($blockMatch.Index + $blockMatch.Length)
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ecoPath, $ecoUpdated, $utf8NoBom)

pm2 delete aroha-fastapi 2>$null
pm2 start $ecoPath --only aroha-fastapi
Start-Sleep -Seconds 2
pm2 save

$conn8000 = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
if ($conn8000) {
  Write-Host "[PASS] Port 8000 listening (PID: $(($conn8000 | Select-Object -ExpandProperty OwningProcess -Unique) -join ', '))" -ForegroundColor Green
} else {
  Write-Host "[FAIL] Port 8000 still not listening. Recent error log:" -ForegroundColor Red
  pm2 logs aroha-fastapi --err --lines 25 --nostream
  exit 6
}