param(
  [int]$MaxSizeMB = 10,
  [switch]$TruncateOnly,
  [switch]$FlushPm2
)

$thresholdBytes = [int64]$MaxSizeMB * 1MB
$archiveDir = Join-Path (Get-Location) "logs\pm2-archive"
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"

$candidates = New-Object System.Collections.Generic.List[PSCustomObject]
$procs = pm2 jlist 2>$null | ConvertFrom-Json | Where-Object { $_.name -in @("aroha-fastapi", "aroha-matrix") }

foreach ($p in $procs) {
  foreach ($pair in @(@("out", $p.pm2_env.pm_out_log_path), @("err", $p.pm2_env.pm_err_log_path))) {
    $path = $pair[1]
    if ($path -and (Test-Path $path)) {
      $item = Get-Item -Path $path -Force
      $candidates.Add([PSCustomObject]@{
        App      = $p.name
        Stream   = $pair[0]
        FullName = $item.FullName
        Name     = $item.Name
        Length   = $item.Length
      })
    }
  }
}

$pm2LogsDir = Join-Path $env:USERPROFILE ".pm2\logs"
if (Test-Path $pm2LogsDir) {
  Get-ChildItem -Path $pm2LogsDir -Filter "*.log" -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match "aroha-(fastapi|matrix)"
  } | ForEach-Object {
    $app = if ($_.Name -match "aroha-fastapi") { "aroha-fastapi" } else { "aroha-matrix" }
    $stream = if ($_.Name -match "error") { "err" } else { "out" }
    if (-not ($candidates | Where-Object { $_.FullName -eq $_.FullName })) {
      $candidates.Add([PSCustomObject]@{
        App      = $app
        Stream   = $stream
        FullName = $_.FullName
        Name     = $_.Name
        Length   = $_.Length
      })
    }
  }
}

$uniqueFiles = $candidates | Sort-Object FullName -Unique
if (-not $TruncateOnly -and ($uniqueFiles | Where-Object { $_.Length -ge $thresholdBytes })) {
  New-Item -ItemType Directory -Force -Path $archiveDir | Out-Null
}

$report = foreach ($f in $uniqueFiles) {
  $sizeMB = [math]::Round($f.Length / 1MB, 2)
  $action = "kept"
  $archiveTarget = ""

  if ($f.Length -ge $thresholdBytes) {
    if (-not $TruncateOnly) {
      $archiveTarget = Join-Path $archiveDir "$($f.Name).$stamp.log"
      Copy-Item -Path $f.FullName -Destination $archiveTarget -Force
    }
    Clear-Content -Path $f.FullName -ErrorAction SilentlyContinue
    if ((Get-Item -Path $f.FullName -Force).Length -gt 0) {
      [System.IO.File]::WriteAllText($f.FullName, "", [System.Text.UTF8Encoding]::new($false))
    }
    $action = if ($TruncateOnly) { "cleared" } else { "archived+cleared" }
  }

  [PSCustomObject]@{
    App      = $f.App
    Stream   = $f.Stream
    SizeMB   = $sizeMB
    Action   = $action
    Archive  = $archiveTarget
    LogPath  = $f.FullName
  }
}

if ($FlushPm2) {
  pm2 flush
}

if ($report) {
  $report | Format-Table -AutoSize
} else {
  Write-Host "No aroha-fastapi or aroha-matrix log files found." -ForegroundColor Yellow
}
