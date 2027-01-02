param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [string]$ComPort = '',
  [switch]$Flash,
  [switch]$OldBootloader
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$ports = @(Get-CimInstance Win32_PnPEntity -Filter "Name LIKE '%(COM%'" -ErrorAction SilentlyContinue)
if ($ports.Count -gt 0) {
  Write-Host "Detected Serial Devices:" -ForegroundColor Cyan
  $ports | ForEach-Object { Write-Host ("  {0}" -f $_.Name) -ForegroundColor Green }
} else {
  Write-Host "No COM ports currently detected." -ForegroundColor Yellow
}

if (-not $ComPort -and $ports.Count -gt 0) {
  foreach ($p in $ports) {
    if ($p.Name -match '\((COM\d+)\)') {
      $ComPort = $Matches[1]
      if ($p.Name -match 'CH340|USB-SERIAL|FTDI|Arduino|CP210') { break }
    }
  }
}

if ($ComPort) {
  $argsList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $RepoRoot 'scripts\Run-TinyLevHardwareCheck.ps1'), '-ComPort', $ComPort, '-TestPhaseSlew')
  if ($Flash)         { $argsList += '-Flash' }
  if ($OldBootloader) { $argsList += '-OldBootloader' }
  & powershell.exe @argsList
}

Write-Host "`n40.000 kHz Timer1 Verification Checkpoints (firmware/tinylev_aroha_serial/tinylev_aroha_serial.ino):" -ForegroundColor Cyan
Write-Host "  1. USB-only (12V PSU OFF): confirm [0x55, 0x04, ...] ping ACK and 0.0V on A0-A3 in Standby."
Write-Host "  2. 9.0V current-limited bench PSU (arrays disconnected): check ~40.0 kHz square/filtered drive across OUT1-OUT2 and OUT3-OUT4."
Write-Host "  3. Common ground: verify < 0.5 ohm between Nano GND, L298N GND, and PSU (-)."