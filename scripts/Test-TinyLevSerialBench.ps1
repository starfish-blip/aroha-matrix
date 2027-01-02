param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [string]$ComPort = '',
  [int]$BaudRate = 115200,
  [int]$AckTimeoutMs = 1000,
  [switch]$Flash,
  [switch]$OldBootloader,
  [switch]$TestEnable40kHz
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

Write-Host "=== [1/3] Scanning Windows Serial / USB-UART Ports ===" -ForegroundColor Cyan
$ports = @(Get-CimInstance Win32_PnPEntity -Filter "Name LIKE '%(COM%'" -ErrorAction SilentlyContinue |
  Select-Object Name, Manufacturer, Status)

if ($ports.Count -eq 0) {
  Write-Host "No COM ports detected. Plug in the Arduino Nano via USB and re-run." -ForegroundColor Yellow
} else {
  $ports | Format-Table -AutoSize
}

if ([string]::IsNullOrWhiteSpace($ComPort)) {
  Write-Host "INFO: Pass -ComPort COMx (for example -ComPort COM4) to run round-trip ACK verification or -Flash." -ForegroundColor Cyan
  exit 0
}

$SketchDir  = Join-Path $RepoRoot 'firmware\tinylev_aroha_serial'
$SketchFile = Join-Path $SketchDir 'tinylev_aroha_serial.ino'
if (-not (Test-Path $SketchFile)) { throw "Firmware sketch missing: $SketchFile" }

if ($Flash) {
  Write-Host "`n=== [2/3] Compiling & Flashing TinyLev Firmware via arduino-cli ===" -ForegroundColor Cyan
  $cli = Get-Command arduino-cli -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cli) {
    throw "arduino-cli not found on PATH. Open $SketchFile in Arduino IDE (Board: Arduino Nano, Processor: ATmega328P or Old Bootloader) to flash."
  }
  $fqbn = if ($OldBootloader) { 'arduino:avr:nano:cpu=atmega328old' } else { 'arduino:avr:nano:cpu=atmega328' }
  Write-Host "FQBN: $fqbn | Port: $ComPort" -ForegroundColor DarkGray
  & $cli.Source compile --fqbn $fqbn $SketchDir
  if ($LASTEXITCODE -ne 0) { throw "arduino-cli compile failed (exit $LASTEXITCODE)" }
  & $cli.Source upload -p $ComPort --fqbn $fqbn $SketchDir
  if ($LASTEXITCODE -ne 0) { throw "arduino-cli upload failed (exit $LASTEXITCODE). If CH340 clone, retry with -OldBootloader." }
  Write-Host "PASS: Firmware flashed to $ComPort." -ForegroundColor Green
  Start-Sleep -Milliseconds 1500
} else {
  Write-Host "`n=== [2/3] Skipping Flash (pass -Flash to upload firmware) ===" -ForegroundColor DarkGray
}

Write-Host "`n=== [3/3] Verifying Binary Control & 0x04 Round-Trip ACKs on $ComPort @ $BaudRate ===" -ForegroundColor Cyan
$sp = New-Object System.IO.Ports.SerialPort($ComPort, $BaudRate, [System.IO.Ports.Parity]::None, 8, [System.IO.Ports.StopBits]::One)
$sp.DtrEnable = $true
$sp.RtsEnable = $true
$sp.WriteTimeout = 1500
$sp.ReadTimeout  = 250

function Send-Frame {
  param(
    [System.IO.Ports.SerialPort]$PortObj,
    [string]$Label,
    [byte]$Cmd,
    [byte]$Val
  )
  [byte[]]$pkt = @(0xAA, $Cmd, $Val)
  $PortObj.Write($pkt, 0, $pkt.Length)
  Write-Host ("  TX [{0,-13}]: 0xAA 0x{1:X2} 0x{2:X2}" -f $Label, $Cmd, $Val) -ForegroundColor DarkCyan
  Start-Sleep -Milliseconds 40
}

function Invoke-PingAck {
  param(
    [System.IO.Ports.SerialPort]$PortObj,
    [string]$Label,
    [byte]$Nonce,
    [int]$ExpectEnabled = -1,
    [int]$ExpectPhaseByte = -1,
    [int]$TimeoutMs = 1000
  )
  $PortObj.DiscardInBuffer()
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  [byte[]]$req = @(0xAA, 0x04, $Nonce)
  $PortObj.Write($req, 0, $req.Length)

  $rxBuf = New-Object System.Collections.Generic.List[byte]
  $ack = $null

  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    $avail = $PortObj.BytesToRead
    if ($avail -gt 0) {
      $chunk = New-Object byte[] $avail
      $readCount = $PortObj.Read($chunk, 0, $avail)
      for ($i = 0; $i -lt $readCount; $i++) { $rxBuf.Add($chunk[$i]) }

      for ($i = 0; $i -le ($rxBuf.Count - 5); $i++) {
        if ($rxBuf[$i] -eq 0x55 -and $rxBuf[$i + 1] -eq 0x04) {
          $ack = [PSCustomObject]@{
            Nonce     = $rxBuf[$i + 2]
            Enabled   = $rxBuf[$i + 3]
            PhaseByte = $rxBuf[$i + 4]
            LatencyMs = $sw.ElapsedMilliseconds
            RawHex    = ("0x{0:X2} 0x{1:X2} 0x{2:X2} 0x{3:X2} 0x{4:X2}" -f $rxBuf[$i], $rxBuf[$i+1], $rxBuf[$i+2], $rxBuf[$i+3], $rxBuf[$i+4])
          }
          break
        }
      }
      if ($ack) { break }
    } else {
      Start-Sleep -Milliseconds 5
    }
  }
  $sw.Stop()

  if (-not $ack) {
    $dump = if ($rxBuf.Count -gt 0) { (($rxBuf | ForEach-Object { "0x{0:X2}" -f $_ }) -join ' ') } else { '<0 bytes>' }
    throw ("FAIL [{0}]: Timed out after {1}ms waiting for 0x55 0x04 ACK (nonce 0x{2:X2}). RX: {3}" -f $Label, $TimeoutMs, $Nonce, $dump)
  }

  if ($ack.Nonce -ne $Nonce) {
    throw ("FAIL [{0}]: Nonce mismatch. Expected 0x{1:X2}, got 0x{2:X2} ({3})" -f $Label, $Nonce, $ack.Nonce, $ack.RawHex)
  }
  if ($ExpectEnabled -ge 0 -and $ack.Enabled -ne $ExpectEnabled) {
    throw ("FAIL [{0}]: Output-enable state mismatch. Expected {1}, got {2} ({3})" -f $Label, $ExpectEnabled, $ack.Enabled, $ack.RawHex)
  }
  if ($ExpectPhaseByte -ge 0 -and $ack.PhaseByte -ne $ExpectPhaseByte) {
    throw ("FAIL [{0}]: Phase byte mismatch. Expected 0x{1:X2}, got 0x{2:X2} ({3})" -f $Label, $ExpectPhaseByte, $ack.PhaseByte, $ack.RawHex)
  }

  Write-Host ("  PASS ACK [{0,-12}]: {1} (enabled={2}, phase=0x{3:X2}, {4}ms)" -f $Label, $ack.RawHex, $ack.Enabled, $ack.PhaseByte, $ack.LatencyMs) -ForegroundColor Green
  return $ack
}

try {
  $sp.Open()
  Write-Host "Port opened. Waiting 2000ms for Arduino Nano bootloader reset..." -ForegroundColor DarkGray
  Start-Sleep -Milliseconds 2000
  $sp.DiscardInBuffer()

  # 1. Standby + Phase 0 deg
  Send-Frame -PortObj $sp -Label 'Standby Off'  -Cmd 0x02 -Val 0x00
  Send-Frame -PortObj $sp -Label 'Phase 0 deg'  -Cmd 0x01 -Val 0x00
  [void](Invoke-PingAck -PortObj $sp -Label 'Zero State'   -Nonce 0x5A -ExpectEnabled 0 -ExpectPhaseByte 0x00 -TimeoutMs $AckTimeoutMs)

  # 2. Phase 180 deg -> ticks = (128 * 400)/256 = 200 -> phaseByte = (200 * 256)/400 = 0x80
  Send-Frame -PortObj $sp -Label 'Phase 180deg' -Cmd 0x01 -Val 0x80
  [void](Invoke-PingAck -PortObj $sp -Label 'Phase 180'    -Nonce 0xA5 -ExpectEnabled 0 -ExpectPhaseByte 0x80 -TimeoutMs $AckTimeoutMs)

  # 3. Step +2 ticks -> ticks = 202 -> phaseByte = (202 * 256)/400 = 129 = 0x81
  Send-Frame -PortObj $sp -Label 'Step +2 tick' -Cmd 0x03 -Val 0x82
  [void](Invoke-PingAck -PortObj $sp -Label 'Step +2'      -Nonce 0x3C -ExpectEnabled 0 -ExpectPhaseByte 0x81 -TimeoutMs $AckTimeoutMs)

  # 4. Optional active 40 kHz drive check
  if ($TestEnable40kHz) {
    Write-Host "  Enabling 40 kHz drive for 1500ms (probe A0-A3 on scope/logic analyzer)..." -ForegroundColor Yellow
    Send-Frame -PortObj $sp -Label '40kHz Active' -Cmd 0x02 -Val 0x01
    [void](Invoke-PingAck -PortObj $sp -Label 'Active 40kHz' -Nonce 0xC3 -ExpectEnabled 1 -ExpectPhaseByte 0x81 -TimeoutMs $AckTimeoutMs)
    Start-Sleep -Milliseconds 1500
    Send-Frame -PortObj $sp -Label 'Standby Off'  -Cmd 0x02 -Val 0x00
    [void](Invoke-PingAck -PortObj $sp -Label 'Back Standby' -Nonce 0x7E -ExpectEnabled 0 -ExpectPhaseByte 0x81 -TimeoutMs $AckTimeoutMs)
  }

  Write-Host "`nALL ROUND-TRIP ACK CHECKS PASSED on $ComPort." -ForegroundColor Green
} finally {
  if ($sp.IsOpen) {
    try {
      [byte[]]$safeOff = @(0xAA, 0x02, 0x00)
      $sp.Write($safeOff, 0, $safeOff.Length)
    } catch {}
    $sp.Close()
  }
  $sp.Dispose()
  Write-Host "Closed $ComPort cleanly in Standby (ready for Chrome Web Serial)." -ForegroundColor DarkGray
}