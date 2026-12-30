[CmdletBinding()]
param(
    [string]$TailscaleIp = '100.64.150.117',
    [int]$Port           = 51379,
    [string]$HermesDir   = 'C:\dev\mesh-tools\hermes-companion',
    [string]$OutLog      = 'C:\Users\terry\.pm2\logs\hermes-mesh-out.log',
    [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# 1. Inspect current PM2 definition for hermes-mesh (via Node to avoid PS 5.1 duplicate-key JSON bug)
$nodeInspect = "const fs=require('fs');const d=JSON.parse(fs.readFileSync(0,'utf8'));const p=d.find(x=>x.name==='hermes-mesh');console.log(JSON.stringify(p?{name:p.name,status:p.pm2_env&&p.pm2_env.status,exec:p.pm2_env&&p.pm2_env.pm_exec_path,interpreter:p.pm2_env&&p.pm2_env.exec_interpreter,args:p.pm2_env&&p.pm2_env.args,cwd:p.pm2_env&&p.pm2_env.pm_cwd,PYTHONUTF8:p.pm2_env&&p.pm2_env.PYTHONUTF8}:null));"
$pm2InfoJson = (& pm2 jlist 2>$null | Out-String) | & node -e $nodeInspect
$pm2Info     = if ($pm2InfoJson -and $pm2InfoJson.Trim() -ne 'null') { $pm2InfoJson | ConvertFrom-Json } else { $null }

Write-Host "--- Current PM2 Config for hermes-mesh ---" -ForegroundColor Cyan
if ($pm2Info) {
    $pm2Info | Format-List
} else {
    Write-Host "hermes-mesh not currently found in pm2 jlist; will register fresh." -ForegroundColor Yellow
}

# 2. Verify Tailscale IPv4 address is active on a local network interface
$activeIps = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty IPAddress)
if ($activeIps -notcontains $TailscaleIp) {
    $detectedTs = $activeIps | Where-Object { $_ -like '100.*' } | Select-Object -First 1
    if ($detectedTs) {
        Write-Host "Requested $TailscaleIp not bound, but detected active Tailscale IP $detectedTs — using $detectedTs." -ForegroundColor Yellow
        $TailscaleIp = $detectedTs
    } else {
        throw "Tailscale IP $TailscaleIp is not active on any local adapter (binding would fail with WinError 10049). Connect Tailscale first and re-run."
    }
}

# 3. Check for any ecosystem.config.* referencing hermes-mesh and back up + patch if found
$searchRoots = @($HermesDir, 'C:\dev\aroha\aroha-matrix', 'C:\Users\terry') | Where-Object { Test-Path $_ }
$ecoFiles = foreach ($root in $searchRoots) {
    Get-ChildItem -Path $root -MaxDepth 2 -File -Filter 'ecosystem.config.*' -ErrorAction SilentlyContinue
}
$ecoFiles = $ecoFiles | Sort-Object FullName -Unique

foreach ($eco in $ecoFiles) {
    $raw = [System.IO.File]::ReadAllText($eco.FullName)
    if ($raw -match 'hermes-mesh') {
        $bakDir = Join-Path (Split-Path -Parent $eco.FullName) '_backups'
        if (-not (Test-Path $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }
        $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
        Copy-Item $eco.FullName (Join-Path $bakDir "$($eco.Name).$stamp.bak") -Force
        Write-Host "Found hermes-mesh in $($eco.FullName) (backup saved to $bakDir)." -ForegroundColor Gray
    }
}

# 4. Resolve script/interpreter and re-register hermes-mesh pinned to Tailscale IP + PYTHONUTF8=1
$execScript  = if ($pm2Info -and $pm2Info.exec -and (Test-Path $pm2Info.exec)) { $pm2Info.exec } else { Join-Path $HermesDir 'companion.py' }
$interpreter = if ($pm2Info -and $pm2Info.interpreter -and (Test-Path $pm2Info.interpreter)) { $pm2Info.interpreter } else { 'python' }
$workDir     = if ($pm2Info -and $pm2Info.cwd -and (Test-Path $pm2Info.cwd)) { $pm2Info.cwd } else { $HermesDir }

$baseArgs = @()
if ($pm2Info -and $pm2Info.args) {
    $skipNext = $false
    foreach ($a in @($pm2Info.args)) {
        if ($skipNext) { $skipNext = $false; continue }
        if ($a -eq '--host' -or $a -eq '--port') { $skipNext = $true; continue }
        if ($a -like '--host=*' -or $a -like '--port=*') { continue }
        $baseArgs += [string]$a
    }
}
$finalArgs = @($baseArgs + @('--host', $TailscaleIp, '--port', "$Port"))

$env:PYTHONUTF8       = '1'
$env:PYTHONIOENCODING = 'utf-8'

& pm2 delete hermes-mesh 2>$null | Out-Null
& pm2 start $execScript --name hermes-mesh --interpreter $interpreter --cwd $workDir -- $finalArgs | Out-Null
& pm2 save --force | Out-Null
Start-Sleep -Seconds 2

# 5. Verify live PM2 state, Tailscale socket listener, and fresh Pairing JSON
$verifyJson = (& pm2 jlist 2>$null | Out-String) | & node -e $nodeInspect
Write-Host "`n--- Updated PM2 Config ---" -ForegroundColor Green
$verifyJson

$listener = Get-NetTCPConnection -LocalAddress $TailscaleIp -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    Write-Host "Socket Check   : PASS ($TailscaleIp`:$Port PID $($listener.OwningProcess))" -ForegroundColor Green
} else {
    Write-Host "Socket Check   : FAIL (no listener on $TailscaleIp`:$Port — check pm2 logs hermes-mesh)" -ForegroundColor Red
}

$tail       = Get-Content -Path $OutLog -Tail 25 -ErrorAction SilentlyContinue
$consoleHit = $tail | Select-String -Pattern 'Console:\s*(http://127\.0\.0\.1:\d+/)' | Select-Object -Last 1
$jsonHit    = $tail | Where-Object { $_ -match '\{"v":\d+,"did":"[^"]+"' } | Select-Object -Last 1

$consoleUrl  = if ($consoleHit) { $consoleHit.Matches[0].Groups[1].Value } else { $null }
$pairingJson = if ($jsonHit)    { ($jsonHit -replace '^.*?(\{"v":.*\}\s*)$', '$1').Trim() } else { $null }

if ($consoleUrl)  { Write-Host "Console QR URL : $consoleUrl" -ForegroundColor White }
if ($pairingJson) {
    Write-Host "Pairing JSON   : $pairingJson" -ForegroundColor Yellow
    Set-Clipboard -Value $pairingJson
    Write-Host "Copied Tailscale Pairing JSON to clipboard." -ForegroundColor Cyan
}

if ($OpenBrowser -and $consoleUrl) {
    Start-Process $consoleUrl
}