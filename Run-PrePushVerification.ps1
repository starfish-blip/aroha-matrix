$ErrorActionPreference = 'Continue'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$repoRoot = 'C:\Users\terry\aroha-matrix'
$prePushScript = Join-Path $repoRoot 'scripts\Invoke-ArohaPrePush.ps1'
$logsDir = Join-Path $repoRoot 'logs'
$reportsDir = Join-Path $repoRoot 'reports'

if (-not (Test-Path $prePushScript)) {
    throw "Pre-push script not found: $prePushScript"
}

if (-not (Test-Path $logsDir)) {
    New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
}

$runStart = Get-Date
$stamp = $runStart.ToString('yyyyMMdd_HHmmss')
$captureLog = Join-Path $logsDir "prepush_runner_$stamp.log"

$lines = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $prePushScript -SkipPush 2>&1
$exitCode = $LASTEXITCODE
$outputText = ($lines | ForEach-Object { "$_" }) -join "`r`n"

[System.IO.File]::WriteAllText($captureLog, ($outputText + "`r`n"), $utf8NoBom)

$flagged = @($lines | Where-Object {
    "$_" -match '(?i)(error:|exception:|failed|fail\b|\[AROHA:(PIXEL|MODE)-DIFF\])'
})

$latestPrePushLog = Get-ChildItem -Path $logsDir -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike 'prepush_runner_*.log' } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

$newestReportDir = $null
if (Test-Path $reportsDir) {
    $newestReportDir = Get-ChildItem -Path $reportsDir -Directory -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
}

Write-Host "`n==================== VERIFICATION REPORT (-SkipPush) ====================" -ForegroundColor Cyan
Write-Host "Command           : powershell.exe -NoProfile -ExecutionPolicy Bypass -File $prePushScript -SkipPush"
Write-Host "Exit Code         : $exitCode" -ForegroundColor $(if ($exitCode -eq 0) { 'Green' } else { 'Red' })
Write-Host "Runner Log        : $captureLog" -ForegroundColor Yellow
if ($latestPrePushLog) {
    Write-Host "Latest Script Log : $($latestPrePushLog.FullName) ($($latestPrePushLog.LastWriteTime))" -ForegroundColor Yellow
}
Write-Host "Newest Report Dir : $(if ($newestReportDir) { $newestReportDir.FullName } else { '(none)' })" -ForegroundColor Yellow
Write-Host "Flagged Lines     : $($flagged.Count)" -ForegroundColor $(if ($flagged.Count -eq 0) { 'Green' } else { 'Red' })

Write-Host "`n--- FULL OUTPUT ---" -ForegroundColor Cyan
Write-Host $outputText

if ($flagged.Count -gt 0) {
    Write-Host "`n--- FLAGGED / FAILURE LINES ---" -ForegroundColor Red
    foreach ($f in $flagged) {
        Write-Host "$f"
    }
}
