param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

function Test-LocalPort {
  param([int]$P)
  $c = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $c.BeginConnect('127.0.0.1', $P, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(300, $false)) { $c.EndConnect($iar); return $true }
    return $false
  } catch { return $false } finally { $c.Close() }
}

Write-Host "=== AROHA Studio Session Launcher ===" -ForegroundColor Cyan

# 1. Detect running local server (prefer 3013 if active, else $Port)
$ActivePort = $Port
if (Test-LocalPort -P 3013) {
  $ActivePort = 3013
  Write-Host "Detected active AROHA server on http://127.0.0.1:3013" -ForegroundColor Green
} elseif (Test-LocalPort -P $Port) {
  Write-Host "Detected active local server on http://127.0.0.1:$Port" -ForegroundColor Green
} else {
  Write-Host "Starting local static server for .\public on http://127.0.0.1:$Port ..." -ForegroundColor Yellow
  $srvFile = Join-Path $env:TEMP 'aroha-studio-static-server.cjs'
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $srvLines = @(
    "const http=require('http'),fs=require('fs'),path=require('path');",
    "const root=path.resolve(process.argv[2]),port=Number(process.argv[3]);",
    "const m={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.mjs':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8'};",
    "http.createServer((req,res)=>{const r=((req.url||'/').split('?')[0]).replace(/^\/+/,'')||'index.html';",
    "const p=path.resolve(root,r);if(!p.startsWith(root)||!fs.existsSync(p)||fs.statSync(p).isDirectory()){res.writeHead(404);res.end('Not Found');return;}",
    "res.writeHead(200,{'Content-Type':m[path.extname(p).toLowerCase()]||'application/octet-stream'});fs.createReadStream(p).pipe(res);}).listen(port,'127.0.0.1');"
  )
  [System.IO.File]::WriteAllText($srvFile, ($srvLines -join "`n"), $utf8NoBom)
  $proc = Start-Process -FilePath 'node' -ArgumentList @($srvFile, (Join-Path $RepoRoot 'public'), "$Port") -PassThru -WindowStyle Minimized
  Write-Host ("Started static server PID={0} on port {1}" -f $proc.Id, $Port) -ForegroundColor Green
  Start-Sleep -Milliseconds 600
}

# 2. Report detected Arduino / USB-UART COM ports
$comPorts = @(Get-CimInstance Win32_PnPEntity -Filter "Name LIKE '%(COM%'" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
if ($comPorts.Count -gt 0) {
  Write-Host "Detected Serial / TinyLev COM ports:" -ForegroundColor Cyan
  $comPorts | ForEach-Object { Write-Host "  - $_" -ForegroundColor Green }
} else {
  Write-Host "No USB-Serial COM ports detected (TinyLev offline; MIDI + 3D Sculptor still ready)." -ForegroundColor DarkGray
}

# 3. Launch Chrome or Edge (Web MIDI + Web Serial require Chromium over localhost)
$browserCandidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$browser = $browserCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$urlObj = "http://127.0.0.1:$ActivePort/aroha_sound_object.html"
$urlJrn = "http://127.0.0.1:$ActivePort/aroha_journey.html"

if ($browser) {
  Write-Host "Opening Chromium with dual-tab BroadcastChannel sync:" -ForegroundColor Cyan
  Write-Host "  1) $urlObj"
  Write-Host "  2) $urlJrn"
  Start-Process -FilePath $browser -ArgumentList @($urlObj, $urlJrn)
} else {
  Write-Host "Chrome/Edge path not found; opening URLs in default browser." -ForegroundColor Yellow
  Start-Process $urlObj
  Start-Process $urlJrn
}