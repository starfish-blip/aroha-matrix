param(
  [string]$ProbeUrl = "http://127.0.0.1:8080/chladni_emergent_stage.html",
  [switch]$Headed
)

$ErrorActionPreference = "Continue"
$repoRoot = "C:\dev\aroha\aroha-matrix"
Set-Location $repoRoot

New-Item -ItemType Directory -Path .\logs -Force | Out-Null
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$logFile = Join-Path $repoRoot "logs\debug-gate3-webgl2-$ts.log"
Start-Transcript -Path $logFile -Force | Out-Null

Write-Host "=== [1] PORT 8080 LISTENER CHECK ===" -ForegroundColor Cyan
$conn = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue
if (-not $conn) {
  Write-Host "PORT 8080 IS NOT LISTENING. Start it first:" -ForegroundColor Red
  Write-Host "  pm2 start npx --name aroha-static-8080 -- http-server .\public -a 127.0.0.1 -p 8080 -c-1" -ForegroundColor Yellow
  Stop-Transcript | Out-Null
  exit 1
}
Write-Host "PORT 8080 LISTENING (PID: $(($conn | Select-Object -ExpandProperty OwningProcess -Unique) -join ', '))" -ForegroundColor Green

Write-Host "`n=== [2] HEADLESS WEBGL2 / UBO / CONSOLE PROBE ===" -ForegroundColor Cyan
node .\scripts\_probe_webgl2_8080.mjs $ProbeUrl

Write-Host "`n=== [3] GATE 3 SPEC WITH TRACE ON ===" -ForegroundColor Cyan
$specPath = ".\tests\chladni_live_webgl2.spec.mjs"
if (Test-Path $specPath) {
  $pwArgs = @("playwright", "test", "tests/chladni_live_webgl2.spec.mjs", "--reporter=list", "--trace=on")
  if ($Headed) { $pwArgs += "--headed" }
  & npx @pwArgs
  $pwExit = $LASTEXITCODE
  Write-Host "Playwright exit code: $pwExit" -ForegroundColor $(if ($pwExit -eq 0) { "Green" } else { "Red" })
} else {
  Write-Host "MISSING: $specPath" -ForegroundColor Red
  $pwExit = 2
}

Stop-Transcript | Out-Null
Write-Host "`nDiagnostic log saved: $logFile" -ForegroundColor Green
exit $pwExit