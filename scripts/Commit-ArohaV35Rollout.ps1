[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [string]$CommitMessage = "feat(v35): align checkpoint invariants and wire Layer 1-6 telemetry bridge",
    [switch]$DryRun,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$reportPath = Join-Path $logDir ("aroha_v35_git_push_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".txt")
$out = New-Object System.Collections.Generic.List[string]

function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

Log-Line ("AROHA v35 GITIGNORE, PRE-COMMIT GATES & PUSH - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)

# 1. Ensure dist/ and temporary verification folders are in .gitignore (UTF-8 no BOM)
Log-Line "`n=== 1. VERIFY .GITIGNORE RULES ===" ([ConsoleColor]::Cyan)
$gitignorePath = Join-Path $RepoRoot ".gitignore"
$ignoreLines = New-Object System.Collections.Generic.List[string]

if (Test-Path $gitignorePath) {
    $existing = [System.IO.File]::ReadAllLines($gitignorePath, [System.Text.Encoding]::UTF8)
    foreach ($line in $existing) {
        $ignoreLines.Add($line)
    }
}

$requiredIgnores = @("dist/", ".tmp_v35_verify_*/")
$gitignoreUpdated = $false

foreach ($pattern in $requiredIgnores) {
    $bare = $pattern.TrimEnd('/')
    $alreadyPresent = $false
    foreach ($l in $ignoreLines) {
        $trimmed = $l.Trim()
        if ($trimmed -eq $pattern -or $trimmed -eq $bare -or $trimmed -eq ("/" + $pattern) -or $trimmed -eq ("/" + $bare)) {
            $alreadyPresent = $true
            break
        }
    }
    if (-not $alreadyPresent) {
        $ignoreLines.Add($pattern)
        $gitignoreUpdated = $true
        Log-Line ("  Added to .gitignore: " + $pattern) ([ConsoleColor]::Green)
    } else {
        Log-Line ("  Already ignored:     " + $pattern)
    }
}

if ($gitignoreUpdated -or -not (Test-Path $gitignorePath)) {
    [System.IO.File]::WriteAllText($gitignorePath, (($ignoreLines -join "`r`n") + "`r`n"), $utf8NoBom)
    Log-Line "  Saved .gitignore (UTF-8 without BOM)." ([ConsoleColor]::Green)
}

# Untrack dist/ from Git index if any build files were previously tracked
$trackedDist = (& git ls-files dist 2>$null)
if ($trackedDist) {
    Log-Line "  Removing tracked dist/ files from Git index (--cached)..." ([ConsoleColor]::Yellow)
    (& git rm -r --cached dist 2>&1) | ForEach-Object { Log-Line ("    " + $_) }
}

# 2. Run AROHA v35 Pre-Commit & Runtime Syntax Gates
Log-Line "`n=== 2. RUN AROHA v35 PRE-COMMIT & SYNTAX GATES ===" ([ConsoleColor]::Cyan)

$sanitizeScript = Join-Path $RepoRoot "scripts\Sanitize-ArohaV35Sources.ps1"
if (Test-Path $sanitizeScript) {
    $sanMeta = Get-Command $sanitizeScript -ErrorAction SilentlyContinue
    $hasStrict = ($sanMeta -and $sanMeta.Parameters.ContainsKey("Strict"))
    if ($hasStrict) {
        (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sanitizeScript -Strict 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
    } else {
        (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sanitizeScript 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
    }
    if ($LASTEXITCODE -ne 0) {
        Log-Line ("[FAIL] Sanitize-ArohaV35Sources.ps1 failed (exit $LASTEXITCODE).") ([ConsoleColor]::Red)
        exit 1
    }
} else {
    Log-Line "[FAIL] Missing scripts\Sanitize-ArohaV35Sources.ps1" ([ConsoleColor]::Red)
    exit 1
}

$localTsc = Join-Path $RepoRoot "node_modules\.bin\tsc.cmd"
if (-not (Test-Path $localTsc)) {
    Log-Line "[FAIL] Local TypeScript compiler missing at .\node_modules\.bin\tsc.cmd" ([ConsoleColor]::Red)
    exit 1
}
(& $localTsc --noEmit 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
if ($LASTEXITCODE -ne 0) {
    Log-Line ("[FAIL] Local tsc.cmd --noEmit failed (exit $LASTEXITCODE).") ([ConsoleColor]::Red)
    exit 1
}
Log-Line "  [OK] Local tsc.cmd --noEmit passed." ([ConsoleColor]::Green)

$verifyChain = Join-Path $RepoRoot "scripts\Verify-ArohaV35Chain.ps1"
if (-not (Test-Path $verifyChain)) {
    Log-Line "[FAIL] Missing scripts\Verify-ArohaV35Chain.ps1" ([ConsoleColor]::Red)
    exit 1
}
(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyChain 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
if ($LASTEXITCODE -ne 0) {
    Log-Line ("[FAIL] Verify-ArohaV35Chain.ps1 failed (exit $LASTEXITCODE).") ([ConsoleColor]::Red)
    exit 1
}

$serverCjs = Join-Path $RepoRoot "server.cjs"
if ((Test-Path $serverCjs) -and (Get-Command node -ErrorAction SilentlyContinue)) {
    (& node --check $serverCjs 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
    if ($LASTEXITCODE -ne 0) {
        Log-Line "[FAIL] node --check server.cjs failed." ([ConsoleColor]::Red)
        exit 1
    }
    Log-Line "  [OK] node --check server.cjs passed." ([ConsoleColor]::Green)
}

$wsRelayPy = Join-Path $RepoRoot "ws_relay.py"
if ((Test-Path $wsRelayPy) -and (Get-Command python -ErrorAction SilentlyContinue)) {
    (& python -m py_compile $wsRelayPy 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
    if ($LASTEXITCODE -ne 0) {
        Log-Line "[FAIL] python -m py_compile ws_relay.py failed." ([ConsoleColor]::Red)
        exit 1
    }
    Log-Line "  [OK] python -m py_compile ws_relay.py passed." ([ConsoleColor]::Green)
}

# 3. Stage Aligned AROHA v35 Files (Layers 1-7)
Log-Line "`n=== 3. STAGE ALIGNED AROHA v35 ARTIFACTS ===" ([ConsoleColor]::Cyan)
$stagePaths = @(
    ".gitignore",
    "AROHA_CONSTITUTION.md",
    "AROHA_v35_Blueprint.md",
    "src/verification",
    "src/accountability",
    "src/geometry",
    "server.cjs",
    "ws_relay.py",
    "public/checkin.html",
    "scripts/Sanitize-ArohaV35Sources.ps1",
    "scripts/Verify-ArohaV35Chain.ps1",
    "scripts/Verify-ArohaV35ConstitutionalInvariants.ps1",
    "scripts/Prune-ArohaLogs.ps1"
)

foreach ($sp in $stagePaths) {
    $fullSp = Join-Path $RepoRoot $sp
    if (Test-Path $fullSp) {
        & git add -A -- $sp
    }
}

$stagedFiles = (& git diff --cached --name-only 2>&1)
if (-not $stagedFiles) {
    Log-Line "  No staged changes to commit (repository already up to date for AROHA v35 files)." ([ConsoleColor]::Yellow)
} else {
    Log-Line "Staged files:" ([ConsoleColor]::Green)
    $stagedFiles | ForEach-Object { Log-Line ("  + " + $_.ToString()) }
    (& git diff --cached --stat 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }

    if ($DryRun) {
        Log-Line "`n[DRY-RUN] Skipping git commit and git push." ([ConsoleColor]::Yellow)
    } else {
        Log-Line "`n=== 4. COMMIT & PUSH TO ORIGIN MAIN ===" ([ConsoleColor]::Cyan)
        (& git commit -m $CommitMessage 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }
        if ($LASTEXITCODE -ne 0) {
            Log-Line ("[FAIL] git commit failed (exit $LASTEXITCODE).") ([ConsoleColor]::Red)
            exit 1
        }

        (& git push origin main 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }
        if ($LASTEXITCODE -ne 0) {
            Log-Line ("[FAIL] git push origin main failed (exit $LASTEXITCODE).") ([ConsoleColor]::Red)
            exit 1
        }
        Log-Line "[PASS] Committed and pushed AROHA v35 updates to origin main." ([ConsoleColor]::Green)
    }
}

Log-Line "`n=== 5. FINAL GIT LOG & STATUS ===" ([ConsoleColor]::Cyan)
(& git log -n 3 --oneline 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }
(& git status -sb 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }

[System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
Write-Host ("`nSaved Git rollout report (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($out -join "`r`n")
        Write-Host "Copied report to clipboard." -ForegroundColor Green
    } catch {}
}