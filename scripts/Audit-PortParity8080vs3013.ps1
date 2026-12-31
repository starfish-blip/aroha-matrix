$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

Write-Host "=== [1] SERVER.CJS STATIC / ROUTE / PROXY RULES ===" -ForegroundColor Cyan
if (Test-Path ".\server.cjs") {
  Select-String -Path .\server.cjs -Pattern "express\.static|/js/|midi-note|proxy|8000|3013|8080|fallback|sendFile"
} else {
  Write-Host "server.cjs not found in repo root" -ForegroundColor Yellow
}

Write-Host "`n=== [2] FASTAPI ROUTE & CORS DEFINITIONS ===" -ForegroundColor Cyan
Get-ChildItem -Path . -Recurse -Filter "*.py" -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "\\\.venv\\|\\venv\\|\\node_modules\\|\\__pycache__\\|\\archive\\" } |
  Select-String -Pattern "midi-note|CORSMiddleware|allow_origins|uvicorn"

Write-Host "`n=== [3] STATIC PATH & MIME PARITY (8080 vs 3013) ===" -ForegroundColor Cyan
$paths = @(
  "/",
  "/checkin.html",
  "/chladni_emergent_stage.html",
  "/phonetic_emergent_wheels.html",
  "/js/LivingStateRuntime.js",
  "/js/aroha-emergent-engine.js",
  "/sw.js"
)

function Get-HeadSummary {
  param([string]$Url)
  $raw = & curl.exe -sS -I --max-time 3 $Url 2>&1
  if ($LASTEXITCODE -ne 0) { return "ERR" }
  $status = ($raw | Select-String -Pattern "^HTTP/\S+\s+\d+" | Select-Object -First 1).ToString().Trim()
  $ctypeLine = $raw | Select-String -Pattern "^content-type:" | Select-Object -First 1
  $ctype = if ($ctypeLine) { ($ctypeLine.ToString() -replace "(?i)^content-type:\s*", "").Trim() } else { "(none)" }
  return "$status | $ctype"
}

$rows = foreach ($p in $paths) {
  [PSCustomObject]@{
    Path     = $p
    Port8080 = Get-HeadSummary "http://127.0.0.1:8080$p"
    Port3013 = Get-HeadSummary "http://127.0.0.1:3013$p"
  }
}
$rows | Format-Table -AutoSize

Write-Host "`n=== [4] /api/midi-note PREFLIGHT: DIRECT FASTAPI (8000) vs NODE PROXY (3013) ===" -ForegroundColor Cyan
foreach ($target in @("http://127.0.0.1:8000/api/midi-note", "http://127.0.0.1:3013/api/midi-note")) {
  Write-Host "-- OPTIONS $target (Origin: http://127.0.0.1:8080)" -ForegroundColor Yellow
  & curl.exe -sS -D - -o NUL --max-time 3 -X OPTIONS $target `
    -H "Origin: http://127.0.0.1:8080" `
    -H "Access-Control-Request-Method: POST" `
    -H "Access-Control-Request-Headers: content-type" 2>&1 |
    Select-String -Pattern "^HTTP/|access-control-|allow:"
}