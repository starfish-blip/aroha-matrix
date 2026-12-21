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
$outPath = Join-Path $logDir ("aroha_v35_governance_dump_" + $timestamp + ".txt")
$buffer = New-Object System.Collections.Generic.List[string]

function Write-Out {
    param(
        [string]$Text = "",
        [ConsoleColor]$Color = [ConsoleColor]::Gray
    )
    $buffer.Add($Text)
    Write-Host $Text -ForegroundColor $Color
}

Write-Out ("AROHA v35 GOVERNANCE & HOOK DUMP - " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")) ([ConsoleColor]::Green)
Write-Out ("Repo: " + $RepoRoot)
Write-Out ("HEAD: " + ((& git rev-parse --short HEAD 2>&1) -join " "))

$targets = @(
    "AROHA_CONSTITUTION.md",
    "AROHA_v35_Blueprint.md",
    ".git\hooks\pre-commit"
)

foreach ($relPath in $targets) {
    $fullPath = Join-Path $RepoRoot $relPath
    Write-Out ""
    Write-Out ("================================================================") ([ConsoleColor]::Cyan)
    Write-Out ("FILE: " + $relPath) ([ConsoleColor]::Yellow)

    if (-not (Test-Path $fullPath)) {
        Write-Out ("STATUS: [MISSING] " + $fullPath) ([ConsoleColor]::Red)
        continue
    }

    $fi = Get-Item $fullPath
    $bytes = [System.IO.File]::ReadAllBytes($fullPath)
    $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    $bomText = if ($hasBom) { "UTF8-BOM (FLAGGED)" } else { "UTF8-NO-BOM" }
    $hash = (Get-FileHash -Path $fullPath -Algorithm SHA256).Hash
    $lines = [System.IO.File]::ReadAllLines($fullPath, [System.Text.Encoding]::UTF8)

    $rawText = [System.IO.File]::ReadAllText($fullPath, [System.Text.Encoding]::UTF8)
    $crlfCount = ([regex]::Matches($rawText, "`r`n")).Count
    $lfTotal = ([regex]::Matches($rawText, "`n")).Count
    $lineEndings = if ($crlfCount -gt 0 -and $crlfCount -eq $lfTotal) {
        "CRLF"
    } elseif ($crlfCount -eq 0 -and $lfTotal -gt 0) {
        "LF"
    } elseif ($lfTotal -eq 0) {
        "SINGLE-LINE"
    } else {
        "MIXED (CRLF=$crlfCount, LF-only=$($lfTotal - $crlfCount))"
    }

    Write-Out ("META:   " + $lines.Count + " lines | " + $fi.Length + " bytes | " + $bomText + " | " + $lineEndings + " | Modified: " + $fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss"))
    Write-Out ("SHA256: " + $hash)
    Write-Out ("----------------------------------------------------------------") ([ConsoleColor]::DarkGray)

    for ($i = 0; $i -lt $lines.Count; $i++) {
        Write-Out ("{0,4}: {1}" -f ($i + 1), $lines[$i])
    }
}

Write-Out ""
Write-Out ("================================================================") ([ConsoleColor]::Cyan)
Write-Out "GIT STATUS (GOVERNANCE FILES)" ([ConsoleColor]::Yellow)
(& git status -sb AROHA_CONSTITUTION.md AROHA_v35_Blueprint.md 2>&1) | ForEach-Object {
    Write-Out ("  " + $_.ToString())
}

[System.IO.File]::WriteAllText($outPath, ($buffer -join "`r`n"), $utf8NoBom)
Write-Host ""
Write-Host ("Saved governance dump (UTF-8 no BOM): " + $outPath) -ForegroundColor Green

if ($CopyToClipboard) {
    try {
        Set-Clipboard -Value ($buffer -join "`r`n")
        Write-Host "Copied governance dump to clipboard." -ForegroundColor Green
    } catch {
        Write-Warning ("Clipboard copy failed: " + $_.Exception.Message)
    }
}