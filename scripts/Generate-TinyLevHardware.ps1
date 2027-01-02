param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [double]$FocalRadiusMm = 52.0,
  [double]$CapsuleOdMm = 10.0,
  [double]$SocketClearanceMm = 0.25,
  [switch]$ExportStl
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$ScadPath = Join-Path $RepoRoot 'hardware\tinylev_aroha_frame.scad'
$StlDir   = Join-Path $RepoRoot 'hardware\stl'
if (-not (Test-Path $ScadPath)) { throw "OpenSCAD model missing: $ScadPath" }
New-Item -ItemType Directory -Force -Path $StlDir | Out-Null

# 1. Verify UTF-8 no-BOM on tinylev_aroha_frame.scad
$b = [System.IO.File]::ReadAllBytes($ScadPath)
$hasBom = ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
if ($hasBom) { throw "BOM detected in $ScadPath" }
Write-Host ("PASS: {0} ({1} bytes, UTF-8 no-BOM)" -f $ScadPath, $b.Length) -ForegroundColor Green

# 2. Acoustic & Clearance Engineering Audit
$freqHz       = 40000.0
$cMs          = 343.0
$lambdaMm     = ($cMs * 1000.0) / $freqHz
$halfWaveMm   = $lambdaMm / 2.0
$socketIdMm   = $CapsuleOdMm + $SocketClearanceMm
$wallMm       = 8.2
$outerR       = $FocalRadiusMm + $wallMm
$lugHeight    = 15.0
$pillarLen    = 2.0 * ($outerR - $lugHeight)
$rimAngleRad  = 53.5 * [Math]::PI / 180.0
$innerGapMm   = 2.0 * $FocalRadiusMm * [Math]::Cos($rimAngleRad)

Write-Host "`n=== AROHA 40 kHz TinyLev Acoustic & Mechanical Summary ===" -ForegroundColor Cyan
Write-Host ("  Frequency / Wavelength : {0:N0} Hz | lambda = {1:N3} mm | node pitch (lambda/2) = {2:N3} mm" -f $freqHz, $lambdaMm, $halfWaveMm)
Write-Host ("  Capsule / Socket Bore  : {0:N2} mm OD -> {1:N2} mm socket bore (6.80 mm rear wire bore)" -f $CapsuleOdMm, $socketIdMm)
Write-Host ("  Focal Radius / Gap     : R_in = {0:N1} mm | R_out = {1:N1} mm | clear rim-to-rim gap = {2:N1} mm" -f $FocalRadiusMm, $outerR, $innerGapMm)
Write-Host ("  Coaxial Standoff x3    : {0:N1} mm lug-to-lug (use M3 x {1:N0} mm threaded rod + nuts)" -f $pillarLen, ($pillarLen + 16.0))

$rings = @(
  @{ Ring = 1; Count = 6;  ThetaDeg = 16.0 },
  @{ Ring = 2; Count = 12; ThetaDeg = 31.0 },
  @{ Ring = 3; Count = 18; ThetaDeg = 46.0 }
)

$minWallOverall = 999.0
foreach ($r in $rings) {
  $thetaRad = $r.ThetaDeg * [Math]::PI / 180.0
  $rRing    = $FocalRadiusMm * [Math]::Sin($thetaRad)
  $chord    = 2.0 * $rRing * [Math]::Sin([Math]::PI / $r.Count)
  $wallW    = $chord - $socketIdMm
  if ($wallW -lt $minWallOverall) { $minWallOverall = $wallW }
  $color = if ($wallW -lt 1.6) { 'Red' } elseif ($wallW -lt 2.2) { 'Yellow' } else { 'Green' }
  Write-Host ("  Ring {0} ({1,2} caps @ {2,4:N1} deg): ring_r={3:N2} mm | chord={4:N2} mm | wall={5:N2} mm" -f $r.Ring, $r.Count, $r.ThetaDeg, $rRing, $chord, $wallW) -ForegroundColor $color
}

if ($minWallOverall -lt 1.5) {
  throw ("Inter-socket wall thickness ({0:N2} mm) is too thin for FDM printing. Increase FocalRadiusMm." -f $minWallOverall)
}

# 3. Locate OpenSCAD CLI and optionally export print-ready STL files
$scadCandidates = @(
  (Get-Command openscad.com -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source),
  (Get-Command openscad.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source),
  "$env:ProgramFiles\OpenSCAD\openscad.com",
  "$env:ProgramFiles\OpenSCAD\openscad.exe",
  "${env:ProgramFiles(x86)}\OpenSCAD\openscad.com",
  "${env:ProgramFiles(x86)}\OpenSCAD\openscad.exe"
)
$openscadExe = $scadCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if (-not $openscadExe) {
  Write-Host "`nINFO: OpenSCAD CLI not detected on PATH or Program Files." -ForegroundColor Yellow
  Write-Host "      Open $ScadPath in OpenSCAD GUI or install OpenSCAD and re-run with -ExportStl." -ForegroundColor Yellow
  exit 0
}

Write-Host "`nDetected OpenSCAD: $openscadExe" -ForegroundColor Green
if (-not $ExportStl) {
  Write-Host "TIP: Re-run with -ExportStl to render STL meshes into $StlDir" -ForegroundColor Cyan
  exit 0
}

$targets = @(
  @{ Part = 'bowl';   File = 'tinylev_bowl_print_x2.stl' },
  @{ Part = 'pillar'; File = 'tinylev_pillar_print_x3.stl' },
  @{ Part = 'jig';    File = 'tinylev_focal_jig_print_x1.stl' }
)

foreach ($t in $targets) {
  $outStl = Join-Path $StlDir $t.File
  Write-Host ("Rendering part='{0}' -> {1} ..." -f $t.Part, $outStl) -ForegroundColor Cyan
  & $openscadExe `
    -o $outStl `
    -D "part=""$($t.Part)""" `
    -D "focal_radius_mm=$FocalRadiusMm" `
    -D "capsule_od_mm=$CapsuleOdMm" `
    -D "socket_clearance=$SocketClearanceMm" `
    $ScadPath
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $outStl)) {
    throw "OpenSCAD STL export failed for part '$($t.Part)'"
  }
  $sz = (Get-Item $outStl).Length
  Write-Host ("  PASS: {0} ({1:N0} bytes)" -f $t.File, $sz) -ForegroundColor Green
}