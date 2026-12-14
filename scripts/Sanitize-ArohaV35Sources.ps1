[CmdletBinding()]
param(
    [switch]$RemoveConsoleLog
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = "C:\dev\aroha\aroha-matrix"
if (-not (Test-Path -Path $repoRoot -PathType Container)) {
    throw "Repository root not found: $repoRoot"
}

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

$targetDirs = @(
    (Join-Path $repoRoot "src\verification"),
    (Join-Path $repoRoot "src\accountability")
)

$bomStripped = New-Object System.Collections.Generic.List[string]
$consoleRemoved = New-Object System.Collections.Generic.List[object]
$findings = New-Object System.Collections.Generic.List[object]

$files = @()
foreach ($dir in $targetDirs) {
    if (Test-Path -Path $dir -PathType Container) {
        $files += Get-ChildItem -Path $dir -Recurse -File
    }
}
$files = @($files | Sort-Object FullName -Unique)

foreach ($file in $files) {
    $relPath = $file.FullName.Substring($repoRoot.Length).TrimStart("\")
    $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
    $modified = $false

    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        $strippedBytes = New-Object byte[] ($bytes.Length - 3)
        if ($strippedBytes.Length -gt 0) {
            [System.Array]::Copy($bytes, 3, $strippedBytes, 0, $strippedBytes.Length)
        }
        $bytes = $strippedBytes
        $bomStripped.Add($relPath)
        $modified = $true
    }

    $text = $utf8NoBom.GetString($bytes)
    $hasTrailingNewline = $text -match "(\r\n|\n)$"
    $lineEnding = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
    $lines = $text -split "\r?\n"
    if ($hasTrailingNewline -and $lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq "") {
        $lines = $lines[0..($lines.Count - 2)]
    }

    $keptLines = New-Object System.Collections.Generic.List[string]
    $isTestFile = $relPath -match '\.(spec|test)\.(ts|tsx|js|mjs|cjs)$'

    for ($i = 0; $i -lt $lines.Count; $i++) {
        $lineNum = $i + 1
        $line = $lines[$i]

        if ($line -match '^(<<<<<<<|=======|>>>>>>>)(\s|$)') {
            $findings.Add([PSCustomObject]@{
                Category = "CONFLICT_MARKER"
                File     = $relPath
                Line     = $lineNum
                Text     = $line.Trim()
            })
        }

        if ($line -match '@ts-(ignore|nocheck|expect-error)') {
            $findings.Add([PSCustomObject]@{
                Category = "TS_SUPPRESSION"
                File     = $relPath
                Line     = $lineNum
                Text     = $line.Trim()
            })
        }

        if (-not $isTestFile -and $line -match '\bconsole\.log\s*\(') {
            if ($RemoveConsoleLog) {
                $consoleRemoved.Add([PSCustomObject]@{
                    File = $relPath
                    Line = $lineNum
                    Text = $line.Trim()
                })
                $modified = $true
                continue
            }

            $findings.Add([PSCustomObject]@{
                Category = "CONSOLE_LOG"
                File     = $relPath
                Line     = $lineNum
                Text     = $line.Trim()
            })
        }

        $keptLines.Add($line)
    }

    if ($modified) {
        $newText = $keptLines -join $lineEnding
        if ($hasTrailingNewline -and $keptLines.Count -gt 0) {
            $newText += $lineEnding
        }
        [System.IO.File]::WriteAllText($file.FullName, $newText, $utf8NoBom)
    }
}

Write-Host "Scanned $($files.Count) file(s) across src\verification and src\accountability." -ForegroundColor Cyan

if ($bomStripped.Count -gt 0) {
    Write-Host "`nBOMs stripped ($($bomStripped.Count)):" -ForegroundColor Yellow
    foreach ($b in $bomStripped) {
        Write-Host "  - $b" -ForegroundColor Yellow
    }
} else {
    Write-Host "`nBOMs stripped: 0" -ForegroundColor Green
}

if ($RemoveConsoleLog) {
    if ($consoleRemoved.Count -gt 0) {
        Write-Host "`nconsole.log lines removed ($($consoleRemoved.Count)):" -ForegroundColor Yellow
        foreach ($r in $consoleRemoved) {
            Write-Host ("  - {0}:{1} -> {2}" -f $r.File, $r.Line, $r.Text) -ForegroundColor Yellow
        }
    } else {
        Write-Host "`nconsole.log lines removed: 0" -ForegroundColor Green
    }
}

if ($findings.Count -gt 0) {
    Write-Host "`nLine-level matches ($($findings.Count)):" -ForegroundColor Red
    foreach ($f in $findings) {
        Write-Host ("  [{0}] {1}:{2} -> {3}" -f $f.Category, $f.File, $f.Line, $f.Text) -ForegroundColor Red
    }
} else {
    Write-Host "`nLine-level matches: 0" -ForegroundColor Green
}