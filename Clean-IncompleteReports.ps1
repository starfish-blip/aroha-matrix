param(
    [Parameter(Mandatory = $false)]
    [string]$ReportsRoot = 'C:\Users\terry\aroha-matrix\reports',

    [Parameter(Mandatory = $false)]
    [switch]$Force,

    [Parameter(Mandatory = $false)]
    [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $ReportsRoot)) {
    Write-Host "[INFO] Reports directory does not exist: $ReportsRoot" -ForegroundColor Yellow
    return
}

$incomplete = @(
    Get-ChildItem -Path $ReportsRoot -Directory | Sort-Object LastWriteTime -Descending | ForEach-Object {
        $folder = $_.FullName
        $manifestPath = Join-Path $folder 'manifest.json'
        $cmpName = $null
        $dwlName = $null
        $cmpOk = $false
        $dwlOk = $false
        $reasons = @()

        if (-not (Test-Path $manifestPath)) {
            $reasons += 'missing manifest.json'
        } else {
            try {
                $m = Get-Content -Path $manifestPath -Raw | ConvertFrom-Json
                $cmpName = if ($m.compareCsv) { [string]$m.compareCsv } else { $null }
                $dwlName = if ($m.dwellCsv) { [string]$m.dwellCsv } else { $null }

                if (-not $cmpName) {
                    $reasons += 'compareCsv missing in manifest'
                } elseif (-not (Test-Path (Join-Path $folder $cmpName))) {
                    $reasons += "compareCsv file missing ($cmpName)"
                } else {
                    $cmpOk = $true
                }

                if (-not $dwlName) {
                    $reasons += 'dwellCsv missing in manifest'
                } elseif (-not (Test-Path (Join-Path $folder $dwlName))) {
                    $reasons += "dwellCsv file missing ($dwlName)"
                } else {
                    $dwlOk = $true
                }
            } catch {
                $reasons += "manifest parse error: $($_.Exception.Message)"
            }
        }

        if (-not ($cmpOk -and $dwlOk)) {
            [PSCustomObject]@{
                Name       = $_.Name
                FullName   = $folder
                CompareOk  = $cmpOk
                DwellOk    = $dwlOk
                CompareCsv = if ($cmpName) { $cmpName } else { '(none)' }
                DwellCsv   = if ($dwlName) { $dwlName } else { '(none)' }
                Issues     = ($reasons -join '; ')
            }
        }
    }
)

if ($incomplete.Count -eq 0) {
    Write-Host "[OK] No incomplete report folders found under $ReportsRoot." -ForegroundColor Green
    return
}

Write-Host "`n--- INCOMPLETE REPORT FOLDERS ($($incomplete.Count)) ---" -ForegroundColor Yellow
$incomplete | Select-Object Name, CompareOk, DwellOk, CompareCsv, DwellCsv, Issues | Format-Table -AutoSize

if ($WhatIf) {
    foreach ($item in $incomplete) {
        Write-Host "[WHATIF] Would remove folder: $($item.FullName)" -ForegroundColor Cyan
    }
    return
}

$shouldDelete = $false
if ($Force) {
    $shouldDelete = $true
} else {
    $answer = Read-Host "Remove these $($incomplete.Count) incomplete report folder(s)? [y/N]"
    if ($answer -match '^(y|yes)$') {
        $shouldDelete = $true
    }
}

if (-not $shouldDelete) {
    Write-Host "[CANCELLED] No report folders were removed." -ForegroundColor DarkGray
    return
}

foreach ($item in $incomplete) {
    Remove-Item -Path $item.FullName -Recurse -Force
    Write-Host "[REMOVED] $($item.FullName)" -ForegroundColor Green
}