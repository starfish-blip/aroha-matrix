param(
  [string]$RepoRoot = "C:\Users\terry\aroha-matrix",
  [int]$TimeoutSec = 3,
  [int]$PostRestartWaitSec = 3,
  [switch]$SavePm2Dump
)

Set-Location $RepoRoot
$logDir = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir "auto-heal.log"

function Write-HealLog {
  param([string]$Level, [string]$Message)
  $line = "[{0}] [{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Level, $Message
  Add-Content -Path $logFile -Value $line -Encoding UTF8
  $color = switch ($Level) { "ERROR" { "Red" } "WARN" { "Yellow" } "OK" { "Green" } default { "Cyan" } }
  Write-Host $line -ForegroundColor $color
}

function Get-Pm2ProcessesSafe {
  $raw = pm2 jlist 2>$null
  if (-not $raw) { return @() }
  $jsonText = ($raw -join "`n").Trim()
  $idx = $jsonText.IndexOf("[")
  if ($idx -lt 0) { return @() }
  $jsonText = $jsonText.Substring($idx)
  try {
    Add-Type -AssemblyName System.Web.Extensions -ErrorAction Stop
    $ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $ser.MaxJsonLength = [int]::MaxValue
    $parsed = $ser.DeserializeObject($jsonText)
    if ($parsed -is [System.Collections.IEnumerable] -and -not ($parsed -is [string])) {
      return @($parsed)
    }
    return @()
  } catch {
    Write-HealLog -Level "WARN" -Message "PM2 JSON parser fallback: $($_.Exception.Message)"
    return @()
  }
}

function Test-Http200 {
  param([string]$Url, [int]$Timeout)
  $code = curl.exe -s -o NUL -m $Timeout -w "%{http_code}" $Url 2>$null
  return ($code -eq "200")
}

$ecoFile = @("ecosystem.config.cjs", "ecosystem.config.js") | ForEach-Object { Join-Path $RepoRoot $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
$procs = Get-Pm2ProcessesSafe
$targets = @("aroha-fastapi", "aroha-matrix")
$restartedAny = $false

foreach ($name in $targets) {
  $proc = $procs | Where-Object { $_["name"] -eq $name } | Select-Object -First 1
  if (-not $proc) {
    Write-HealLog -Level "WARN" -Message "$name missing from PM2 process list."
    if ($ecoFile) {
      pm2 start $ecoFile --only $name --update-env | Out-Null
      Write-HealLog -Level "WARN" -Message "Started $name from $ecoFile."
      $restartedAny = $true
    } else {
      Write-HealLog -Level "ERROR" -Message "Cannot start ${name}: no ecosystem file found."
    }
    continue
  }

  $envObj = $proc["pm2_env"]
  $status = if ($envObj) { [string]$envObj["status"] } else { "unknown" }
  $procId = $proc["pid"]
  $restarts = if ($envObj) { $envObj["restart_time"] } else { 0 }
  if ($status -ne "online") {
    Write-HealLog -Level "WARN" -Message "$name status is '$status' (PID $procId) - restarting..."
    pm2 restart $name --update-env | Out-Null
    $restartedAny = $true
  } else {
    Write-HealLog -Level "OK" -Message "$name PM2 status online (PID $procId, restarts=$restarts)."
  }
}

$healthOk = Test-Http200 -Url "http://127.0.0.1:8000/health" -Timeout $TimeoutSec
$maraOk   = Test-Http200 -Url "http://127.0.0.1:8000/api/maramataka" -Timeout $TimeoutSec

if (-not ($healthOk -and $maraOk)) {
  Write-HealLog -Level "WARN" -Message "Port 8000 probe failed (health=$healthOk, maramataka=$maraOk) - restarting aroha-fastapi..."
  pm2 restart aroha-fastapi --update-env | Out-Null
  $restartedAny = $true
}

if ($restartedAny) {
  Start-Sleep -Seconds $PostRestartWaitSec
  $postHealth = Test-Http200 -Url "http://127.0.0.1:8000/health" -Timeout $TimeoutSec
  $postMara   = Test-Http200 -Url "http://127.0.0.1:8000/api/maramataka" -Timeout $TimeoutSec
  if ($postHealth -and $postMara) {
    Write-HealLog -Level "OK" -Message "Recovery verified: /health and /api/maramataka both returned HTTP 200."
    if ($SavePm2Dump) { pm2 save | Out-Null }
  } else {
    Write-HealLog -Level "ERROR" -Message "Recovery check failed after restart (health=$postHealth, maramataka=$postMara). Check pm2 logs aroha-fastapi --err."
    exit 1
  }
} else {
  Write-HealLog -Level "OK" -Message "All checks passed - no restart required."
}
