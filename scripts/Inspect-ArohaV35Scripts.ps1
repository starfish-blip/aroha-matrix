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
$outPath = Join-Path $logDir ("aroha_v35_scripts_audit_" + $timestamp + ".txt")
$buffer = New-Object System.Collections.Generic.List[string]

function Write-Out {
    param(
        [string]$Text = "",
        [ConsoleColor]$Color = [ConsoleColor]::Gray
    )
    $buffer.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

Write-Out ("AROHA v35 HARNESS & AUDIT DOCS DUMP - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)

$targets = @(
    "scripts\Verify-ArohaV35Chain.ps1",
    "scripts\Sanitize-ArohaV35Sources.ps1",
    "docs\DISCREPANCY_AUDIT.md",
    "docs\MISPLACED_FILES_TRIAGE.md"
)

foreach ($relPath in $targets) {
    $fullPath = Join-Path $RepoRoot $relPath
    Write-Out ""
    Write-Out "================================================================" ([ConsoleColor]::Cyan)
    Write-Out ("FILE: " + $relPath) ([ConsoleColor]::Yellow)

    if (-not (Test-Path $fullPath)) {
        Write-Out ("STATUS: [MISSING] " + $fullPath) ([ConsoleColor]::Red)
        continue
    }

    $lines = [System.IO.File]::ReadAllLines($fullPath, [System.Text.Encoding]::UTF8)
    Write-Out ("Lines: " + $lines.Count + " | Bytes: " + (Get-Item $fullPath).Length)
    Write-Out "----------------------------------------------------------------" ([ConsoleColor]::DarkGray)

    for ($i = 0; $i -lt $lines.Count; $i++) {
        Write-Out ("{0,4}: {1}" -f ($i + 1), $lines[$i])
    }
}

[System.IO.File]::WriteAllText($outPath, ($buffer -join "`r`n"), $utf8NoBom)
Write-Host ""
Write-Host ("Saved harness & audit dump (UTF-8 no BOM): " + $outPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($buffer -join "`r`n")
        Write-Host "Copied dump to clipboard." -ForegroundColor Green
    } catch {
        Write-Warning ("Clipboard copy failed: " + $_.Exception.Message)
    }
}