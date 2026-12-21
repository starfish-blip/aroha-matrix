[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [switch]$SkipPush,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
$reportPath = Join-Path $logDir ("aroha_v35_commit_and_server_audit_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".txt")
$out = New-Object System.Collections.Generic.List[string]

function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

# 1. Surface latest unified sweep report if present
Log-Line "=== 1. LATEST UNIFIED SWEEP REPORT ===" ([ConsoleColor]::Cyan)
$latestSweep = Get-ChildItem -Path $logDir -Filter "aroha_v35_unified_sweep_*.txt" -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if ($latestSweep) {
    Log-Line ("Loaded: " + $latestSweep.FullName) ([ConsoleColor]::Green)
    [System.IO.File]::ReadAllLines($latestSweep.FullName, [System.Text.Encoding]::UTF8) | ForEach-Object {
        Log-Line ("  " + $_)
    }
} else {
    Log-Line "  No aroha_v35_unified_sweep_*.txt report found yet in logs\." ([ConsoleColor]::Yellow)
}

# 2. Run Pre-Commit Gates Explicitly Before Staging
Log-Line "`n=== 2. VERIFY SANITIZER, LOCAL TSC & FULL CHAIN ===" ([ConsoleColor]::Cyan)
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot "scripts\Sanitize-ArohaV35Sources.ps1") -Strict
if ($LASTEXITCODE -ne 0) {
    Log-Line "[FAIL] Sanitize-ArohaV35Sources.ps1 -Strict failed." ([ConsoleColor]::Red)
    exit 1
}

& (Join-Path $RepoRoot "node_modules\.bin\tsc.cmd") --noEmit
if ($LASTEXITCODE -ne 0) {
    Log-Line "[FAIL] Local tsc.cmd --noEmit failed." ([ConsoleColor]::Red)
    exit 1
}

(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot "scripts\Verify-ArohaV35Chain.ps1") 2>&1) | ForEach-Object {
    Log-Line ("  " + $_.ToString())
}
if ($LASTEXITCODE -ne 0) {
    Log-Line "[FAIL] Verify-ArohaV35Chain.ps1 failed." ([ConsoleColor]::Red)
    exit 1
}

# 3. Stage, Commit & Push Verified AROHA v35 Files
Log-Line "`n=== 3. STAGE, COMMIT & PUSH ALIGNED AROHA v35 FILES ===" ([ConsoleColor]::Cyan)
$stageTargets = @(
    "AROHA_CONSTITUTION.md",
    "AROHA_v35_Blueprint.md",
    "src/verification/EvidenceAuthenticator.ts",
    "src/verification/ExternalCheckpoint.ts",
    "src/verification/TelemetryCheckpointBridge.ts",
    "src/accountability/PunaChangeRecord.ts",
    "src/accountability/PunaAccountabilityLedger.ts",
    "src/accountability/PunaStateTransitionGuard.ts",
    "src/geometry",
    "scripts/Sanitize-ArohaV35Sources.ps1",
    "scripts/Verify-ArohaV35Chain.ps1",
    "scripts/Verify-ArohaV35ConstitutionalInvariants.ps1",
    "scripts/Prune-ArohaLogs.ps1"
)

foreach ($target in $stageTargets) {
    if (Test-Path (Join-Path $RepoRoot $target)) {
        & git add -- $target
    }
}

$stagedFiles = (& git diff --cached --name-only 2>&1)
if ($stagedFiles) {
    Log-Line "Staged files for commit:" ([ConsoleColor]::Green)
    $stagedFiles | ForEach-Object { Log-Line ("  + " + $_.ToString()) }

    (& git commit -m "feat(v35): enforce constitutional invariants and add TelemetryCheckpointBridge" 2>&1) | ForEach-Object {
        Log-Line ("  " + $_.ToString())
    }
    if ($LASTEXITCODE -ne 0) {
        Log-Line "[FAIL] git commit failed." ([ConsoleColor]::Red)
        exit 1
    }

    if (-not $SkipPush) {
        (& git push origin main 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }
        if ($LASTEXITCODE -ne 0) {
            Log-Line "[FAIL] git push origin main failed." ([ConsoleColor]::Red)
            exit 1
        }
    }
} else {
    Log-Line "  Working tree already clean for AROHA v35 target paths." ([ConsoleColor]::Yellow)
}

# 4. Inspect package.json, tsconfig.json & server.cjs for /api/checkpoint/telemetry Wiring
Log-Line "`n=== 4. INSPECT RUNTIME CONFIG (package.json, tsconfig.json, server.cjs) ===" ([ConsoleColor]::Cyan)
foreach ($cfg in @("package.json", "tsconfig.json", "server.cjs")) {
    $cfgPath = Join-Path $RepoRoot $cfg
    Log-Line ("--- FILE: " + $cfg + " ---") ([ConsoleColor]::Yellow)
    if (Test-Path $cfgPath) {
        $lines = [System.IO.File]::ReadAllLines($cfgPath, [System.Text.Encoding]::UTF8)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            Log-Line ("{0,4}: {1}" -f ($i + 1), $lines[$i])
        }
    } else {
        Log-Line ("  [MISSING] " + $cfg) ([ConsoleColor]::DarkYellow)
    }
}

Log-Line "`n=== 5. FINAL GIT STATUS ===" ([ConsoleColor]::Cyan)
(& git log -n 2 --oneline 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }
(& git status -sb 2>&1) | ForEach-Object { Log-Line ("  " + $_.ToString()) }

[System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
Write-Host ("`nSaved report (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green
if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($out -join "`r`n")
        Write-Host "Copied report to clipboard." -ForegroundColor Green
    } catch {}
}