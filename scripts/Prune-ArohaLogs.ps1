[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [int]$DaysToKeep = 7,
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = "C:\dev\aroha\aroha-matrix"
$logsDir = Join-Path $repoRoot "logs"

if (-not (Test-Path -Path $logsDir -PathType Container)) {
    Write-Host "Logs directory does not exist yet: $logsDir" -ForegroundColor Yellow
    return
}

$cutoff = (Get-Date).AddDays(-$DaysToKeep)
$staleFiles = @(Get-ChildItem -Path $logsDir -Recurse -File | Where-Object {
    $_.LastWriteTime -lt $cutoff -and $_.Name -notlike "prune_aroha_logs_*.log"
})

Write-Host "Logs dir : $logsDir" -ForegroundColor Cyan
Write-Host "Cutoff   : $cutoff (older than $DaysToKeep days)" -ForegroundColor Cyan
Write-Host "Matched  : $($staleFiles.Count) file(s)" -ForegroundColor Cyan

if ($staleFiles.Count -eq 0) {
    Write-Host "No stale log files to prune." -ForegroundColor Green
    return
}

$totalBytes = ($staleFiles | Measure-Object -Property Length -Sum).Sum
$staleFiles | Select-Object @{
    Name = "AgeDays"
    Expression = { [math]::Round(((Get-Date) - $_.LastWriteTime).TotalDays, 1) }
}, @{
    Name = "SizeKB"
    Expression = { [math]::Round($_.Length / 1KB, 2) }
}, LastWriteTime, @{
    Name = "RelativePath"
    Expression = { $_.FullName.Substring($logsDir.Length).TrimStart("\") }
} | Format-Table -AutoSize

Write-Host ("Total stale size: {0:N2} KB" -f ($totalBytes / 1KB)) -ForegroundColor Yellow

$removedCount = 0
foreach ($file in $staleFiles) {
    $rel = $file.FullName.Substring($logsDir.Length).TrimStart("\")
    if ($Force -or $PSCmdlet.ShouldProcess($rel, "Remove log file older than $DaysToKeep days")) {
        Remove-Item -Path $file.FullName -Force
        $removedCount += 1
        Write-Host "Removed: $rel" -ForegroundColor Red
    }
}

$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$auditLog = Join-Path $logsDir "prune_aroha_logs_$stamp.log"
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$summaryLines = @(
    "Timestamp: $(Get-Date -Format 'o')"
    "LogsDir: $logsDir"
    "Cutoff: $($cutoff.ToString('o'))"
    "DaysToKeep: $DaysToKeep"
    "MatchedCount: $($staleFiles.Count)"
    "RemovedCount: $removedCount"
    "Mode: $(if ($Force) { 'FORCE_DELETE' } else { 'PREVIEW_ONLY' })"
)
[System.IO.File]::WriteAllText($auditLog, ($summaryLines -join "`r`n") + "`r`n", $utf8NoBom)
Write-Host "Wrote audit log: $auditLog" -ForegroundColor DarkGray