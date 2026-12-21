[CmdletBinding()]
param(
    [switch]$Strict,
    [switch]$RemoveConsoleLog
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

$tsDirectiveRegex = '@' + 'ts-(ignore|nocheck|expect-error)'
$consoleLogRegex = 'console' + '\.' + 'log\s*\('
$conflictLeft = '<' * 7
$conflictMid = '=' * 7
$conflictRight = '>' * 7

$scanDirs = @('src', 'scripts', 'public') | ForEach-Object {
    Join-Path $repoRoot $_
} | Where-Object { Test-Path $_ }

$allowedExt = @('.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs', '.ps1', '.html', '.css', '.json')
$codeExt = @('.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs')

$violations = New-Object System.Collections.Generic.List[string]
$cleanedCount = 0

foreach ($dir in $scanDirs) {
    $files = Get-ChildItem -Path $dir -Recurse -File | Where-Object {
        $allowedExt -contains $_.Extension.ToLowerInvariant()
    }

    foreach ($file in $files) {
        $relPath = $file.FullName.Substring($repoRoot.Length).TrimStart('\', '/')
        $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
        $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)

        if ($hasBom) {
            if ($Strict) {
                $violations.Add("BOM_DETECTED: $relPath")
            } else {
                $stripped = New-Object byte[] ($bytes.Length - 3)
                [Array]::Copy($bytes, 3, $stripped, 0, $stripped.Length)
                [System.IO.File]::WriteAllBytes($file.FullName, $stripped)
                $cleanedCount++
            }
        }

        $text = [System.IO.File]::ReadAllText($file.FullName, $utf8NoBom)
        $lines = $text -split "`r?`n"
        $modified = $false

        for ($i = 0; $i -lt $lines.Count; $i++) {
            $lineNum = $i + 1
            $line = $lines[$i]

            if ($line.StartsWith($conflictLeft) -or $line.Trim() -eq $conflictMid -or $line.StartsWith($conflictRight)) {
                $violations.Add("MERGE_CONFLICT_MARKER: ${relPath}:${lineNum}")
            }

            if ($codeExt -contains $file.Extension.ToLowerInvariant()) {
                if ($line -match $tsDirectiveRegex) {
                    $violations.Add("TS_SUPPRESSION_DIRECTIVE: ${relPath}:${lineNum}")
                }
                if ($line -match $consoleLogRegex) {
                    if ($RemoveConsoleLog) {
                        $lines[$i] = [regex]::Replace($line, $consoleLogRegex, 'void (')
                        $modified = $true
                    } else {
                        $violations.Add("CONSOLE_LOG_DETECTED: ${relPath}:${lineNum}")
                    }
                }
            }
        }

        if ($modified) {
            [System.IO.File]::WriteAllText($file.FullName, ($lines -join "`r`n"), $utf8NoBom)
            $cleanedCount++
        }
    }
}

if ($violations.Count -gt 0) {
    foreach ($v in $violations) {
        Write-Host "[SANITIZE_FAIL] $v"
    }
    throw "Sanitize-ArohaV35Sources failed with $($violations.Count) violation(s)."
}

Write-Host "[SANITIZE_OK] Scanned $($scanDirs.Count) directories cleanly (cleaned=$cleanedCount, strict=$($Strict.IsPresent))."
exit 0