[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [string]$BackupDir = "",
    [string]$BaseUrl = "https://starmaps13.com",
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
$reportPath = Join-Path $logDir ("aroha_v35_unified_sweep_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".txt")
$out = New-Object System.Collections.Generic.List[string]

function Log-Line {
    param([string]$Text = "", [ConsoleColor]$Color = [ConsoleColor]::Gray)
    $out.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

# Chain Verify-ArohaV35ConstitutionalInvariants.ps1 into Verify-ArohaV35Chain.ps1
$verifyChainPath = Join-Path $RepoRoot "scripts\Verify-ArohaV35Chain.ps1"
if (Test-Path $verifyChainPath) {
    if ($BackupDir) {
        Copy-Item -Path $verifyChainPath -Destination (Join-Path $BackupDir "Verify-ArohaV35Chain.ps1") -Force -ErrorAction SilentlyContinue
    }
    $chainRaw = [System.IO.File]::ReadAllText($verifyChainPath, [System.Text.Encoding]::UTF8)
    if ($chainRaw -notmatch "Verify-ArohaV35ConstitutionalInvariants\.ps1") {
        $linesToAdd = @(
            '',
            'Write-Host ""',
            'Write-Host "=== Constitutional Invariants & TelemetryBridge Suite ==="',
            '$constInvScript = Join-Path $PSScriptRoot "Verify-ArohaV35ConstitutionalInvariants.ps1"',
            'if (Test-Path $constInvScript) {',
            '    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $constInvScript',
            '    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
            '}'
        ) -join "`r`n"
        if ($chainRaw -match '(?m)^\s*exit\s+0\s*$') {
            $updated = [regex]::Replace($chainRaw, '(?m)^\s*exit\s+0\s*$', ($linesToAdd.TrimStart("`r", "`n") + "`r`nexit 0"), 1)
        } else {
            $updated = $chainRaw.TrimEnd() + "`r`n" + $linesToAdd + "`r`n"
        }
        [System.IO.File]::WriteAllText($verifyChainPath, $updated, $utf8NoBom)
        Log-Line "[OK] Chained Verify-ArohaV35ConstitutionalInvariants.ps1 into Verify-ArohaV35Chain.ps1." ([ConsoleColor]::Green)
    }
}

# Relocate unreferenced geometry modules & archive .bak snapshots
$geoDest = Join-Path $RepoRoot "src\geometry"
foreach ($gm in @("EvenTriCircle.ts", "TrinalGeometryModes.ts")) {
    $srcGm = Join-Path $RepoRoot ("src\verification\" + $gm)
    if (Test-Path $srcGm) {
        $stem = [System.IO.Path]::GetFileNameWithoutExtension($gm)
        $refs = Get-ChildItem -Path $RepoRoot -Recurse -Include *.ts,*.tsx,*.js,*.mjs,*.cjs,*.html -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notlike "*\node_modules\*" -and $_.FullName -notlike "*\.git\*" -and $_.FullName -notlike "*\logs\*" -and $_.Name -ne $gm } |
            Select-String -Pattern $stem
        if (-not $refs) {
            New-Item -ItemType Directory -Path $geoDest -Force | Out-Null
            Move-Item -Path $srcGm -Destination (Join-Path $geoDest $gm) -Force
            Log-Line ("Moved src\verification\" + $gm + " -> src\geometry\" + $gm) ([ConsoleColor]::Green)
        }
    }
}

$bakFiles = Get-ChildItem -Path (Join-Path $RepoRoot "public") -Filter "*.bak_*" -File -ErrorAction SilentlyContinue
if ($bakFiles) {
    $archDir = Join-Path $logDir "archive_bak"
    New-Item -ItemType Directory -Path $archDir -Force | Out-Null
    foreach ($bf in $bakFiles) {
        Move-Item -Path $bf.FullName -Destination (Join-Path $archDir $bf.Name) -Force
        Log-Line ("Archived public\" + $bf.Name + " -> logs\archive_bak\" + $bf.Name) ([ConsoleColor]::Green)
    }
}

# Run Verification Gates
Log-Line "`n=== 1. SANITIZER (-Strict) ===" ([ConsoleColor]::Cyan)
(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoRoot "scripts\Sanitize-ArohaV35Sources.ps1") -Strict 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
$sanExit = $LASTEXITCODE

Log-Line "`n=== 2. LOCAL TSC (--noEmit) ===" ([ConsoleColor]::Cyan)
(& (Join-Path $RepoRoot "node_modules\.bin\tsc.cmd") --noEmit 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
$tscExit = $LASTEXITCODE

Log-Line "`n=== 3. VERIFY-AROHAV35CHAIN.PS1 ===" ([ConsoleColor]::Cyan)
(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyChainPath 2>&1) | ForEach-Object { Log-Line ("  " + $_) }
$chainExit = $LASTEXITCODE

if ($sanExit -ne 0 -or $tscExit -ne 0 -or $chainExit -ne 0) {
    Log-Line ("[FAIL] Gate failed (san=$sanExit, tsc=$tscExit, chain=$chainExit)." ) ([ConsoleColor]::Red)
    if ($BackupDir -and (Test-Path $BackupDir)) {
        Get-ChildItem -Path $BackupDir -Recurse -File | ForEach-Object {
            $rel = $_.FullName.Substring($BackupDir.Length).TrimStart('\')
            Copy-Item -Path $_.FullName -Destination (Join-Path $RepoRoot $rel) -Force
            Log-Line ("  Restored backup: " + $rel) ([ConsoleColor]::Yellow)
        }
    }
    [System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
    exit 1
}

# Dump docs\DISCREPANCY_AUDIT.md, docs\MISPLACED_FILES_TRIAGE.md & Layer 5/6 summary
Log-Line "`n=== 4. AUDIT DOCS & LAYER 5/6 SUMMARY ===" ([ConsoleColor]::Cyan)
foreach ($docRel in @("docs\DISCREPANCY_AUDIT.md", "docs\MISPLACED_FILES_TRIAGE.md")) {
    $df = Join-Path $RepoRoot $docRel
    Log-Line ("--- " + $docRel + " ---") ([ConsoleColor]::Yellow)
    if (Test-Path $df) {
        [System.IO.File]::ReadAllLines($df, [System.Text.Encoding]::UTF8) | ForEach-Object { Log-Line ("  " + $_) }
    } else {
        Log-Line "  [MISSING]"
    }
}

Get-ChildItem -Path $RepoRoot -Recurse -Include *.py -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notlike "*\node_modules\*" -and $_.FullName -notlike "*\.git\*" -and $_.FullName -notlike "*\.venv\*" } |
    ForEach-Object {
        $relPy = $_.FullName.Substring($RepoRoot.Length).TrimStart('\')
        Log-Line ("  [PY] " + $relPy)
    }

# Production Smoke Test on starmaps13.com
Log-Line ("`n=== 5. PRODUCTION ROUTE SMOKE TEST (" + $BaseUrl + ") ===") ([ConsoleColor]::Cyan)
foreach ($route in @("/", "/checkin", "/workstation", "/journey", "/onboarding")) {
    $u = $BaseUrl.TrimEnd('/') + $route
    try {
        $r = Invoke-WebRequest -Uri $u -Method Get -UseBasicParsing -TimeoutSec 15 -MaximumRedirection 5
        Log-Line ("  [OK]   " + $route.PadRight(14) + " -> HTTP " + [int]$r.StatusCode + " | " + $r.Headers["Content-Type"]) ([ConsoleColor]::Green)
    } catch {
        Log-Line ("  [FAIL] " + $route.PadRight(14) + " -> " + $_.Exception.Message) ([ConsoleColor]::Red)
    }
}

Log-Line "`n=== 6. GIT STATUS ===" ([ConsoleColor]::Cyan)
(& git status -sb 2>&1) | ForEach-Object { Log-Line ("  " + $_) }

[System.IO.File]::WriteAllText($reportPath, ($out -join "`r`n"), $utf8NoBom)
Write-Host ("`nSaved unified sweep report (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green
if ($CopyToClipboard) {
    try { Set-Clipboard -Value ($out -join "`r`n"); Write-Host "Copied report to clipboard." -ForegroundColor Green } catch {}
}