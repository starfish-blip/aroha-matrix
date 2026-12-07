param(
    [Parameter(Mandatory = $false)]
    [string]$BaselineJsonPath,

    [Parameter(Mandatory = $false)]
    [string]$CandidateJsonPath,

    [Parameter(Mandatory = $false)]
    [double]$AnchorRadiusPx = 90.0,

    [Parameter(Mandatory = $false)]
    [string]$CsvOutDir = 'C:\Users\terry\aroha-matrix'
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$AnchorOrder = @(
    'CENTER', 'N', 'E', 'S', 'W',
    'NODE_1', 'NODE_2', 'NODE_3', 'NODE_4', 'NODE_5', 'NODE_6'
)

function Get-AnchorSet {
    param([double]$MaxX, [double]$MaxY, [double]$RadiusPx)

    $w = [Math]::Max(640.0, ($MaxX * 1.15))
    $h = [Math]::Max(480.0, ($MaxY * 1.15))
    $cx = $w * 0.5
    $cy = $h * 0.5
    $r = [Math]::Min($w, $h) * 0.26

    $list = @(
        @{ Id = 'CENTER'; X = $cx; Y = $cy; R = ($r * 0.85) },
        @{ Id = 'N';      X = $cx; Y = ($cy - $r); R = $RadiusPx },
        @{ Id = 'E';      X = ($cx + $r); Y = $cy; R = $RadiusPx },
        @{ Id = 'S';      X = $cx; Y = ($cy + $r); R = $RadiusPx },
        @{ Id = 'W';      X = ($cx - $r); Y = $cy; R = $RadiusPx }
    )
    for ($i = 0; $i -lt 6; $i++) {
        $ang = ($i * [Math]::PI * 2.0) / 6.0
        $list += @{
            Id = "NODE_$($i + 1)"
            X  = $cx + ([Math]::Cos($ang) * $r)
            Y  = $cy + ([Math]::Sin($ang) * $r)
            R  = $RadiusPx
        }
    }
    return $list
}

function Get-TelemetryStats {
    param([string]$Path, [double]$RadiusPx)

    if (-not $Path -or -not (Test-Path $Path)) {
        throw "Telemetry JSON not found: $Path"
    }

    $doc = Get-Content -Path $Path -Raw | ConvertFrom-Json
    $frames = @($doc.frames)
    if ($frames.Count -lt 2) {
        throw "Insufficient frames (less than 2) in $Path"
    }

    $maxX = ($frames | Measure-Object -Property outX -Maximum).Maximum
    $maxY = ($frames | Measure-Object -Property outY -Maximum).Maximum
    $cx = [Math]::Max(320.0, ([double]$maxX * 0.5))
    $cy = [Math]::Max(240.0, ([double]$maxY * 0.5))
    $anchors = Get-AnchorSet -MaxX ([double]$maxX) -MaxY ([double]$maxY) -RadiusPx $RadiusPx

    $rawSum = 0.0
    $peerSum = 0.0
    $biasSum = 0.0
    $offsetSum = 0.0
    $radiusSum = 0.0

    $cosSum = 0.0
    $projSum = 0.0
    $towardCount = 0.0
    $activeStepCount = 0.0

    $perAnchorCosSum = @{}
    $perAnchorProjSum = @{}
    $perAnchorCount = @{}
    foreach ($a in $anchors) {
        $perAnchorCosSum[$a.Id] = 0.0
        $perAnchorProjSum[$a.Id] = 0.0
        $perAnchorCount[$a.Id] = 0.0
    }

    $prevOx = $null
    $prevOy = $null

    foreach ($f in $frames) {
        $rvx = [double]$f.rawVx
        $rvy = [double]$f.rawVy
        $pdx = [double]$f.peerDx
        $pdy = [double]$f.peerDy
        $bdx = [double]$f.biasDx
        $bdy = [double]$f.biasDy
        $ox  = [double]$f.outX
        $oy  = [double]$f.outY
        $rx  = [double]$f.rawX
        $ry  = [double]$f.rawY

        $rawSum    += [Math]::Sqrt(($rvx * $rvx) + ($rvy * $rvy))
        $peerSum   += [Math]::Sqrt(($pdx * $pdx) + ($pdy * $pdy))
        $biasSum   += [Math]::Sqrt(($bdx * $bdx) + ($bdy * $bdy))
        $offsetSum += [Math]::Sqrt((($ox - $rx) * ($ox - $rx)) + (($oy - $ry) * ($oy - $ry)))
        $radiusSum += [Math]::Sqrt((($ox - $cx) * ($ox - $cx)) + (($oy - $cy) * ($oy - $cy)))

        if ($null -ne $prevOx -and $null -ne $prevOy) {
            $stepVx = $ox - $prevOx
            $stepVy = $oy - $prevOy
            $stepMag = [Math]::Sqrt(($stepVx * $stepVx) + ($stepVy * $stepVy))

            if ($stepMag -gt 0.0001) {
                $vxUnit = $stepVx / $stepMag
                $vyUnit = $stepVy / $stepMag

                $nearestDist = [double]::PositiveInfinity
                $nearestCos = $null
                $nearestProj = $null

                foreach ($a in $anchors) {
                    $adx = [double]$a.X - $ox
                    $ady = [double]$a.Y - $oy
                    $adist = [Math]::Sqrt(($adx * $adx) + ($ady * $ady))

                    if ($adist -gt 0.0001) {
                        $ux = $adx / $adist
                        $uy = $ady / $adist
                        $aCos = ($vxUnit * $ux) + ($vyUnit * $uy)
                        $aProj = ($stepVx * $ux) + ($stepVy * $uy)

                        $perAnchorCosSum[$a.Id] += $aCos
                        $perAnchorProjSum[$a.Id] += $aProj
                        $perAnchorCount[$a.Id] += 1.0

                        if ($adist -lt $nearestDist) {
                            $nearestDist = $adist
                            $nearestCos = $aCos
                            $nearestProj = $aProj
                        }
                    }
                }

                if ($null -ne $nearestCos) {
                    $cosSum += $nearestCos
                    $projSum += $nearestProj
                    $activeStepCount += 1.0
                    if ($nearestCos -gt 0.25) {
                        $towardCount += 1.0
                    }
                }
            }
        }

        $prevOx = $ox
        $prevOy = $oy
    }

    $n = [double]$frames.Count
    $meanCos = if ($activeStepCount -gt 0) { [Math]::Round(($cosSum / $activeStepCount), 4) } else { 0.0 }
    $towardPct = if ($activeStepCount -gt 0) { [Math]::Round((($towardCount / $activeStepCount) * 100.0), 1) } else { 0.0 }
    $meanPullSpeed = if ($activeStepCount -gt 0) { [Math]::Round(($projSum / $activeStepCount), 4) } else { 0.0 }

    $anchorBreakdown = @{}
    foreach ($aid in $AnchorOrder) {
        $cnt = if ($perAnchorCount.ContainsKey($aid)) { [double]$perAnchorCount[$aid] } else { 0.0 }
        $anchorBreakdown[$aid] = @{
            Cos  = if ($cnt -gt 0) { [Math]::Round(($perAnchorCosSum[$aid] / $cnt), 4) } else { 0.0 }
            Pull = if ($cnt -gt 0) { [Math]::Round(($perAnchorProjSum[$aid] / $cnt), 4) } else { 0.0 }
        }
    }

    return [PSCustomObject]@{
        File            = Split-Path -Leaf $Path
        Frames          = $frames.Count
        MeanRawSpeed    = [Math]::Round($rawSum / $n, 4)
        MeanPeerDrift   = [Math]::Round($peerSum / $n, 4)
        MeanBiasPull    = [Math]::Round($biasSum / $n, 4)
        MeanTotalOffset = [Math]::Round($offsetSum / $n, 4)
        MeanCenterDist  = [Math]::Round($radiusSum / $n, 2)
        AnchorAlignCos  = $meanCos
        TowardAnchorPct = $towardPct
        AnchorPullSpeed = $meanPullSpeed
        PerAnchor       = $anchorBreakdown
    }
}

$searchDirs = @(
    "$env:USERPROFILE\Downloads",
    (Get-Location).Path,
    'C:\Users\terry\aroha-matrix'
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique

$candidates = Get-ChildItem -Path $searchDirs -Filter 'ideomotor_telemetry_*.json' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending

if (-not $CandidateJsonPath -and $candidates.Count -ge 1) {
    $CandidateJsonPath = $candidates[0].FullName
}
if (-not $BaselineJsonPath -and $candidates.Count -ge 2) {
    $BaselineJsonPath = $candidates[1].FullName
}

if (-not $BaselineJsonPath -or -not $CandidateJsonPath) {
    Write-Warning "Need two ideomotor_telemetry_*.json files. Pass -BaselineJsonPath and -CandidateJsonPath once exported from the browser."
    return
}

$baseStats = Get-TelemetryStats -Path $BaselineJsonPath -RadiusPx $AnchorRadiusPx
$candStats = Get-TelemetryStats -Path $CandidateJsonPath -RadiusPx $AnchorRadiusPx

function Format-Signed {
    param([double]$Value, [int]$Decimals = 4)
    $rounded = [Math]::Round($Value, $Decimals)
    if ($rounded -gt 0) { return "+$rounded" }
    return "$rounded"
}

$comparison = @(
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'ALL'
        Metric        = 'Frames'
        Baseline      = $baseStats.Frames
        Candidate     = $candStats.Frames
        Delta         = Format-Signed ($candStats.Frames - $baseStats.Frames) 0
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'ALL'
        Metric        = 'MeanRawSpeed (px)'
        Baseline      = $baseStats.MeanRawSpeed
        Candidate     = $candStats.MeanRawSpeed
        Delta         = Format-Signed ($candStats.MeanRawSpeed - $baseStats.MeanRawSpeed) 4
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'ALL'
        Metric        = 'MeanPeerDrift (px)'
        Baseline      = $baseStats.MeanPeerDrift
        Candidate     = $candStats.MeanPeerDrift
        Delta         = Format-Signed ($candStats.MeanPeerDrift - $baseStats.MeanPeerDrift) 4
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'ALL'
        Metric        = 'MeanBiasPull (px)'
        Baseline      = $baseStats.MeanBiasPull
        Candidate     = $candStats.MeanBiasPull
        Delta         = Format-Signed ($candStats.MeanBiasPull - $baseStats.MeanBiasPull) 4
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'ALL'
        Metric        = 'MeanTotalOffset (px)'
        Baseline      = $baseStats.MeanTotalOffset
        Candidate     = $candStats.MeanTotalOffset
        Delta         = Format-Signed ($candStats.MeanTotalOffset - $baseStats.MeanTotalOffset) 4
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'ALL'
        Metric        = 'MeanCenterDist (px)'
        Baseline      = $baseStats.MeanCenterDist
        Candidate     = $candStats.MeanCenterDist
        Delta         = Format-Signed ($candStats.MeanCenterDist - $baseStats.MeanCenterDist) 2
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'NEAREST'
        Metric        = 'AnchorAlignCos (-1..1)'
        Baseline      = $baseStats.AnchorAlignCos
        Candidate     = $candStats.AnchorAlignCos
        Delta         = Format-Signed ($candStats.AnchorAlignCos - $baseStats.AnchorAlignCos) 4
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'NEAREST'
        Metric        = 'TowardAnchorPct (%)'
        Baseline      = $baseStats.TowardAnchorPct
        Candidate     = $candStats.TowardAnchorPct
        Delta         = Format-Signed ($candStats.TowardAnchorPct - $baseStats.TowardAnchorPct) 1
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'Summary'
        Anchor        = 'NEAREST'
        Metric        = 'AnchorPullSpeed (px)'
        Baseline      = $baseStats.AnchorPullSpeed
        Candidate     = $candStats.AnchorPullSpeed
        Delta         = Format-Signed ($candStats.AnchorPullSpeed - $baseStats.AnchorPullSpeed) 4
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
)

$rawAnchorMetrics = foreach ($aid in $AnchorOrder) {
    $bCos  = [double]$baseStats.PerAnchor[$aid].Cos
    $cCos  = [double]$candStats.PerAnchor[$aid].Cos
    $bPull = [double]$baseStats.PerAnchor[$aid].Pull
    $cPull = [double]$candStats.PerAnchor[$aid].Pull

    [PSCustomObject]@{
        Anchor         = $aid
        BaseCos        = $bCos
        CandCos        = $cCos
        DeltaCosNum    = [Math]::Round(($cCos - $bCos), 4)
        DeltaCos       = Format-Signed ($cCos - $bCos) 4
        BasePullPx     = $bPull
        CandPullPx     = $cPull
        DeltaPullPxNum = [Math]::Round(($cPull - $bPull), 4)
        DeltaPullPx    = Format-Signed ($cPull - $bPull) 4
    }
}

$topThreePositive = @(
    $rawAnchorMetrics |
        Where-Object { $_.DeltaCosNum -gt 0 } |
        Sort-Object -Property DeltaCosNum -Descending |
        Select-Object -First 3
)

$topThreeTable = @()
for ($i = 0; $i -lt $topThreePositive.Count; $i++) {
    $item = $topThreePositive[$i]
    $topThreeTable += [PSCustomObject]@{
        Rank        = "#$($i + 1)"
        Anchor      = $item.Anchor
        BaseCos     = $item.BaseCos
        CandCos     = $item.CandCos
        DeltaCos    = $item.DeltaCos
        DeltaPullPx = $item.DeltaPullPx
    }
}

$perAnchorCsvRows = foreach ($row in $rawAnchorMetrics) {
    [PSCustomObject]@{
        Section       = 'PerAnchor'
        Anchor        = $row.Anchor
        Metric        = 'AlignCos (-1..1)'
        Baseline      = $row.BaseCos
        Candidate     = $row.CandCos
        Delta         = $row.DeltaCos
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
    [PSCustomObject]@{
        Section       = 'PerAnchor'
        Anchor        = $row.Anchor
        Metric        = 'PullSpeed (px)'
        Baseline      = $row.BasePullPx
        Candidate     = $row.CandPullPx
        Delta         = $row.DeltaPullPx
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
}

$topThreeCsvRows = for ($i = 0; $i -lt $topThreePositive.Count; $i++) {
    $item = $topThreePositive[$i]
    [PSCustomObject]@{
        Section       = 'TopDeltaCos'
        Anchor        = $item.Anchor
        Metric        = "Rank #$($i + 1) DeltaCos"
        Baseline      = $item.BaseCos
        Candidate     = $item.CandCos
        Delta         = $item.DeltaCos
        BaselineFile  = $baseStats.File
        CandidateFile = $candStats.File
    }
}

$csvRecords = @($comparison) + @($perAnchorCsvRows) + @($topThreeCsvRows)

if (-not (Test-Path $CsvOutDir)) {
    New-Item -ItemType Directory -Path $CsvOutDir -Force | Out-Null
}
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$csvPath = Join-Path $CsvOutDir "ideomotor_compare_$stamp.csv"
$csvLines = @($csvRecords | ConvertTo-Csv -NoTypeInformation) -join "`r`n"
[System.IO.File]::WriteAllText($csvPath, ($csvLines + "`r`n"), $utf8NoBom)

$anchorConsoleTable = $rawAnchorMetrics | Select-Object Anchor, BaseCos, CandCos, DeltaCos, BasePullPx, CandPullPx, DeltaPullPx

Write-Host "`nBaseline  : $($baseStats.File)" -ForegroundColor DarkGray
Write-Host "Candidate : $($candStats.File)" -ForegroundColor Cyan
Write-Host "CSV Saved : $csvPath" -ForegroundColor Yellow

Write-Host "`n--- TOP 3 POSITIVE DeltaCos ANCHORS ---" -ForegroundColor Magenta
if ($topThreeTable.Count -gt 0) {
    $topThreeTable | Format-Table -AutoSize
} else {
    Write-Host "No anchors had a positive DeltaCos increase (Candidate - Baseline > 0)." -ForegroundColor Yellow
}

Write-Host "--- RUN SUMMARY COMPARISON (DELTA = CANDIDATE - BASELINE) ---" -ForegroundColor Green
$comparison | Select-Object Anchor, Metric, Baseline, Candidate, Delta | Format-Table -AutoSize

Write-Host "--- PER-ANCHOR DIRECTIONAL ALIGNMENT (CENTER, N/E/S/W, NODE_1..NODE_6) ---" -ForegroundColor Green
$anchorConsoleTable | Format-Table -AutoSize