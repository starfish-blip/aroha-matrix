$ErrorActionPreference = 'Stop'
Set-Location 'C:\dev\aroha\aroha-matrix'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

function Write-Step {
    param([string]$Message, [string]$Level = 'INFO')
    $ts = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK')
    Write-Host "[$ts] [$Level] $Message"
}

# A. Run Playwright headless drawer verification against live port 8080
Write-Step "Running Playwright E2E check against http://127.0.0.1:8080/chladni_live.html..."
& node (Join-Path $PWD 'scripts\verify-chladni-v35-drawer.mjs')
if ($LASTEXITCODE -ne 0) {
    throw "Playwright Chladni v35 drawer verification failed ($LASTEXITCODE)."
}

# B. Run live HTTP + JSONL ledger chain verification on port 8080
$liveVerifyPath = Join-Path $PWD 'scripts\Verify-ArohaV35LivePort3013.ps1'
if (Test-Path $liveVerifyPath) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $liveVerifyPath
    if ($LASTEXITCODE -ne 0) {
        throw "Live port 8080 endpoint verification failed ($LASTEXITCODE)."
    }
}

# C. Run full Priorities 1-8 chain verification and Strict Sanitization
$chainPath = Join-Path $PWD 'scripts\Verify-ArohaV35Chain.ps1'
if (Test-Path $chainPath) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $chainPath
    if ($LASTEXITCODE -ne 0) {
        throw "Verify-ArohaV35Chain.ps1 failed ($LASTEXITCODE)."
    }
}

$sanitizePath = Join-Path $PWD 'scripts\Sanitize-ArohaV35Sources.ps1'
if (Test-Path $sanitizePath) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $sanitizePath -Strict
    if ($LASTEXITCODE -ne 0) {
        throw "Sanitize-ArohaV35Sources.ps1 -Strict failed ($LASTEXITCODE)."
    }
}

# D. Run repository pre-push checks if present
$prePushPath = Join-Path $PWD 'scripts\Invoke-ArohaPrePush.ps1'
if (Test-Path $prePushPath) {
    Write-Step "Running Invoke-ArohaPrePush.ps1 -SkipPush..."
    & powershell -NoProfile -ExecutionPolicy Bypass -File $prePushPath -SkipPush
    if ($LASTEXITCODE -ne 0) {
        throw "Invoke-ArohaPrePush.ps1 -SkipPush failed ($LASTEXITCODE)."
    }
}

# E. Commit final verification updates and push main to origin
& git add scripts/Verify-ArohaV35LivePort3013.ps1 scripts/verify-chladni-v35-drawer.mjs scripts/Verify-And-Push-ArohaV35.ps1
$staged = & git diff --cached --name-only
if (-not [string]::IsNullOrWhiteSpace(($staged -join ''))) {
    $msgFile = Join-Path $env:TEMP ("aroha_commit_e2e_push_" + [Guid]::NewGuid().ToString("N") + ".txt")
    $commitMsg = @"
test(aroha-v35): add Playwright E2E drawer check and align live verification to port 8080

- Add scripts/verify-chladni-v35-drawer.mjs validating Alt+G drawer, calibration, and governance gates
- Align scripts/Verify-ArohaV35LivePort3013.ps1 to active gateway port 8080
"@
    try {
        [System.IO.File]::WriteAllText($msgFile, $commitMsg, $utf8NoBom)
        & git commit -F $msgFile
        if ($LASTEXITCODE -ne 0) { throw "git commit failed ($LASTEXITCODE)." }
    }
    finally {
        if (Test-Path $msgFile) {
            Remove-Item -Path $msgFile -Force -ErrorAction SilentlyContinue
        }
    }
}

Write-Step "Pushing main to origin..."
& git push origin main
if ($LASTEXITCODE -ne 0) {
    throw "git push origin main failed ($LASTEXITCODE)."
}

Write-Step "AROHA v35 Priorities 1-8 verified end-to-end and pushed to origin/main." "OK"
& git log -3 --oneline