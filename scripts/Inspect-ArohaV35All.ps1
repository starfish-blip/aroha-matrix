[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [switch]$CopyToClipboard
)

Set-Location $RepoRoot

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$logDir = Join-Path $RepoRoot "logs"
if (-not (Test-Path $logDir)) {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$reportPath = Join-Path $logDir ("aroha_v35_full_audit_" + $timestamp + ".txt")

$buffer = New-Object System.Collections.Generic.List[string]

function Write-AuditLine {
    param(
        [string]$Text = "",
        [ConsoleColor]$Color = [ConsoleColor]::Gray
    )
    $buffer.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

function Write-AuditSection {
    param([string]$Title)
    Write-AuditLine ""
    Write-AuditLine ("=== " + $Title + " ===") ([ConsoleColor]::Cyan)
}

Write-AuditLine ("AROHA v35 FULL AUDIT SNAPSHOT - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)
Write-AuditLine ("Repo: " + $RepoRoot)

# 1. GIT STATUS, RECENT COMMITS & PRE-COMMIT HOOK
Write-AuditSection "1. GIT STATUS, RECENT COMMITS & PRE-COMMIT HOOK"
(& git status -sb 2>&1) | ForEach-Object { Write-AuditLine ("  " + $_.ToString()) }
Write-AuditLine "-- Recent Commits --" ([ConsoleColor]::Yellow)
(& git log -n 5 --oneline 2>&1) | ForEach-Object { Write-AuditLine ("  " + $_.ToString()) }

$hookPath = Join-Path (Join-Path $RepoRoot ".git") "hooks\pre-commit"
if (Test-Path $hookPath) {
    $hookInfo = Get-Item $hookPath
    Write-AuditLine ("Pre-commit hook: PRESENT (" + $hookInfo.Length + " bytes, modified " + $hookInfo.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss") + ")") ([ConsoleColor]::Green)
} else {
    Write-AuditLine "Pre-commit hook: MISSING (.git\hooks\pre-commit)" ([ConsoleColor]::Red)
}

# 2. FILE INVENTORY & HYGIENE SCAN
Write-AuditSection "2. FILE INVENTORY & HYGIENE SCAN (BOM / CONFLICTS / TS-SUPPRESSIONS / CONSOLE.LOG)"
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
        Write-AuditLine ("MISSING DIRECTORY: " + $dir) ([ConsoleColor]::Red)
    }
}

$docTargets = @(
    "AROHA_CONSTITUTION.md",
    "AROHA_v35_Blueprint.md",
    "scripts\Verify-ArohaV35Chain.ps1",
    "scripts\Sanitize-ArohaV35Sources.ps1"
)

foreach ($relDoc in $docTargets) {
    $fullDoc = Join-Path $RepoRoot $relDoc
    if (Test-Path $fullDoc) {
        $fi = Get-Item $fullDoc
        Write-AuditLine ("[OK]   " + $relDoc + " (" + $fi.Length + " bytes, " + $fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm") + ")")
    } else {
        Write-AuditLine ("[MISS] " + $relDoc) ([ConsoleColor]::Yellow)
    }
}

Write-AuditLine ""
Write-AuditLine "-- TypeScript Source Hygiene --" ([ConsoleColor]::Yellow)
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

    $statusText = if ($flags.Count -eq 0) { "CLEAN" } else { ($flags -join ", ") }
    $color = if ($flags.Count -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-AuditLine ("  " + $relPath + " | " + $lines.Count + " lines | " + $file.Length + " bytes | " + $statusText) $color
}

# 3. FULL LINE-NUMBERED TYPESCRIPT SOURCES
Write-AuditSection "3. FULL LINE-NUMBERED TYPESCRIPT SOURCES"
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
    Write-AuditLine ""
    Write-AuditLine ("--- FILE: " + $rel + " ---") ([ConsoleColor]::Yellow)
    if (Test-Path $full) {
        $lines = [System.IO.File]::ReadAllLines($full, [System.Text.Encoding]::UTF8)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            Write-AuditLine ("{0,4}: {1}" -f ($i + 1), $lines[$i])
        }
    } else {
        Write-AuditLine ("  [MISSING] " + $rel) ([ConsoleColor]::Red)
    }
}

foreach ($file in $tsFiles) {
    if (-not $dumpedSet.Contains($file.FullName)) {
        $rel = $file.FullName.Substring($RepoRoot.Length).TrimStart('\')
        Write-AuditLine ""
        Write-AuditLine ("--- EXTRA FILE: " + $rel + " ---") ([ConsoleColor]::Yellow)
        $lines = [System.IO.File]::ReadAllLines($file.FullName, [System.Text.Encoding]::UTF8)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            Write-AuditLine ("{0,4}: {1}" -f ($i + 1), $lines[$i])
        }
    }
}

# 4. CONSTITUTION & BLUEPRINT HEADING MAP
Write-AuditSection "4. CONSTITUTION & BLUEPRINT HEADINGS"
foreach ($mdRel in @("AROHA_CONSTITUTION.md", "AROHA_v35_Blueprint.md")) {
    $mdFull = Join-Path $RepoRoot $mdRel
    Write-AuditLine ("--- " + $mdRel + " ---") ([ConsoleColor]::Yellow)
    if (Test-Path $mdFull) {
        $mdLines = [System.IO.File]::ReadAllLines($mdFull, [System.Text.Encoding]::UTF8)
        Write-AuditLine ("  Total lines: " + $mdLines.Count)
        for ($i = 0; $i -lt $mdLines.Count; $i++) {
            if ($mdLines[$i] -match '^\s*#{1,3}\s+') {
                Write-AuditLine ("  L{0}: {1}" -f ($i + 1), $mdLines[$i])
            }
        }
    } else {
        Write-AuditLine ("  [MISSING] " + $mdRel) ([ConsoleColor]::Red)
    }
}

# 5. LOCAL TSC TYPE-CHECK
Write-AuditSection "5. LOCAL TYPESCRIPT CHECK (.\node_modules\.bin\tsc.cmd --noEmit)"
$localTsc = Join-Path $RepoRoot "node_modules\.bin\tsc.cmd"
if (Test-Path $localTsc) {
    $tscVer = (& $localTsc --version 2>&1) | Out-String
    Write-AuditLine ("Compiler: " + $tscVer.Trim())
    (& $localTsc --noEmit 2>&1) | ForEach-Object { Write-AuditLine ("  " + $_.ToString()) }
    $tscExit = $LASTEXITCODE
    $tscColor = if ($tscExit -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-AuditLine ("tsc exit code: " + $tscExit) $tscColor
} else {
    Write-AuditLine "MISSING: .\node_modules\.bin\tsc.cmd (do not fall back to npx tsc)" ([ConsoleColor]::Red)
}

# 6. VERIFY-AROHAV35CHAIN.PS1 EXECUTION
Write-AuditSection "6. END-TO-END CHAIN VERIFICATION (scripts\Verify-ArohaV35Chain.ps1)"
$verifyScript = Join-Path $RepoRoot "scripts\Verify-ArohaV35Chain.ps1"
if (Test-Path $verifyScript) {
    (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyScript 2>&1) | ForEach-Object {
        Write-AuditLine ("  " + $_.ToString())
    }
    $verifyExit = $LASTEXITCODE
    $vColor = if ($verifyExit -eq 0) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
    Write-AuditLine ("Verify-ArohaV35Chain.ps1 exit code: " + $verifyExit) $vColor
} else {
    Write-AuditLine "MISSING: scripts\Verify-ArohaV35Chain.ps1" ([ConsoleColor]::Red)
}

# 7. WRITE REPORT (UTF-8 NO BOM)
[System.IO.File]::WriteAllText($reportPath, ($buffer -join "`r`n"), $utf8NoBom)
Write-Host ""
Write-Host ("Full audit report saved (UTF-8 no BOM): " + $reportPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($buffer -join "`r`n")
        Write-Host "Report copied to clipboard." -ForegroundColor Green
    } catch {
        Write-Warning ("Could not copy to clipboard: " + $_.Exception.Message)
    }
}