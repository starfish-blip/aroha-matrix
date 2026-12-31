param(
  [switch]$NoOpen
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

Write-Host "=== [1] 48-BYTE STD140 UBO & SHADER STATIC CHECK ===" -ForegroundColor Cyan
Get-ChildItem -Path .\public, .\src -Recurse -Include *.js, *.mjs, *.html, *.glsl -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "\\node_modules\\|\\archive\\" } |
  Select-String -Pattern "std140|UNIFORM_BUFFER|bindBufferBase|uniformBlockBinding|Float32Array\s*\(\s*12\s*\)|48" |
  Select-Object -First 40

Write-Host "`n=== [2] LATEST PLAYWRIGHT TRACE.ZIP ===" -ForegroundColor Cyan
$traces = Get-ChildItem -Path .\test-results -Recurse -Filter "trace.zip" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending

if (-not $traces) {
  Write-Host "No trace.zip found under .\test-results. Run: npm run debug:gate3" -ForegroundColor Yellow
  exit 1
}

$latest = $traces | Select-Object -First 1
Write-Host "Latest trace : $($latest.FullName)" -ForegroundColor Green
Write-Host "Modified     : $($latest.LastWriteTime)"

Write-Host "`nIsolation rubric inside Trace Viewer:" -ForegroundColor Cyan
Write-Host "  - SwiftShader noise  : renderer shows 'Google SwiftShader', console is clean, failure is a small pixel diff -> re-test with --headed."
Write-Host "  - 48-byte std140 UBO : console shows GL_INVALID_OPERATION / bufferData size mismatch / uniform block length != 48, or blank canvas."

if (-not $NoOpen) {
  npx playwright show-trace $latest.FullName
}