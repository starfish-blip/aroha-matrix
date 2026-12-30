[CmdletBinding()]
param(
    [string]$HermesDir = 'C:\dev\mesh-tools\hermes-companion',
    [string]$OutLog    = 'C:\Users\terry\.pm2\logs\hermes-mesh-out.log',
    [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'

# 1. Inspect available CLI flags in hermes-companion (to check Tailscale bind options)
if (Test-Path $HermesDir) {
    Write-Host "--- Hermes Companion CLI Options ---" -ForegroundColor Cyan
    Get-ChildItem -Path $HermesDir -Recurse -File -Filter '*.py' |
        Select-String -Pattern '--host|--bind|51379|pairing' |
        Select-Object -First 12 |
        ForEach-Object { Write-Host ("  {0}:{1}  {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim()) -ForegroundColor DarkGray }
}

# 2. Restart hermes-mesh with UTF-8 enforced to open a fresh 5-minute pairing window
$env:PYTHONUTF8       = '1'
$env:PYTHONIOENCODING = 'utf-8'
& pm2 restart hermes-mesh --update-env | Out-Null
& pm2 save --force | Out-Null
Start-Sleep -Seconds 2

# 3. Parse the latest Console URL and Pairing JSON from hermes-mesh-out.log
$tail       = Get-Content -Path $OutLog -Tail 30
$consoleHit = $tail | Select-String -Pattern 'Console:\s*(http://127\.0\.0\.1:\d+/)' | Select-Object -Last 1
$jsonHit    = $tail | Where-Object { $_ -match '\{"v":\d+,"did":"[^"]+"' } | Select-Object -Last 1

$consoleUrl  = if ($consoleHit) { $consoleHit.Matches[0].Groups[1].Value } else { $null }
$pairingJson = if ($jsonHit)    { ($jsonHit -replace '^.*?(\{"v":.*\}\s*)$', '$1').Trim() } else { $null }

Write-Host "`n--- Active 5-Minute Pairing Window ---" -ForegroundColor Green
if ($consoleUrl)  { Write-Host "Console QR URL : $consoleUrl" -ForegroundColor White }
if ($pairingJson) {
    Write-Host "Pairing JSON   : $pairingJson" -ForegroundColor Yellow
    Set-Clipboard -Value $pairingJson
    Write-Host "Copied fresh Pairing JSON to clipboard." -ForegroundColor Cyan
} else {
    Write-Host "Could not parse pairing JSON from $OutLog; check pm2 logs hermes-mesh." -ForegroundColor Red
}

if ($OpenBrowser -and $consoleUrl) {
    Start-Process $consoleUrl
}