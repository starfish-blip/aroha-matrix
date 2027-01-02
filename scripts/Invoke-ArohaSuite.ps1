param(
  [ValidateSet('status', 'verify', 'studio', 'bench', 'cad', 'release', 'live', 'max')]
  [string]$Action = 'status',
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080,
  [string]$ComPort = '',
  [string]$LiveUrl = 'https://starmaps13.com',
  [switch]$Flash,
  [switch]$OldBootloader,
  [switch]$TestEnable40kHz,
  [switch]$ExportStl,
  [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

switch ($Action) {
  'status' {
    Write-Host "=== AROHA Journey + Sound-to-Object + TinyLev Suite Status ===" -ForegroundColor Cyan
    $branch = (git rev-parse --abbrev-ref HEAD 2>$null)
    Write-Host "Repo    : $RepoRoot (branch: $branch)"
    $ports = @(Get-CimInstance Win32_PnPEntity -Filter "Name LIKE '%(COM%'" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
    Write-Host ("COM     : {0}" -f $(if ($ports.Count -gt 0) { $ports -join '; ' } else { 'None detected' }))
    $scad = Get-Command openscad.exe, openscad.com -ErrorAction SilentlyContinue | Select-Object -First 1
    Write-Host ("OpenSCAD: {0}" -f $(if ($scad) { $scad.Source } else { 'Not on PATH (checked via cad action)' }))
    Write-Host "`nAvailable actions:" -ForegroundColor Cyan
    Write-Host "  -Action status  : Show repo, COM ports & toolchain status"
    Write-Host "  -Action verify  : Run all 5 local Playwright, Offline PWA & portal suites"
    Write-Host "  -Action studio  : Launch localhost dual-tab studio session (MIDI + Serial + Reel Rec)"
    Write-Host "  -Action bench   : Scan COM ports or run TinyLev 0x04 round-trip ACK bench test"
    Write-Host "  -Action cad     : Audit 40 kHz TinyLev geometry & export STL meshes (-ExportStl)"
    Write-Host "  -Action release : Run 5 local gates, deploy to Vercel, and run live HTTPS checks"
    Write-Host "  -Action live    : Run live HTTPS Playwright WebGL2 + SW audit on $LiveUrl"
    Write-Host "  -Action max     : Full system audit (5 local suites + CAD geometry + COM scan + live HTTPS check)"
    Write-Host "`nGit working tree summary:" -ForegroundColor Cyan
    git status -s
  }
  'verify' {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Release-ArohaPortal.ps1') -Port $Port
    exit $LASTEXITCODE
  }
  'studio' {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Start-ArohaStudioSession.ps1') -Port $Port
    exit $LASTEXITCODE
  }
  'bench' {
    $benchArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $RepoRoot 'scripts\Test-TinyLevSerialBench.ps1'))
    if ($ComPort)         { $benchArgs += @('-ComPort', $ComPort) }
    if ($Flash)           { $benchArgs += '-Flash' }
    if ($OldBootloader)   { $benchArgs += '-OldBootloader' }
    if ($TestEnable40kHz) { $benchArgs += '-TestEnable40kHz' }
    & powershell.exe @benchArgs
    exit $LASTEXITCODE
  }
  'cad' {
    $cadArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $RepoRoot 'scripts\Generate-TinyLevHardware.ps1'))
    if ($ExportStl) { $cadArgs += '-ExportStl' }
    & powershell.exe @cadArgs
    exit $LASTEXITCODE
  }
  'release' {
    $relArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $RepoRoot 'scripts\Release-ArohaPortal.ps1'), '-Port', "$Port", '-LiveUrl', $LiveUrl, '-Deploy')
    if ($AllowDirty) { $relArgs += '-AllowDirty' }
    & powershell.exe @relArgs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Verify-LiveArohaDeploy.ps1') -LiveUrl $LiveUrl
    exit $LASTEXITCODE
  }
  'live' {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Check-ArohaLiveStatus.ps1') -PrimaryUrl $LiveUrl
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Verify-LiveArohaDeploy.ps1') -LiveUrl $LiveUrl
    exit $LASTEXITCODE
  }
  'max' {
    Write-Host "=== MAX SYSTEM AUDIT: 5 Local Suites + CAD + Hardware COM + Live Edge ===" -ForegroundColor Cyan
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Release-ArohaPortal.ps1') -Port $Port
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Generate-TinyLevHardware.ps1') -ExportStl
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Test-TinyLevSerialBench.ps1')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Check-ArohaLiveStatus.ps1') -PrimaryUrl $LiveUrl
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Verify-LiveArohaDeploy.ps1') -LiveUrl $LiveUrl
    exit $LASTEXITCODE
  }
}