param(
  [string]$InputWebm = '',
  [string]$OutputMp4 = '',
  [int]$Crf = 18
)

$ErrorActionPreference = 'Stop'

$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $ffmpeg) {
  throw "ffmpeg not found on PATH. Install ffmpeg locally to transcode .webm reels to 1080x1920 .mp4."
}

if ([string]::IsNullOrWhiteSpace($InputWebm)) {
  $downloads = Join-Path $env:USERPROFILE 'Downloads'
  $latest = Get-ChildItem -Path $downloads -Filter 'aroha-*-reel-*.webm' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if (-not $latest) {
    throw "No aroha-*-reel-*.webm files found in $downloads. Pass -InputWebm <path>."
  }
  $InputWebm = $latest.FullName
}

if (-not (Test-Path $InputWebm)) { throw "Input file not found: $InputWebm" }
if ([string]::IsNullOrWhiteSpace($OutputMp4)) {
  $OutputMp4 = [System.IO.Path]::ChangeExtension($InputWebm, '.mp4')
}

Write-Host "Input : $InputWebm" -ForegroundColor Cyan
Write-Host "Output: $OutputMp4 (1080x1920 9:16 center crop, H.264 + AAC)" -ForegroundColor Cyan

# Center-crop 9:16 from recorded canvas frame and scale cleanly to 1080x1920
$vf = 'crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=1080:1920:flags=lanczos,format=yuv420p'
& $ffmpeg.Source -y -i $InputWebm -vf $vf -c:v libx264 -preset medium -crf $Crf -r 60 -c:a aac -b:a 192k -movflags +faststart $OutputMp4
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutputMp4)) {
  throw "ffmpeg conversion failed (exit $LASTEXITCODE)"
}

$sz = (Get-Item $OutputMp4).Length
Write-Host ("PASS: Exported {0} ({1:N0} bytes)" -f $OutputMp4, $sz) -ForegroundColor Green