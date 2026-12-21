[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [int]$DaysToKeepLogs = 7,
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
if (-not (Test-Path $logDir)) {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$reportPath = Join-Path $logDir ("aroha_v35_master_sweep_" + $timestamp + ".txt")
$buffer = New-Object System.Collections.Generic.List[string]
$summary = New-Object System.Collections.Generic.List[string]

function Write-Line {
    param(
        [string]$Text = "",
        [ConsoleColor]$Color = [ConsoleColor]::Gray
    )
    $buffer.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

function Write-Section {
    param([string]$Title)
    Write-Line ""
    Write-Line ("=== " + $Title + " ===") ([ConsoleColor]::Cyan)
}

function Write-NumberedFile {
    param(
        [string]$FullPath,
        [string]$Label
    )
    Write-Line ""
    Write-Line ("--- FILE: " + $Label + " ---") ([ConsoleColor]::Yellow)
    if (Test-Path $FullPath) {
        $lines = [System.IO.File]::ReadAllLines($FullPath, [System.Text.Encoding]::UTF8)
        Write-Line ("Lines: " + $lines.Count + " | Bytes: " + (Get-Item $FullPath).Length)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            Write-Line ("{0,4}: {1}" -f ($i + 1), $lines[$i])
        }
    } else {
        Write-Line ("  [MISSING] " + $Label) ([ConsoleColor]::Red)
    }
}

Write-Line ("AROHA v35 MASTER SWEEP - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)
Write-Line ("Repo: " + $RepoRoot)

# 1. SANITIZE SOURCES
Write-Section "1. SOURCE SANITIZATION (scripts\Sanitize-ArohaV35Sources.ps1 -RemoveConsoleLog)"
$sanitizeScript = Join-Path $RepoRoot "scripts\Sanitize-ArohaV35Sources.ps1"
if (Test-Path $sanitizeScript) {
    (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sanitizeScript -RemoveConsoleLog 2>&1) | ForEach-Object {
        Write-Line ("  " + $_.ToString())
    }
    $sanitizeExit = $LASTEXITCODE
    $sColor = if ($sanitizeExit -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-Line ("Sanitize exit code: " + $sanitizeExit) $sColor
    $summary.Add(("Sanitize-ArohaV35Sources : exit " + $sanitizeExit))
    Write-Line "-- Post-Sanitize Git Diff Stat --" ([ConsoleColor]::Yellow)
    $diffStat = (& git diff --stat 2>&1)
    if ($diffStat) {
        $diffStat | ForEach-Object { Write-Line ("  " + $_.ToString()) }
    } else {
        Write-Line "  (no working tree changes)"
    }
} else {
    Write-Line "MISSING: scripts\Sanitize-ArohaV35Sources.ps1" ([ConsoleColor]::Yellow)
    $summary.Add("Sanitize-ArohaV35Sources : MISSING")
}

# 2. PRUNE LOGS
Write-Section ("2. LOG PRUNING (scripts\Prune-ArohaLogs.ps1 -DaysToKeep " + $DaysToKeepLogs + " -Force)")
$pruneScript = Join-Path $RepoRoot "scripts\Prune-ArohaLogs.ps1"
if (Test-Path $pruneScript) {
    (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $pruneScript -DaysToKeep $DaysToKeepLogs -Force 2>&1) | ForEach-Object {
        Write-Line ("  " + $_.ToString())
    }
    $pruneExit = $LASTEXITCODE
    $pColor = if ($pruneExit -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-Line ("Prune exit code: " + $pruneExit) $pColor
    $summary.Add(("Prune-ArohaLogs          : exit " + $pruneExit))
} else {
    Write-Line "MISSING: scripts\Prune-ArohaLogs.ps1" ([ConsoleColor]::Yellow)
    $summary.Add("Prune-ArohaLogs          : MISSING")
}

# 3. GIT STATE & PRE-COMMIT HOOK
Write-Section "3. GIT STATE & PRE-COMMIT HOOK"
(& git status -sb 2>&1) | ForEach-Object { Write-Line ("  " + $_.ToString()) }
Write-Line "-- Recent Commits --" ([ConsoleColor]::Yellow)
(& git log -n 5 --oneline 2>&1) | ForEach-Object { Write-Line ("  " + $_.ToString()) }

$hookPath = Join-Path $RepoRoot ".git\hooks\pre-commit"
Write-NumberedFile -FullPath $hookPath -Label ".git\hooks\pre-commit"
if (Test-Path $hookPath) {
    $summary.Add("Pre-commit Hook          : PRESENT")
} else {
    $summary.Add("Pre-commit Hook          : MISSING")
}

# 4. GOVERNANCE DOCUMENTS (FULL TEXT)
Write-Section "4. GOVERNANCE DOCUMENTS (FULL TEXT)"
foreach ($docRel in @("AROHA_CONSTITUTION.md", "AROHA_v35_Blueprint.md")) {
    $docFull = Join-Path $RepoRoot $docRel
    Write-NumberedFile -FullPath $docFull -Label $docRel
    $docStatus = if (Test-Path $docFull) { "PRESENT" } else { "MISSING" }
    $summary.Add(($docRel.PadRight(24) + " : " + $docStatus))
}

# 5. TYPESCRIPT HYGIENE SCAN & FULL SOURCES
Write-Section "5. TYPESCRIPT HYGIENE SCAN (src\verification & src\accountability)"
$targetDirs = @(
    (Join-Path $RepoRoot "src\verification"),
    (Join-Path $RepoRoot "src\accountability")
)

$tsFiles = New-Object System.Collections.Generic.List[System.IO.FileInfo]
foreach ($dir in $targetDirs) {
    if (Test-Path $dir) {
        Get-ChildItem -Path $dir -Filter "*.ts" -File | Sort-Object Name | ForEach-Object {
            $tsFiles.Add($_)
        }
    } else {
        Write-Line ("MISSING DIRECTORY: " + $dir) ([ConsoleColor]::Red)
    }
}

$hygieneFailures = 0
foreach ($file in $tsFiles) {
    $relPath = $file.FullName.Substring($RepoRoot.Length).TrimStart('\')
    $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
    $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    $lines = [System.IO.File]::ReadAllLines($file.FullName, [System.Text.Encoding]::UTF8)

    $conflicts = @($lines | Select-String -Pattern '^(<{7}|={7}|>{7})').Count
    $tsSuppress = @($lines | Select-String -Pattern '@ts-(ignore|nocheck|expect-error)').Count
    $consoleLog = @($lines | Select-String -Pattern '\bconsole\.log\s*\(').Count

    $flags = @()
    if ($hasBom) { $flags += "UTF8-BOM" }
    if ($conflicts -gt 0) { $flags += ("CONFLICTS:" + $conflicts) }
    if ($tsSuppress -gt 0) { $flags += ("TS-SUPPRESS:" + $tsSuppress) }
    if ($consoleLog -gt 0) { $flags += ("CONSOLE.LOG:" + $consoleLog) }

    if ($flags.Count -gt 0) { $hygieneFailures++ }
    $statusText = if ($flags.Count -eq 0) { "CLEAN" } else { ($flags -join ", ") }
    $hColor = if ($flags.Count -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-Line ("  " + $relPath + " | " + $lines.Count + " lines | " + $file.Length + " bytes | " + $statusText) $hColor
}
$summary.Add(("TS Source Hygiene        : " + $(if ($hygieneFailures -eq 0) { "CLEAN" } else { "$hygieneFailures file(s) flagged" })))

Write-Section "6. FULL LINE-NUMBERED TYPESCRIPT SOURCES"
$orderedRelPaths = @(
    "src\verification\EvidenceAuthenticator.ts",
    "src\verification\ExternalCheckpoint.ts",
    "src\accountability\PunaChangeRecord.ts",
    "src\accountability\PunaAccountabilityLedger.ts",
    "src\accountability\PunaStateTransitionGuard.ts"
)

$dumpedSet = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
foreach ($rel in $orderedRelPaths) {
    $full = Join-Path $RepoRoot $rel
    [void]$dumpedSet.Add($full)
    Write-NumberedFile -FullPath $full -Label $rel
}

foreach ($file in $tsFiles) {
    if (-not $dumpedSet.Contains($file.FullName)) {
        $rel = $file.FullName.Substring($RepoRoot.Length).TrimStart('\')
        Write-NumberedFile -FullPath $file.FullName -Label ("EXTRA: " + $rel)
    }
}

# 7. STATIC INVARIANT PRE-CHECK (PATTERN-LEVEL ONLY)
Write-Section "7. STATIC INVARIANT PRE-CHECK (PATTERN-LEVEL)"
$checks = @(
    @{ Name = "ExternalCheckpoint calls authenticate()"; File = "src\verification\ExternalCheckpoint.ts"; Pattern = "authenticate\s*\(" },
    @{ Name = "ExternalCheckpoint defines APPROVED/REJECTED/QUARANTINED"; File = "src\verification\ExternalCheckpoint.ts"; Pattern = "QUARANTINED" },
    @{ Name = "ExternalCheckpoint checks stale evidence"; File = "src\verification\ExternalCheckpoint.ts"; Pattern = "(stale|maxAge|expired)" },
    @{ Name = "PunaAccountabilityLedger uses JSONL / hash chain"; File = "src\accountability\PunaAccountabilityLedger.ts"; Pattern = "(jsonl|previousHash|prevHash|sha256)" },
    @{ Name = "PunaStateTransitionGuard enforces degraded threshold"; File = "src\accountability\PunaStateTransitionGuard.ts"; Pattern = "(degraded|consecutive|circuit|tripped|threshold)" },
    @{ Name = "PunaChangeRecord covers commit and rollback"; File = "src\accountability\PunaChangeRecord.ts"; Pattern = "(commit|rollback|ROLLED_BACK|COMMITTED)" }
)

$staticMisses = 0
foreach ($chk in $checks) {
    $p = Join-Path $RepoRoot $chk.File
    if (-not (Test-Path $p)) {
        Write-Line ("  [MISS-FILE] " + $chk.Name + " (" + $chk.File + ")") ([ConsoleColor]::Red)
        $staticMisses++
        continue
    }
    $raw = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8)
    if ($raw -match $chk.Pattern) {
        Write-Line ("  [MATCH]     " + $chk.Name) ([ConsoleColor]::Green)
    } else {
        Write-Line ("  [NO-MATCH]  " + $chk.Name + " (pattern: " + $chk.Pattern + ")") ([ConsoleColor]::Red)
        $staticMisses++
    }
}
$summary.Add(("Static Invariant Checks  : " + ($checks.Count - $staticMisses) + "/" + $checks.Count + " matched"))

# 8. LOCAL TSC CHECK
Write-Section "8. LOCAL TYPESCRIPT CHECK (.\node_modules\.bin\tsc.cmd --noEmit)"
$localTsc = Join-Path $RepoRoot "node_modules\.bin\tsc.cmd"
if (Test-Path $localTsc) {
    $tscVer = (& $localTsc --version 2>&1) | Out-String
    Write-Line ("Compiler: " + $tscVer.Trim())
    (& $localTsc --noEmit 2>&1) | ForEach-Object { Write-Line ("  " + $_.ToString()) }
    $tscExit = $LASTEXITCODE
    $tscColor = if ($tscExit -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-Line ("tsc exit code: " + $tscExit) $tscColor
    $summary.Add(("Local tsc --noEmit       : exit " + $tscExit))
} else {
    Write-Line "MISSING: .\node_modules\.bin\tsc.cmd (do not fall back to npx tsc)" ([ConsoleColor]::Red)
    $summary.Add("Local tsc --noEmit       : MISSING")
}

# 9. END-TO-END CHAIN VERIFICATION
Write-Section "9. END-TO-END CHAIN VERIFICATION (scripts\Verify-ArohaV35Chain.ps1)"
$verifyScript = Join-Path $RepoRoot "scripts\Verify-ArohaV35Chain.ps1"
if (Test-Path $verifyScript) {
    (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyScript 2>&1) | ForEach-Object {
        Write-Line ("  " + $_.ToString())
    }
    $verifyExit = $LASTEXITCODE
    $vColor = if ($verifyExit -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-Line ("Verify-ArohaV35Chain.ps1 exit code: " + $verifyExit) $vColor
    $summary.Add(("Verify-ArohaV35Chain     : exit " + $verifyExit))
} else {
    Write-Line "MISSING: scripts\Verify-ArohaV35Chain.ps1" ([ConsoleColor]::Red)
    $summary.Add("Verify-ArohaV35Chain     : MISSING")
}

$pipelineScript = Join-Path $RepoRoot "scripts\Run-ArohaV35Pipeline.ps1"
Write-Line ("Run-ArohaV35Pipeline.ps1 : " + $(if (Test-Path $pipelineScript) { "PRESENT" } else { "MISSING" }))

# 10. SUMMARY MATRIX
Write-Section "10. EXECUTION SUMMARY"
foreach ($item in $summary) {
    Write-Line ("  " + $item) ([ConsoleColor]::White)
}

# WRITE REPORT (UTF-8 NO BOM)
[System.IO.File]::WriteAllText($reportPath, ($buffer -join "`r`n"), $utf8NoBom)
Write-Host ""
Write-Host ("Master sweep report saved (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($buffer -join "`r`n")
        Write-Host "Full report copied to clipboard. Paste it into chat for the line-by-line semantic audit." -ForegroundColor Green
    } catch {
        Write-Warning ("Could not copy to clipboard: " + $_.Exception.Message)
    }
}