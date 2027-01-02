param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $RepoRoot)) { throw "Repo not found at $RepoRoot" }
Set-Location $RepoRoot

$failures = New-Object System.Collections.Generic.List[string]
$strictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
$utf8NoBom  = New-Object System.Text.UTF8Encoding($false)

function Test-TcpPort {
  param([string]$TargetHost, [int]$TargetPort)
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect($TargetHost, $TargetPort, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(400, $false)) { $client.EndConnect($iar); return $true }
    return $false
  } catch { return $false } finally { $client.Close() }
}

Write-Host "=== [1/3] Checking file existence and UTF-8 no-BOM ===" -ForegroundColor Cyan
$files = @(
  'public\aroha_sound_object.html',
  'public\js\aroha-sound-object-engine.js',
  'public\js\aroha-tinylev-serial.js',
  'firmware\tinylev_aroha_serial\tinylev_aroha_serial.ino',
  'scripts\verify-aroha-sound-object-playwright.mjs',
  'scripts\Verify-ArohaSoundObject.ps1'
)
foreach ($rel in $files) {
  $full = Join-Path $RepoRoot $rel
  if (-not (Test-Path $full)) { Write-Host "MISSING: $rel" -ForegroundColor Red; $failures.Add("Missing: $rel"); continue }
  $b = [System.IO.File]::ReadAllBytes($full)
  $bom8  = ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
  $bom16 = ($b.Length -ge 2 -and (($b[0] -eq 0xFF -and $b[1] -eq 0xFE) -or ($b[0] -eq 0xFE -and $b[1] -eq 0xFF)))
  $okUtf8 = $true; try { [void]$strictUtf8.GetString($b) } catch { $okUtf8 = $false }
  if ($bom8 -or $bom16 -or -not $okUtf8 -or $b.Length -eq 0) {
    Write-Host ("FAIL: {0} (bom8={1}, bom16={2}, validUtf8={3})" -f $rel, $bom8, $bom16, $okUtf8) -ForegroundColor Red
    $failures.Add("Encoding failed: $rel")
  } else {
    Write-Host ("PASS: {0} ({1} bytes, UTF-8 no-BOM)" -f $rel, $b.Length) -ForegroundColor Green
  }
}

Write-Host "=== [2/3] Checking local HTTP 200 on http://127.0.0.1:$Port ===" -ForegroundColor Cyan
$tempProc = $null; $tempJs = $null
try {
  if (-not (Test-TcpPort -TargetHost '127.0.0.1' -TargetPort $Port)) {
    $tempJs = Join-Path $env:TEMP ("aroha-obj-static-{0}.cjs" -f $PID)
    $srv = @(
      "const http=require('http'),fs=require('fs'),path=require('path');",
      "const root=path.resolve(process.argv[2]),port=Number(process.argv[3]);",
      "const m={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8'};",
      "http.createServer((req,res)=>{const r=((req.url||'/').split('?')[0]).replace(/^\/+/,'')||'index.html';",
      "const p=path.resolve(root,r);if(!p.startsWith(root)||!fs.existsSync(p)||fs.statSync(p).isDirectory()){res.writeHead(404);res.end();return;}",
      "res.writeHead(200,{'Content-Type':m[path.extname(p).toLowerCase()]||'application/octet-stream'});fs.createReadStream(p).pipe(res);}).listen(port,'127.0.0.1');"
    )
    [System.IO.File]::WriteAllText($tempJs, ($srv -join "`n"), $utf8NoBom)
    $tempProc = Start-Process -FilePath 'node' -ArgumentList @($tempJs, (Join-Path $RepoRoot 'public'), "$Port") -PassThru -NoNewWindow
    $ready = $false
    for ($i = 0; $i -lt 25; $i++) { if (Test-TcpPort -TargetHost '127.0.0.1' -TargetPort $Port) { $ready = $true; break }; Start-Sleep -Milliseconds 150 }
    if (-not $ready) { throw "Temp server failed on port $Port" }
  }

  foreach ($route in @('/aroha_sound_object.html', '/js/aroha-sound-object-engine.js', '/js/aroha-tinylev-serial.js')) {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port$route" -UseBasicParsing -TimeoutSec 10
    if ($resp.StatusCode -eq 200) { Write-Host ("PASS: HTTP 200 {0}" -f $route) -ForegroundColor Green }
    else { Write-Host ("FAIL: HTTP {0} {1}" -f $resp.StatusCode, $route) -ForegroundColor Red; $failures.Add("HTTP failed: $route") }
  }

  Write-Host "=== [3/3] Running Playwright WebGL2, Chord, OBJ & TinyLev Serial Gate ===" -ForegroundColor Cyan
  & node (Join-Path $RepoRoot 'scripts\verify-aroha-sound-object-playwright.mjs') "http://127.0.0.1:$Port/aroha_sound_object.html"
  if ($LASTEXITCODE -ne 0) { Write-Host "FAIL: Playwright exited $LASTEXITCODE" -ForegroundColor Red; $failures.Add("Playwright failed") }
  else { Write-Host "PASS: WebGL2, triad sculpting, OBJ export, and TinyLev packet framing verified." -ForegroundColor Green }
} finally {
  if ($tempProc -and -not $tempProc.HasExited) { Stop-Process -Id $tempProc.Id -Force -ErrorAction SilentlyContinue }
  if ($tempJs -and (Test-Path $tempJs)) { Remove-Item $tempJs -Force -ErrorAction SilentlyContinue }
}

if ($failures.Count -gt 0) { $failures | ForEach-Object { Write-Host " - $_" -ForegroundColor Red }; exit 1 }
Write-Host "ALL CHECKS PASSED." -ForegroundColor Green
exit 0