#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$RepoPath = "$(Split-Path -Parent $PSScriptRoot)",
    [string]$LiveBaseUrl = "https://starmaps13.com",
    [int]$ExpressPort = 3013,
    [int]$FastApiPort = 8000,
    [switch]$RunPlaywright
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $RepoPath

foreach ($p in @("/", "/manifest.webmanifest", "/sw.js", "/public/chladni_live.html")) {
    $u = "$($LiveBaseUrl.TrimEnd('/'))$p"
    $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 10
    Write-Host "[PASS] $u -> HTTP $($r.StatusCode) ($($r.RawContentLength) bytes)" -ForegroundColor Green
}

$fa = Invoke-RestMethod -Uri "http://127.0.0.1:$FastApiPort/health" -TimeoutSec 3
Write-Host "[PASS] FastAPI :$FastApiPort -> $($fa | ConvertTo-Json -Compress)" -ForegroundColor Green

$conn = Get-NetTCPConnection -LocalPort $ExpressPort -State Listen -ErrorAction SilentlyContinue
if (-not $conn) {
    $pkgPath = Join-Path $RepoPath "package.json"
    if (Test-Path $pkgPath) {
        $pkg = Get-Content $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($pkg.scripts -and $pkg.scripts.PSObject.Properties.Name -contains "start") {
            Write-Host "[INFO] Starting npm start for port $ExpressPort..." -ForegroundColor Yellow
            Start-Process -FilePath "npm" -ArgumentList "start" -WorkingDirectory $RepoPath -WindowStyle Minimized
            Start-Sleep -Seconds 3
            $conn = Get-NetTCPConnection -LocalPort $ExpressPort -State Listen -ErrorAction SilentlyContinue
        }
    }
}

if ($conn) {
    Write-Host "[PASS] Port $ExpressPort listening (PID $($conn[0].OwningProcess))." -ForegroundColor Green
}
else {
    Write-Host "[WARN] Port $ExpressPort still not listening." -ForegroundColor Yellow
}

if ($RunPlaywright) {
    npx playwright test tests/T4-01_maramataka_ubo_verify.spec.mjs tests/T5-03_chladni_live_hud_verify.spec.mjs
}