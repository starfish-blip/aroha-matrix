param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [string]$ScriptMd = 'C:\dev\aroha\aroha-matrix\content\starmaps13_tinylev_reel_01.md',
  [string]$InputWebm = '',
  [string]$OutputMp4 = '',
  [double]$SynthBedVolume = 0.28,
  [int]$Crf = 18
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
if (-not (Test-Path $ScriptMd)) { throw "Reel markdown script not found: $ScriptMd" }

$py = Get-Command python -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $py) { throw "python not found on PATH." }

$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $ffmpeg) { throw "ffmpeg not found on PATH." }

if ([string]::IsNullOrWhiteSpace($InputWebm)) {
  $downloads = Join-Path $env:USERPROFILE 'Downloads'
  $latest = Get-ChildItem -Path $downloads -Filter 'aroha-*-reel-*.webm' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if (-not $latest) {
    throw "No aroha-*-reel-*.webm capture found in $downloads. Record a clip in Studio first or pass -InputWebm <path>."
  }
  $InputWebm = $latest.FullName
}
if (-not (Test-Path $InputWebm)) { throw "Input WebM not found: $InputWebm" }

$renderDir = Join-Path $RepoRoot 'content\renders'
New-Item -ItemType Directory -Force -Path $renderDir | Out-Null

$stamp    = Get-Date -Format 'yyyyMMdd-HHmmss'
$voPath   = Join-Path $renderDir ("starmaps13-vo-{0}.mp3" -f $stamp)
$pyScript = Join-Path $RepoRoot 'scripts\synthesize_aroha_reel_tts.py'

Write-Host "=== [1/2] Synthesizing en-NZ-MollyNeural Voiceover ===" -ForegroundColor Cyan
& $py.Source $pyScript $ScriptMd $voPath
if ($LASTEXITCODE -ne 0) { throw "Voiceover synthesis failed (exit $LASTEXITCODE)" }

if (-not (Test-Path $voPath)) {
  $wavAlt = [System.IO.Path]::ChangeExtension($voPath, '.wav')
  if (Test-Path $wavAlt) { $voPath = $wavAlt } else { throw "Synthesized audio file missing." }
}

if ([string]::IsNullOrWhiteSpace($OutputMp4)) {
  $OutputMp4 = Join-Path $renderDir ("starmaps13-narrated-reel-{0}.mp4" -f $stamp)
}

Write-Host "=== [2/2] Cropping 9:16 (1080x1920) & Muxing Narration + Synth Bed ===" -ForegroundColor Cyan
$vf = 'crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=1080:1920:flags=lanczos,format=yuv420p'
$af = ("[0:a]volume={0}[bed];[1:a]aresample=48000,volume=1.15[vo];[bed][vo]amix=inputs=2:duration=longest:dropout_transition=2[aout]" -f $SynthBedVolume)

& $ffmpeg.Source -y `
  -i $InputWebm `
  -i $voPath `
  -filter_complex $af `
  -vf $vf `
  -map '0:v:0' `
  -map '[aout]' `
  -c:v libx264 -preset medium -crf $Crf -r 60 `
  -c:a aac -b:a 192k `
  -movflags +faststart `
  $OutputMp4

if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutputMp4)) {
  throw "ffmpeg muxing failed (exit $LASTEXITCODE)"
}

$sz = (Get-Item $OutputMp4).Length
Write-Host ("PASS: Narrated 1080x1920 Reel ready -> {0} ({1:N0} bytes)" -f $OutputMp4, $sz) -ForegroundColor Green