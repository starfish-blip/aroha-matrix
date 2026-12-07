param(
    [Parameter(Mandatory = $false)]
    [int]$Port = 8090,

    [Parameter(Mandatory = $false)]
    [string]$LabPage = 'ideomotor_lab.html'
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$repoRoot = 'C:\Users\terry\aroha-matrix'
$specRel = 'tests/T6-01_ideomotor_dwell_dock.spec.mjs'
$logsDir = Join-Path $repoRoot 'logs'

if (-not (Test-Path $logsDir)) {
    New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
}

# Pick ideomotor_divination_lab.html automatically if ideomotor_lab.html is absent
$candidateLab = Join-Path $repoRoot $LabPage
if (-not (Test-Path $candidateLab)) {
    $fallbackDiv = Join-Path $repoRoot 'ideomotor_divination_lab.html'
    if (Test-Path $fallbackDiv) {
        $LabPage = 'ideomotor_divination_lab.html'
    }
}

$startedTempServer = $false
$serverProc = $null
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue

if (-not $listener) {
    Write-Host "[INFO] Starting temporary HTTP server on 127.0.0.1:$Port for Playwright run..." -ForegroundColor Yellow
    $serverProc = Start-Process -FilePath 'python' `
        -ArgumentList "-m http.server $Port --bind 127.0.0.1 --directory `"$repoRoot`"" `
        -WorkingDirectory $repoRoot `
        -WindowStyle Hidden `
        -PassThru
    $startedTempServer = $true
    Start-Sleep -Seconds 1
}

$env:AROHA_IDEOMOTOR_URL = "http://127.0.0.1:$Port/$LabPage"
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$logFile = Join-Path $logsDir "playwright_ideomotor_dwell_$stamp.log"

try {
    Push-Location $repoRoot
    Write-Host "[RUN] npx playwright test $specRel --reporter=list" -ForegroundColor Cyan
    $output = & npx playwright test $specRel --reporter=list 2>&1
    $exitCode = $LASTEXITCODE
    $textOut = ($output | ForEach-Object { "$_" }) -join "`r`n"
    [System.IO.File]::WriteAllText($logFile, ($textOut + "`r`n"), $utf8NoBom)
    Write-Host $textOut
    Write-Host "[OK] Log saved: $logFile" -ForegroundColor Yellow
    exit $exitCode
} finally {
    Pop-Location
    if ($startedTempServer -and $serverProc -and -not $serverProc.HasExited) {
        Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue
        Write-Host "[OK] Stopped temporary HTTP server (PID $($serverProc.Id))" -ForegroundColor DarkGray
    }
}