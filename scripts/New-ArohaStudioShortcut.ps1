param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080,
  [string]$ShortcutName = 'AROHA Studio.lnk'
)

$ErrorActionPreference = 'Stop'
$StudioScript = Join-Path $RepoRoot 'scripts\Start-ArohaStudioSession.ps1'
if (-not (Test-Path $StudioScript)) {
  throw "Studio launcher not found at $StudioScript"
}

$DesktopDir   = [Environment]::GetFolderPath('Desktop')
$ShortcutPath = Join-Path $DesktopDir $ShortcutName

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath       = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
$Shortcut.Arguments        = "-NoProfile -ExecutionPolicy Bypass -File `"$StudioScript`" -Port $Port"
$Shortcut.WorkingDirectory = $RepoRoot
$Shortcut.Description      = 'Launch AROHA Matrix Dual-Screen Studio (MIDI + TinyLev 40kHz + 9:16 Reel Recorder)'
$Shortcut.IconLocation     = "$env:WINDIR\System32\shell32.dll,168"
$Shortcut.Save()

Write-Host ("PASS: Created Desktop shortcut -> {0}" -f $ShortcutPath) -ForegroundColor Green