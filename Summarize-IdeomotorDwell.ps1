param(
    [Parameter(Mandatory = $false)]
    [string]$HitsJsonPath,

    [Parameter(Mandatory = $false)]
    [string]$TelemetryJsonPath,

    [Parameter(Mandatory = $false)]
    [double]$AnchorRadiusPx = 90.0,

    [Parameter(Mandatory = $false)]
    [string]$CsvOutDir = 'C:\Users\terry\aroha-matrix'
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$searchDirs = @(
    "$env:USERPROFILE\Downloads",
    (Get-Location).Path,
    'C:\Users\terry\aroha-matrix'
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique

if (-not $HitsJsonPath) {
    $HitsJsonPath = Get-ChildItem -Path $searchDirs -Filter 'ideomotor_hits_*.json' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}

if (-not $TelemetryJsonPath) {
    $TelemetryJsonPath = Get-ChildItem -Path $searchDirs -Filter 'ideomotor_telemetry_*.json' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}

$hitEvents = @()
$anchorHitCounts = @{}

if ($HitsJsonPath -and (Test-Path $HitsJsonPath)) {
    Write-Host "[OK] Parsing hits file: $HitsJsonPath" -ForegroundColor Cyan
    $hitsDoc = Get-Content -Path $HitsJsonPath -Raw | ConvertFrom-Json
    $hitEvents = @($hitsDoc.hits)

    foreach ($h in $hitEvents) {
        $aid = if ($h.anchorId) { [string]$h.anchorId } else { 'UNKNOWN' }
        if (-not $anchorHitCounts.ContainsKey($aid)) {
            $anchorHitCounts[$aid] = 0
        }
        $anchorHitCounts[$aid]++
    }
} elseif ($HitsJsonPath) {
    Write-Warning "Hits file not found: $HitsJsonPath"
}

$telemetryDwellByAnchor = @{}
$frames = @()

if ($TelemetryJsonPath -and (Test-Path $TelemetryJsonPath)) {
    Write-Host "[OK] Parsing telemetry file: $TelemetryJsonPath" -ForegroundColor Cyan
    $telDoc = Get-Content -Path $TelemetryJsonPath -Raw | ConvertFrom-Json
    $frames = @($telDoc.frames)
} elseif ($TelemetryJsonPath) {
    Write-Warning "Telemetry file not found: $TelemetryJsonPath"
}

if ($frames.Count -ge 2) {
    $maxX = ($frames | Measure-Object -Property outX -Maximum).Maximum
    $maxY = ($frames | Measure-Object -Property outY -Maximum).Maximum
    $w = [Math]::Max(640.0, [double]($maxX * 1.15))
    $h = [Math]::Max(480.0, [double]($maxY * 1.15))
    $cx = $w * 0.5
    $cy = $h * 0.5
    $r = [Math]::Min($w, $h) * 0.26

    $anchors = @(
        @{ Id = 'CENTER'; X = $cx; Y = $cy; R = ($r * 0.85) },
        @{ Id = 'N';      X = $cx; Y = ($cy - $r); R = $AnchorRadiusPx },
        @{ Id = 'E';      X = ($cx + $r); Y = $cy; R = $AnchorRadiusPx },
        @{ Id = 'S';      X = $cx; Y = ($cy + $r); R = $AnchorRadiusPx },
        @{ Id = 'W';      X = ($cx - $r); Y = $cy; R = $AnchorRadiusPx }
    )
    for ($i = 0; $i -lt 6; $i++) {
        $ang = ($i * [Math]::PI * 2.0) / 6.0
        $anchors += @{
            Id = "NODE_$($i + 1)"
            X  = $cx + ([Math]::Cos($ang) * $r)
            Y  = $cy + ([Math]::Sin($ang) * $r)
            R  = $AnchorRadiusPx
        }
    }

    $currentAnchor = $null
    $segmentStartT = $null
    $lastT = $null

    foreach ($f in $frames) {
        $t = [double]$f.t
        $x = [double]$f.outX
        $y = [double]$f.outY

        $matched = $null
        foreach ($a in $anchors) {
            $d = [Math]::Sqrt((($a.X - $x) * ($a.X - $x)) + (($a.Y - $y) * ($a.Y - $y)))
            if ($d -le $a.R) {
                $matched = $a.Id
                break
            }
        }

        if ($matched -ne $currentAnchor) {
            if ($null -ne $currentAnchor -and $null -ne $segmentStartT) {
                $durMs = [Math]::Max(0.0, ($lastT - $segmentStartT))
                if ($durMs -ge 50.0) {
                    if (-not $telemetryDwellByAnchor.ContainsKey($currentAnchor)) {
                        $telemetryDwellByAnchor[$currentAnchor] = New-Object System.Collections.Generic.List[double]
                    }
                    $telemetryDwellByAnchor[$currentAnchor].Add($durMs)
                }
            }
            $currentAnchor = $matched
            $segmentStartT = if ($null -ne $matched) { $t } else { $null }
        }
        $lastT = $t
    }

    if ($null -ne $currentAnchor -and $null -ne $segmentStartT -and $null -ne $lastT) {
        $durMs = [Math]::Max(0.0, ($lastT - $segmentStartT))
        if ($durMs -ge 50.0) {
            if (-not $telemetryDwellByAnchor.ContainsKey($currentAnchor)) {
                $telemetryDwellByAnchor[$currentAnchor] = New-Object System.Collections.Generic.List[double]
            }
            $telemetryDwellByAnchor[$currentAnchor].Add($durMs)
        }
    }
}

$hitIntervalsByAnchor = @{}
$groupedHits = $hitEvents | Group-Object -Property anchorId
foreach ($grp in $groupedHits) {
    $aid = if ($grp.Name) { [string]$grp.Name } else { 'UNKNOWN' }
    $ordered = @($grp.Group | Sort-Object { [double]$_.t })
    $intervals = New-Object System.Collections.Generic.List[double]
    for ($i = 1; $i -lt $ordered.Count; $i++) {
        $dt = [double]$ordered[$i].t - [double]$ordered[$i - 1].t
        if ($dt -gt 0) { $intervals.Add($dt) }
    }
    $hitIntervalsByAnchor[$aid] = $intervals
}

$allAnchors = @($anchorHitCounts.Keys + $telemetryDwellByAnchor.Keys) | Sort-Object -Unique
$hitsLeaf = if ($HitsJsonPath) { Split-Path -Leaf $HitsJsonPath } else { 'none' }
$telLeaf  = if ($TelemetryJsonPath) { Split-Path -Leaf $TelemetryJsonPath } else { 'none' }

$rows = foreach ($aid in $allAnchors) {
    $hitsCount = if ($anchorHitCounts.ContainsKey($aid)) { [int]$anchorHitCounts[$aid] } else { 0 }

    $avgDwellMs = $null
    $dwellSamples = 0
    if ($telemetryDwellByAnchor.ContainsKey($aid) -and $telemetryDwellByAnchor[$aid].Count -gt 0) {
        $vals = @($telemetryDwellByAnchor[$aid])
        $dwellSamples = $vals.Count
        $avgDwellMs = [Math]::Round((($vals | Measure-Object -Average).Average), 1)
    }

    $avgHitGapMs = $null
    if ($hitIntervalsByAnchor.ContainsKey($aid) -and $hitIntervalsByAnchor[$aid].Count -gt 0) {
        $avgHitGapMs = [Math]::Round((($hitIntervalsByAnchor[$aid] | Measure-Object -Average).Average), 1)
    }

    [PSCustomObject]@{
        Anchor        = $aid
        HitCount      = $hitsCount
        DwellBouts    = $dwellSamples
        AvgDwellMs    = if ($null -ne $avgDwellMs) { $avgDwellMs } else { 'N/A' }
        AvgInterHitMs = if ($null -ne $avgHitGapMs) { $avgHitGapMs } else { 'N/A' }
        HitsFile      = $hitsLeaf
        TelemetryFile = $telLeaf
    }
}

if (-not (Test-Path $CsvOutDir)) {
    New-Item -ItemType Directory -Path $CsvOutDir -Force | Out-Null
}
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$csvPath = Join-Path $CsvOutDir "ideomotor_dwell_summary_$stamp.csv"

if ($rows.Count -gt 0) {
    $csvLines = @($rows | ConvertTo-Csv -NoTypeInformation) -join "`r`n"
    [System.IO.File]::WriteAllText($csvPath, ($csvLines + "`r`n"), $utf8NoBom)
    Write-Host "`nCSV Saved : $csvPath" -ForegroundColor Yellow
    Write-Host "--- PER-ANCHOR HIT & DWELL SUMMARY ---" -ForegroundColor Green
    $rows | Select-Object Anchor, HitCount, DwellBouts, AvgDwellMs, AvgInterHitMs | Format-Table -AutoSize
} else {
    Write-Host "`nNo anchor hits or dwell bouts recorded yet (CSV not written)." -ForegroundColor Yellow
}