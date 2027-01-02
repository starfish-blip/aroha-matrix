param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Test-TcpPort {
  param([string]$H, [int]$P)
  $c = New-Object System.Net.Sockets.TcpClient
  try { $iar = $c.BeginConnect($H, $P, $null, $null); if ($iar.AsyncWaitHandle.WaitOne(350, $false)) { $c.EndConnect($iar); return $true }; return $false }
  catch { return $false } finally { $c.Close() }
}

$tempProc = $null; $tempJs = $null
try {
  if (-not (Test-TcpPort -H '127.0.0.1' -P $Port)) {
    $tempJs = Join-Path $env:TEMP ("aroha-offline-srv-{0}.cjs" -f $PID)
    $srv = @(
      "const http=require('http'),fs=require('fs'),path=require('path');",
      "const root=path.resolve(process.argv[2]),port=Number(process.argv[3]);",
      "const m={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8'};",
      "http.createServer((req,res)=>{const r=((req.url||'/').split('?')[0]).replace(/^\/+/,'')||'index.html';",
      "const p=path.resolve(root,r);if(!p.startsWith(root)||!fs.existsSync(p)||fs.statSync(p).isDirectory()){res.writeHead(404);res.end();return;}",
      "res.writeHead(200,{'Content-Type':m[path.extname(p).toLowerCase()]||'application/octet-stream'});fs.createReadStream(p).pipe(res);}).listen(port,'127.0.0.1');"
    )
    [System.IO.File]::WriteAllText($tempJs, ($srv -join "`n"), $utf8NoBom)
    $tempProc = Start-Process -FilePath 'node' -ArgumentList @($tempJs, (Join-Path $RepoRoot 'public'), "$Port") -PassThru -NoNewWindow
    for ($i = 0; $i -lt 25; $i++) { if (Test-TcpPort -H '127.0.0.1' -P $Port) { break }; Start-Sleep -Milliseconds 150 }
  }
  & node (Join-Path $RepoRoot 'scripts\verify-aroha-offline-pwa-playwright.mjs') "http://127.0.0.1:$Port"
  if ($LASTEXITCODE -ne 0) { throw "Offline PWA Playwright verification failed (exit $LASTEXITCODE)" }
  Write-Host "PASS: True offline Service Worker + WebGL2 + Reel Recorder verified." -ForegroundColor Green
} finally {
  if ($tempProc -and -not $tempProc.HasExited) { Stop-Process -Id $tempProc.Id -Force -ErrorAction SilentlyContinue }
  if ($tempJs -and (Test-Path $tempJs)) { Remove-Item $tempJs -Force -ErrorAction SilentlyContinue }
}