param(
  [switch]$Headed
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

New-Item -ItemType Directory -Path .\logs -Force | Out-Null
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$logFile = Join-Path $repoRoot "logs\audit-all-three-$ts.log"
Start-Transcript -Path $logFile -Force | Out-Null

$results = [ordered]@{
  Port8080            = "FAIL"
  Port8000            = "FAIL"
  Gate3WebGL2         = "FAIL"
  LivingStateExports  = "FAIL"
  FastApiCorsPreflight = "FAIL"
}

Write-Host "`n=== [0] PM2 & LOCAL LISTENERS ===" -ForegroundColor Cyan
pm2 list
foreach ($port in @(8080, 3013, 8000)) {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if ($conn) {
    $pids = ($conn | Select-Object -ExpandProperty OwningProcess -Unique) -join ", "
    Write-Host "PORT $port : LISTENING (PID: $pids)" -ForegroundColor Green
    if ($port -eq 8080) { $results.Port8080 = "PASS" }
    if ($port -eq 8000) { $results.Port8000 = "PASS" }
  } else {
    Write-Host "PORT $port : NOT LISTENING" -ForegroundColor Yellow
  }
}

Write-Host "`n=== [1] GATE 3 WEBGL2 SPEC (PORT 8080) ===" -ForegroundColor Cyan
$specPath = ".\tests\chladni_live_webgl2.spec.mjs"
if (Test-Path $specPath) {
  $pwArgs = @("playwright", "test", "tests/chladni_live_webgl2.spec.mjs", "--reporter=list")
  if ($Headed) { $pwArgs += "--headed" }
  & npx @pwArgs
  if ($LASTEXITCODE -eq 0) {
    $results.Gate3WebGL2 = "PASS"
  }
  Write-Host "Playwright exit code: $LASTEXITCODE"
} else {
  Write-Host "MISSING: $specPath" -ForegroundColor Red
  Get-ChildItem -Path .\tests -Recurse -Filter "*chladni*" -ErrorAction SilentlyContinue | Select-Object FullName
}

Write-Host "`n=== [2] LIVINGSTATERUNTIME.JS ESM EXPORTS & MIME ===" -ForegroundColor Cyan
$lsrFiles = Get-ChildItem -Path . -Recurse -Filter "LivingStateRuntime.js" -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "\\node_modules\\|\\\.git\\|\\archive\\" }

if ($lsrFiles) {
  $allExportsValid = $true
  foreach ($f in $lsrFiles) {
    Write-Host "-- FILE: $($f.FullName)" -ForegroundColor Yellow
    $raw = [System.IO.File]::ReadAllText($f.FullName)
    Select-String -Path $f.FullName -Pattern "export\s+|module\.exports|exports\."
    $hasEsmExport = $raw -match "(?m)^\s*export\s+"
    $hasCjs = $raw -match "\bmodule\.exports\b|\bexports\."
    if (-not $hasEsmExport -or $hasCjs) {
      $allExportsValid = $false
      Write-Host "   ISSUE: hasEsmExport=$hasEsmExport hasCjs=$hasCjs" -ForegroundColor Red
    }
  }
  if ($allExportsValid) { $results.LivingStateExports = "PASS" }
} else {
  Write-Host "NO LivingStateRuntime.js FOUND" -ForegroundColor Red
}

Write-Host "-- IMPORT REFERENCES:" -ForegroundColor Yellow
Get-ChildItem -Path .\public, .\src, .\tests -Recurse -Include *.js, *.mjs, *.html -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "\\node_modules\\" } |
  Select-String -Pattern "LivingStateRuntime"

foreach ($u in @("http://127.0.0.1:8080/js/LivingStateRuntime.js", "http://127.0.0.1:3013/js/LivingStateRuntime.js")) {
  Write-Host "-- HEAD $u" -ForegroundColor Yellow
  & curl.exe -sS -I --max-time 3 $u 2>&1 | Select-String -Pattern "^HTTP/|content-type:"
}

Write-Host "`n=== [3] FASTAPI CORS & /api/midi-note PREFLIGHT ===" -ForegroundColor Cyan
Get-ChildItem -Path . -Recurse -Filter "*.py" -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "\\\.venv\\|\\venv\\|\\node_modules\\|\\__pycache__\\" } |
  Select-String -Pattern "CORSMiddleware|allow_origins|allow_credentials|midi-note"

$origins = @(
  "http://127.0.0.1:8080",
  "http://localhost:8080",
  "http://127.0.0.1:3013",
  "http://localhost:3013"
)
$corsPassCount = 0
foreach ($orig in $origins) {
  Write-Host "-- OPTIONS /api/midi-note (Origin: $orig)" -ForegroundColor Yellow
  $resp = & curl.exe -sS -D - -o NUL --max-time 3 -X OPTIONS "http://127.0.0.1:8000/api/midi-note" `
    -H "Origin: $orig" `
    -H "Access-Control-Request-Method: POST" `
    -H "Access-Control-Request-Headers: content-type" 2>&1
  $resp | Select-String -Pattern "^HTTP/|access-control-|allow:"
  $is200 = ($resp -join "`n") -match "(?m)^HTTP/\S+\s+200\b"
  $hasOrigin = ($resp -join "`n") -match ("(?im)^access-control-allow-origin:\s*(" + [regex]::Escape($orig) + "|\*)\s*$")
  if ($is200 -and $hasOrigin) { $corsPassCount++ }
}
if ($corsPassCount -eq $origins.Count) {
  $results.FastApiCorsPreflight = "PASS"
}

Write-Host "`n=== SUMMARY ===" -ForegroundColor Cyan
$failed = 0
foreach ($k in $results.Keys) {
  $status = $results[$k]
  $color = if ($status -eq "PASS") { "Green" } else { "Red" }
  if ($status -ne "PASS") { $failed++ }
  Write-Host ("{0,-24} : {1}" -f $k, $status) -ForegroundColor $color
}

Stop-Transcript | Out-Null
Write-Host "`nLog saved: $logFile" -ForegroundColor Green
exit $failed