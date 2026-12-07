param(
    [Parameter(Mandatory = $false)]
    [string]$SourceDir = 'C:\Users\terry\aroha-matrix',

    [Parameter(Mandatory = $false)]
    [string]$ReportsRoot = 'C:\Users\terry\aroha-matrix\reports'
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path $SourceDir)) {
    throw "Source directory not found: $SourceDir"
}

$latestCompare = Get-ChildItem -Path $SourceDir -Filter 'ideomotor_compare_*.csv' -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

$latestDwell = Get-ChildItem -Path $SourceDir -Filter 'ideomotor_dwell_summary_*.csv' -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $latestCompare -and -not $latestDwell) {
    Write-Warning "No ideomotor_compare_*.csv or ideomotor_dwell_summary_*.csv files found in $SourceDir."
    return
}

$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$bundleDir = Join-Path $ReportsRoot "ideomotor_report_$stamp"
New-Item -ItemType Directory -Path $bundleDir -Force | Out-Null

$copiedCompare = $null
$copiedDwell = $null

if ($latestCompare) {
    $destCompare = Join-Path $bundleDir $latestCompare.Name
    Copy-Item -Path $latestCompare.FullName -Destination $destCompare -Force
    $copiedCompare = $destCompare
    Write-Host "[OK] Copied compare CSV : $destCompare" -ForegroundColor Cyan
} else {
    Write-Warning "No ideomotor_compare_*.csv found; bundling dwell CSV only."
}

if ($latestDwell) {
    $destDwell = Join-Path $bundleDir $latestDwell.Name
    Copy-Item -Path $latestDwell.FullName -Destination $destDwell -Force
    $copiedDwell = $destDwell
    Write-Host "[OK] Copied dwell CSV   : $destDwell" -ForegroundColor Cyan
} else {
    Write-Warning "No ideomotor_dwell_summary_*.csv found; bundling compare CSV only."
}

$manifest = [PSCustomObject]@{
    bundledAtUtc = (Get-Date).ToUniversalTime().ToString('o')
    bundleFolder = $bundleDir
    compareCsv   = if ($copiedCompare) { Split-Path -Leaf $copiedCompare } else { $null }
    dwellCsv     = if ($copiedDwell) { Split-Path -Leaf $copiedDwell } else { $null }
}

$manifestPath = Join-Path $bundleDir 'manifest.json'
$manifestJson = ($manifest | ConvertTo-Json -Depth 4) + "`r`n"
[System.IO.File]::WriteAllText($manifestPath, $manifestJson, $utf8NoBom)

Write-Host "[OK] Report bundle ready: $bundleDir" -ForegroundColor Green