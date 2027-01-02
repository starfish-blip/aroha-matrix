param(
  [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
  [int]$Port = 8080,
  [switch]$PatchSw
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
    if ($iar.AsyncWaitHandle.WaitOne(400, $false)) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch { return $false } finally { $client.Close() }
}

Write-Host "=== [1/4] Checking file existence and UTF-8 no-BOM ===" -ForegroundColor Cyan
$filesToCheck = @(
  'public\aroha_journey.html',
  'public\js\aroha-hopf-engine.js',
  'public\js\aroha-journey-chapters.js',
  'public\js\aroha-journey-store.js',
  'public\js\aroha-trail-buffer.js',
  'scripts\verify-aroha-journey-playwright.mjs',
  'scripts\Verify-ArohaJourney.ps1'
)
foreach ($rel in $filesToCheck) {
  $full = Join-Path $RepoRoot $rel
  if (-not (Test-Path $full)) {
    Write-Host "MISSING: $rel" -ForegroundColor Red
    $failures.Add("Missing file: $rel")
    continue
  }
  $bytes = [System.IO.File]::ReadAllBytes($full)
  $utf8Bom  = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
  $utf16Bom = ($bytes.Length -ge 2 -and (($bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) -or ($bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF)))
  $validUtf8 = $true
  try { [void]$strictUtf8.GetString($bytes) } catch { $validUtf8 = $false }
  if ($utf8Bom -or $utf16Bom -or -not $validUtf8 -or $bytes.Length -eq 0) {
    Write-Host ("FAIL: {0} (bytes={1}, utf8Bom={2}, utf16Bom={3}, validUtf8={4})" -f $rel, $bytes.Length, $utf8Bom, $utf16Bom, $validUtf8) -ForegroundColor Red
    $failures.Add("Encoding/BOM check failed: $rel")
  } else {
    Write-Host ("PASS: {0} ({1} bytes, UTF-8 no-BOM)" -f $rel, $bytes.Length) -ForegroundColor Green
  }
}

Write-Host "=== [2/4] Auditing Service Worker & Route Config ===" -ForegroundColor Cyan
$journeyAssets = @(
  '/aroha_journey.html',
  '/js/aroha-hopf-engine.js',
  '/js/aroha-journey-chapters.js',
  '/js/aroha-journey-store.js',
  '/js/aroha-trail-buffer.js'
)
$swCandidates = @((Join-Path $RepoRoot 'public\sw.js'), (Join-Path $RepoRoot 'sw.js'))
$swFile = $swCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($swFile) {
  $swText = [System.IO.File]::ReadAllText($swFile, $strictUtf8)
  $missingAssets = @($journeyAssets | Where-Object { $swText -notlike "*$_*" })
  if ($missingAssets.Count -eq 0) {
    Write-Host "PASS: All 5 journey assets already present in $swFile" -ForegroundColor Green
  } else {
    Write-Host ("INFO: {0} missing {1} assets: {2}" -f $swFile, $missingAssets.Count, ($missingAssets -join ', ')) -ForegroundColor Yellow
    if ($PatchSw) {
      $m = [regex]::Match($swText, '(\[(?:\s*["'']\/[^"'']*["'']\s*,?)+)')
      if ($m.Success) {
        $insert = ",`n  " + (($missingAssets | ForEach-Object { "'$_'" }) -join ",`n  ")
        $updated = $swText.Insert($m.Index + $m.Length, $insert)
        [System.IO.File]::WriteAllText($swFile, $updated, $utf8NoBom)
        Write-Host "PATCHED: Added missing journey assets to $swFile (bump cache name & review git diff before commit)." -ForegroundColor Green
      } else {
        Write-Host "WARN: Could not match precache array safely in $swFile; add manually." -ForegroundColor Yellow
      }
    } else {
      Write-Host "TIP: Re-run with -PatchSw to insert missing assets into $swFile." -ForegroundColor DarkGray
    }
  }
} else {
  Write-Host "INFO: No sw.js found under root or public\" -ForegroundColor DarkGray
}
if (Test-Path (Join-Path $RepoRoot 'vercel.json')) {
  Write-Host "INFO: vercel.json detected (verify /aroha_journey.html and /js/* rewrites before vercel --prod)." -ForegroundColor DarkGray
}

Write-Host "=== [3/4] Checking local HTTP 200 on http://127.0.0.1:$Port ===" -ForegroundColor Cyan
$tempServerProc = $null
$tempServerScript = $null
try {
  if (-not (Test-TcpPort -TargetHost '127.0.0.1' -TargetPort $Port)) {
    Write-Host "Starting temporary Node static server for .\public on port $Port..." -ForegroundColor Yellow
    $tempServerScript = Join-Path $env:TEMP ("aroha-static-{0}.cjs" -f $PID)
    $serverLines = @(
      "const http = require('http');",
      "const fs = require('fs');",
      "const path = require('path');",
      "const root = path.resolve(process.argv[2]);",
      "const port = Number(process.argv[3]);",
      "const mime = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.mjs':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8' };",
      "http.createServer((req, res) => {",
      "  const reqPath = (req.url || '/').split('?')[0];",
      "  const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');",
      "  const filePath = path.resolve(root, rel);",
      "  if (!filePath.startsWith(root) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) { res.writeHead(404); res.end('Not Found'); return; }",
      "  const ext = path.extname(filePath).toLowerCase();",
      "  res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });",
      "  fs.createReadStream(filePath).pipe(res);",
      "}).listen(port, '127.0.0.1');"
    )
    [System.IO.File]::WriteAllText($tempServerScript, ($serverLines -join "`n"), $utf8NoBom)
    $publicDir = Join-Path $RepoRoot 'public'
    $tempServerProc = Start-Process -FilePath 'node' -ArgumentList @($tempServerScript, $publicDir, "$Port") -PassThru -NoNewWindow
    $ready = $false
    for ($i = 0; $i -lt 25; $i++) {
      if (Test-TcpPort -TargetHost '127.0.0.1' -TargetPort $Port) { $ready = $true; break }
      Start-Sleep -Milliseconds 150
    }
    if (-not $ready) { throw "Temporary static server failed to listen on port $Port" }
  }

  foreach ($route in $journeyAssets) {
    $targetUrl = "http://127.0.0.1:$Port$route"
    try {
      $resp = Invoke-WebRequest -Uri $targetUrl -UseBasicParsing -TimeoutSec 10
      if ($resp.StatusCode -eq 200) {
        Write-Host ("PASS: HTTP 200 {0} ({1} bytes)" -f $route, $resp.RawContentLength) -ForegroundColor Green
      } else {
        Write-Host ("FAIL: HTTP {0} {1}" -f $resp.StatusCode, $route) -ForegroundColor Red
        $failures.Add("Non-200 HTTP status for $route : $($resp.StatusCode)")
      }
    } catch {
      Write-Host ("FAIL: {0} -> {1}" -f $route, $_.Exception.Message) -ForegroundColor Red
      $failures.Add("HTTP request failed for $route")
    }
  }

  Write-Host "=== [4/4] Running Playwright WebGL2, FBO, Pixel & UI Gate ===" -ForegroundColor Cyan
  $pwScript = Join-Path $RepoRoot 'scripts\verify-aroha-journey-playwright.mjs'
  & node $pwScript "http://127.0.0.1:$Port/aroha_journey.html"
  if ($LASTEXITCODE -ne 0) {
    Write-Host "FAIL: Playwright verification exited with code $LASTEXITCODE" -ForegroundColor Red
    $failures.Add("Playwright WebGL2/UI verification failed (exit $LASTEXITCODE)")
  } else {
    Write-Host "PASS: WebGL2, FBO trail, non-black pixels, orbit drag, lens/mode switches passed." -ForegroundColor Green
  }
} finally {
  if ($tempServerProc -and -not $tempServerProc.HasExited) {
    Stop-Process -Id $tempServerProc.Id -Force -ErrorAction SilentlyContinue
  }
  if ($tempServerScript -and (Test-Path $tempServerScript)) {
    Remove-Item $tempServerScript -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "=== Verification Summary ===" -ForegroundColor Cyan
if ($failures.Count -gt 0) {
  $failures | ForEach-Object { Write-Host " - $_" -ForegroundColor Red }
  exit 1
}
Write-Host "ALL CHECKS PASSED." -ForegroundColor Green
exit 0