[CmdletBinding()]
param(
    [string]$RepoRoot   = 'C:\dev\aroha\aroha-matrix',
    [string]$BaseUrl    = 'http://127.0.0.1:8080',
    [string]$FastApiUrl = 'http://127.0.0.1:8000',
    [switch]$SkipCommit
)

$ErrorActionPreference = 'Stop'
Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$bakDir    = Join-Path $RepoRoot '_backups'
$logDir    = Join-Path $RepoRoot 'logs'
if (-not (Test-Path $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'

# ==============================================================================
# 1. Fix LivingStateRuntime.js ESM "exports is not defined" error
# ==============================================================================
Write-Host "`n[1/4] Checking dist\v35\package.json vs LivingStateRuntime.js..." -ForegroundColor Cyan
$v35Pkg = Join-Path $RepoRoot 'dist\v35\package.json'
$v35Js  = Join-Path $RepoRoot 'dist\v35\living_state\LivingStateRuntime.js'

if ((Test-Path $v35Pkg) -and (Test-Path $v35Js)) {
    $pkgText = [System.IO.File]::ReadAllText($v35Pkg)
    $jsText  = [System.IO.File]::ReadAllText($v35Js)
    if (($pkgText -match '"type"\s*:\s*"module"') -and ($jsText -match '\bexports\b')) {
        Copy-Item $v35Pkg (Join-Path $bakDir "dist_v35_package.json.$stamp.bak") -Force
        $fixedPkg = [regex]::Replace($pkgText, '"type"\s*:\s*"module"', '"type": "commonjs"')
        [System.IO.File]::WriteAllText($v35Pkg, $fixedPkg, $utf8NoBom)
        Write-Host "  Patched dist\v35\package.json -> `"type`": `"commonjs`"" -ForegroundColor Green
        & pm2 restart aroha-matrix-app | Out-Null
        Start-Sleep -Seconds 2
    } else {
        Write-Host "  No ESM/CJS mismatch detected in dist\v35." -ForegroundColor DarkGray
    }
} else {
    Write-Host "  Skipped: dist\v35\package.json or LivingStateRuntime.js not found." -ForegroundColor Yellow
}

# ==============================================================================
# 2. Inspect & Fix FastAPI OPTIONS /api/midi-note 400 CORS Preflight
# ==============================================================================
Write-Host "`n[2/4] Checking FastAPI CORS configuration for /api/midi-note..." -ForegroundColor Cyan
$pyMatches = Get-ChildItem -Path $RepoRoot -Recurse -File -Filter '*.py' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '\\(venv|\.venv|_backups|node_modules)\\' } |
    Select-String -Pattern '/api/midi-note' -List

$fastApiFile = if ($pyMatches) { $pyMatches[0].Path } else { $null }
if ($fastApiFile) {
    Write-Host "  Found /api/midi-note in: $fastApiFile" -ForegroundColor Gray
    $pyText = [System.IO.File]::ReadAllText($fastApiFile)

    if ($pyText -match 'CORSMiddleware') {
        $patchedPy = $pyText
        $changed   = $false

        if ($patchedPy -notmatch 'allow_methods\s*=\s*\[\s*["'']\*["'']\s*\]') {
            $patchedPy = [regex]::Replace($patchedPy, 'allow_methods\s*=\s*\[[^\]]*\]', 'allow_methods=["*"]')
            $changed   = $true
        }
        if ($patchedPy -notmatch 'allow_headers\s*=\s*\[\s*["'']\*["'']\s*\]') {
            $patchedPy = [regex]::Replace($patchedPy, 'allow_headers\s*=\s*\[[^\]]*\]', 'allow_headers=["*"]')
            $changed   = $true
        }
        if ($patchedPy -notmatch 'allow_origins\s*=\s*\[\s*["'']\*["'']\s*\]' -and $patchedPy -notmatch '127\.0\.0\.1:8080') {
            $patchedPy = [regex]::Replace($patchedPy, 'allow_origins\s*=\s*\[', 'allow_origins=["http://127.0.0.1:8080", "http://localhost:8080", ')
            $changed   = $true
        }

        if ($changed) {
            Copy-Item $fastApiFile (Join-Path $bakDir ("{0}.{1}.bak" -f (Split-Path -Leaf $fastApiFile), $stamp)) -Force
            [System.IO.File]::WriteAllText($fastApiFile, $patchedPy, $utf8NoBom)
            $pyExe = Join-Path $RepoRoot 'venv\Scripts\python.exe'
            if (-not (Test-Path $pyExe)) { $pyExe = 'python' }
            & $pyExe -m py_compile $fastApiFile
            if ($LASTEXITCODE -ne 0) { throw "Python syntax check failed on $fastApiFile" }
            Write-Host "  Patched CORSMiddleware and verified syntax." -ForegroundColor Green
            & pm2 restart aroha-fastapi | Out-Null
            Start-Sleep -Seconds 2
        } else {
            Write-Host "  CORSMiddleware already allows 127.0.0.1:8080 / wildcard methods & headers." -ForegroundColor DarkGray
        }
    } else {
        Write-Host "  WARNING: CORSMiddleware not found in $fastApiFile; check app entry file manually." -ForegroundColor Yellow
    }

    # Live OPTIONS preflight probe
    try {
        $optResp = Invoke-WebRequest -Uri "$FastApiUrl/api/midi-note" -Method Options -Headers @{
            'Origin'                         = $BaseUrl
            'Access-Control-Request-Method'  = 'POST'
            'Access-Control-Request-Headers' = 'content-type'
        } -UseBasicParsing -TimeoutSec 4
        Write-Host "  OPTIONS /api/midi-note -> HTTP $($optResp.StatusCode)" -ForegroundColor Green
    } catch {
        Write-Host "  OPTIONS /api/midi-note probe failed: $($_.Exception.Message)" -ForegroundColor Red
    }
} else {
    Write-Host "  Skipped: No .py file defining /api/midi-note found." -ForegroundColor Yellow
}

# ==============================================================================
# 3. Run Local Health Check + Gate 3 (chladni_live_webgl2.spec.mjs)
# ==============================================================================
Write-Host "`n[3/4] Running Test-ArohaLocalHealth.ps1 and Gate 3..." -ForegroundColor Cyan
powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot 'scripts\Test-ArohaLocalHealth.ps1')
if ($LASTEXITCODE -ne 0) { throw "Local health check failed." }

$env:AROHA_BASE_URL = $BaseUrl
$env:BASE_URL       = $BaseUrl
$logFile = Join-Path $logDir "gate3_chladni_$stamp.log"

npx playwright test tests/chladni_live_webgl2.spec.mjs --reporter=list 2>&1 | Tee-Object -FilePath $logFile
$gate3Exit = $LASTEXITCODE

Write-Host "`n--- Parsed Diff / Failure Markers ---" -ForegroundColor Cyan
Select-String -Path $logFile -Pattern 'AROHA:PIXEL-DIFF|AROHA:MODE-DIFF|failed|passed' | ForEach-Object { $_.Line }
Write-Host "Gate 3 Exit Code: $gate3Exit | Log: $logFile" -ForegroundColor $(if ($gate3Exit -eq 0) { 'Green' } else { 'Red' })

# ==============================================================================
# 4. Review Diff, Stage, and Commit (only if Gate 3 passed)
# ==============================================================================
Write-Host "`n[4/4] Git diff & commit check..." -ForegroundColor Cyan
git diff public/chladni_live.html

if ($gate3Exit -ne 0) {
    Write-Host "`nGate 3 failed. Skipping git commit so you can inspect $logFile." -ForegroundColor Red
    exit $gate3Exit
}

if ($SkipCommit) {
    Write-Host "`n-SkipCommit set. Everything passed." -ForegroundColor Green
    exit 0
}

git add public/chladni_live.html scripts/Test-ArohaLocalHealth.ps1 scripts/Clean-ArohaBackups.ps1 scripts/Run-ArohaAllFixesAndGate3.ps1
if ($fastApiFile) {
    $relPy = $fastApiFile.Substring($RepoRoot.Length + 1)
    if (git ls-files --error-unmatch $relPy 2>$null) { git add $relPy }
}

git status -s
git commit -m "fix(aroha): verify local stack, clean public backups, fix CORS/ESM, pass Gate 3"
Write-Host "`nAll 4 steps completed and committed." -ForegroundColor Green