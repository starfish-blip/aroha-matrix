[CmdletBinding()]
param(
    [string]$RepoRoot = 'C:\dev\aroha\aroha-matrix',
    [string]$BaseUrl  = 'http://localhost:8080'
)

$ErrorActionPreference = 'Stop'
Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$swPath    = Join-Path $RepoRoot 'sw.js'
$bakDir    = Join-Path $RepoRoot '_backups'
if (-not (Test-Path $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }
$ts = Get-Date -Format 'yyyyMMdd_HHmmss'

function Invoke-Git {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$GitArgs)
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & git @GitArgs 2>&1 | ForEach-Object { "$_" }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($code -ne 0) {
        throw "git $($GitArgs -join ' ') failed with exit code $code."
    }
}

# 1. Evacuate root-level .bak files (e.g., sw.js.bak.20261230_222635) into _backups\
Get-ChildItem -Path $RepoRoot -File -Filter '*.bak*' -ErrorAction SilentlyContinue | ForEach-Object {
    $dest = Join-Path $bakDir $_.Name
    Move-Item -Path $_.FullName -Destination $dest -Force
    Write-Host "[BACKUP MOVED] $($_.Name) -> _backups\$($_.Name)" -ForegroundColor DarkGray
}

# 2. Save a snapshot of current conflicted sw.js before resolving
if (Test-Path $swPath) {
    $preBak = Join-Path $bakDir "sw.js.pre_resolve.$ts.bak"
    Copy-Item -Path $swPath -Destination $preBak -Force
    Write-Host "[BACKUP] Saved current sw.js -> _backups\sw.js.pre_resolve.$ts.bak" -ForegroundColor DarkGray
}

# 3. Reset sw.js to upstream origin/main (during rebase, --ours is upstream main)
$gitDir = (& git rev-parse --git-dir).Trim()
if (-not [System.IO.Path]::IsPathRooted($gitDir)) {
    $gitDir = Join-Path $RepoRoot $gitDir
}
$inRebase = (Test-Path (Join-Path $gitDir 'rebase-merge')) -or (Test-Path (Join-Path $gitDir 'rebase-apply'))

if ($inRebase) {
    Write-Host "[GIT] Active rebase detected -- taking upstream origin/main sw.js..." -ForegroundColor Cyan
    Invoke-Git checkout --ours -- sw.js
} else {
    Write-Host "[GIT] No active rebase -- syncing sw.js from origin/main..." -ForegroundColor Cyan
    Invoke-Git fetch origin
    Invoke-Git checkout origin/main -- sw.js
}

# 4. Re-apply cache version bump and Emergent Suite precache URLs onto upstream sw.js
$swRaw = [System.IO.File]::ReadAllText($swPath, [System.Text.Encoding]::UTF8)
$swMod = $swRaw

if ($swMod -match '([''"])([^''"]*?[-_])v3([''"])') {
    $swMod = [regex]::Replace($swMod, '([''"])([^''"]*?[-_])v3([''"])', '${1}${2}v4${3}')
    Write-Host "[SW] Bumped cache version v3 -> v4" -ForegroundColor Green
} elseif ($swMod -match '([''"])([^''"]*?[-_])v4([''"])') {
    $swMod = [regex]::Replace($swMod, '([''"])([^''"]*?[-_])v4([''"])', '${1}${2}v5${3}')
    Write-Host "[SW] Upstream already at v4; bumped cache version v4 -> v5" -ForegroundColor Green
} elseif ($swMod -match '([''"])([^''"]*?[-_])v(\d+)([''"])') {
    $swMod = [regex]::Replace($swMod, '([''"])([^''"]*?[-_])v(\d+)([''"])', {
        param($match)
        $nextVer = ([int]$match.Groups[3].Value) + 1
        "{0}{1}v{2}{3}" -f $match.Groups[1].Value, $match.Groups[2].Value, $nextVer, $match.Groups[4].Value
    }, 1)
    Write-Host "[SW] Incremented cache version token." -ForegroundColor Green
}

$newUrls = @(
    '/phonetic_emergent_wheels.html',
    '/chladni_emergent_stage.html',
    '/js/aroha-emergent-engine.js',
    '/js/aroha-mic-fft.js',
    '/js/aroha-midi-oxygen61.js',
    '/js/aroha-snapshot-store.js'
)

$missingUrls = @($newUrls | Where-Object { $swMod -notlike "*$_*" })
if ($missingUrls.Count -gt 0) {
    $injectBlock  = ($missingUrls | ForEach-Object { "  '$_'" }) -join ",`n"
    $arrayPattern = '(?s)((?:PRECACHE\w*|STATIC\w*|ASSETS\w*|urlsToCache|CACHE_URLS)\s*=\s*\[|cache\.addAll\s*\(\s*\[)(.*?)(\])'
    $m = [regex]::Match($swMod, $arrayPattern)
    if (-not $m.Success) {
        Write-Host "--- Top 40 lines of upstream sw.js ---" -ForegroundColor Yellow
        Get-Content $swPath -TotalCount 40
        throw "Could not auto-match precache array in upstream sw.js; inspect lines above."
    }
    $body = $m.Groups[2].Value.TrimEnd()
    $sep  = if ($body -match ',\s*$') { "`n" } elseif ($body.Length -eq 0) { "`n" } else { ",`n" }
    $replacement = $m.Groups[1].Value + $body + $sep + $injectBlock + "`n" + $m.Groups[3].Value
    $swMod = $swMod.Substring(0, $m.Index) + $replacement + $swMod.Substring($m.Index + $m.Length)
    Write-Host "[SW] Added $($missingUrls.Count) Emergent Suite assets to precache list." -ForegroundColor Green
} else {
    Write-Host "[SW] All 6 Emergent Suite assets already present in sw.js." -ForegroundColor DarkGray
}

if ($swMod -match '<<<<<<<|=======|>>>>>>>') {
    throw "Conflict markers still detected in sw.js -- aborting write."
}

[System.IO.File]::WriteAllText($swPath, $swMod, $utf8NoBom)

# 5. Validate JS syntax with Node
& node --check $swPath
if ($LASTEXITCODE -ne 0) { throw "node --check failed on resolved sw.js!" }
Write-Host "[OK] node --check passed on sw.js" -ForegroundColor Green

# 6. Stage sw.js, finish rebase non-interactively, and push main
Invoke-Git add -- sw.js

if ($inRebase) {
    Write-Host "[GIT] Continuing rebase..." -ForegroundColor Cyan
    Invoke-Git -c core.editor=true rebase --continue
    Write-Host "[GIT] Rebase finished cleanly." -ForegroundColor Green
} else {
    $diffCached = (& git diff --cached --name-only)
    if ($diffCached) {
        Invoke-Git commit -m "chore(sw): bump cache version and precache emergent suite assets"
    }
}

$branch = (& git rev-parse --abbrev-ref HEAD).Trim()
Write-Host "[PUSH] Pushing $branch to origin..." -ForegroundColor Cyan
Invoke-Git push origin $branch
Write-Host "[DONE] Pushed $branch to origin." -ForegroundColor Green

# 7. Probe local endpoints & print clean repo state
Write-Host "`n--- Local HTTP Verification ---" -ForegroundColor Cyan
foreach ($u in (@('/sw.js') + $newUrls)) {
    try {
        $r = Invoke-WebRequest -Uri "$BaseUrl$u" -UseBasicParsing -TimeoutSec 3
        Write-Host "[HTTP $($r.StatusCode)] $u" -ForegroundColor Green
    } catch {
        Write-Host "[HTTP WARN] $u -> $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

Write-Host "`n--- Git Status & Recent Commits ---" -ForegroundColor Cyan
& git status -sb
& git log -n 3 --oneline