param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [string]$ComPort = '',
  [switch]$Flash,
  [switch]$OldBootloader,
  [switch]$TestPhaseSlew
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

if ([string]::IsNullOrWhiteSpace($ComPort)) {
  $pnp = @(Get-CimInstance Win32_PnPEntity -Filter "Name LIKE '%(COM%'" -ErrorAction SilentlyContinue)
  foreach ($item in $pnp) {
    if ($item.Name -match '\((COM\d+)\)') {
      $cand = $Matches[1]
      if ($item.Name -match 'CH340|USB-SERIAL|FTDI|Arduino|CP210') {
        $ComPort = $cand
        break
      } elseif (-not $ComPort) {
        $ComPort = $cand
      }
    }
  }
}

if ([string]::IsNullOrWhiteSpace($ComPort)) {
  Write-Host "No USB-serial COM port detected. Plug in the Arduino Nano and pass -ComPort COMx." -ForegroundColor Yellow
  exit 0
}

Write-Host "Target Arduino Nano port: $ComPort" -ForegroundColor Cyan
$benchArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $RepoRoot 'scripts\Test-TinyLevSerialBench.ps1'), '-ComPort', $ComPort)
if ($Flash)         { $benchArgs += '-Flash' }
if ($OldBootloader) { $benchArgs += '-OldBootloader' }
& powershell.exe @benchArgs
if ($LASTEXITCODE -ne 0) { throw "TinyLev bench check failed on $ComPort (exit $LASTEXITCODE)" }

if ($TestPhaseSlew) {
  Write-Host "Running safe Standby phase-register sweep (0 deg -> 90 deg -> 180 deg -> 0 deg)..." -ForegroundColor Cyan
  $sp = New-Object System.IO.Ports.SerialPort($ComPort, 115200, [System.IO.Ports.Parity]::None, 8, [System.IO.Ports.StopBits]::One)
  $sp.ReadTimeout = 500
  $sp.WriteTimeout = 500
  try {
    $sp.Open()
    Start-Sleep -Milliseconds 1800 # Allow Nano bootloader reset to settle
    $sp.DiscardInBuffer()
    foreach ($deg in @(0, 90, 180, 0)) {
      $val = [byte][Math]::Round(($deg / 360.0) * 255.0)
      $pkt = [byte[]]@(0xAA, 0x02, $val)
      $sp.Write($pkt, 0, 3)
      Start-Sleep -Milliseconds 80
      $b0 = $sp.ReadByte(); $b1 = $sp.ReadByte(); $b2 = $sp.ReadByte()
      Write-Host ("  Phase {0,3} deg (val={1,3}) -> ACK [0x{2:X2}, 0x{3:X2}, 0x{4:X2}]" -f $deg, $val, $b0, $b1, $b2) -ForegroundColor Green
    }
  } finally {
    if ($sp.IsOpen) { $sp.Close() }
    $sp.Dispose()
  }
}