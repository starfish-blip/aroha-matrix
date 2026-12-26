param(
    [switch]$AutoResolveSafe,
    [switch]$CheckGate3
)

$ErrorActionPreference = "Stop"
Set-Location C:\dev\aroha\aroha-matrix

$RepoRoot  = (Get-Location).Path
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

Write-Host "=== 1. Remote Sync Check (origin/main vs. HEAD) ==="
git fetch origin main --quiet
$Branch = (git rev-parse --abbrev-ref HEAD).Trim()
$Counts = ((git rev-list --left-right --count origin/main...HEAD).Trim() -split '\s+')
$Behind = [int]$Counts[0]
$Ahead  = [int]$Counts[1]
Write-Host ("  Branch: {0} | Ahead: {1} | Behind: {2}" -f $Branch, $Ahead, $Behind)

if ($Behind -gt 0) {
    Write-Warning ("Local branch is behind origin/main by {0} commit(s). Gate 5 -Push will fail non-fast-forward until rebased:" -f $Behind)
    Write-Host "  Run: git pull --rebase origin main"
}

Write-Host "`n=== 2. Working Tree Dirty File Classification ==="
$StatusLines = @(git status --porcelain)
if ($StatusLines.Count -eq 0) {
    Write-Host "  [PASS] Working tree is completely clean."
} else {
    $SafeRemovals  = New-Object System.Collections.Generic.List[string]
    $CompiledTwins = New-Object System.Collections.Generic.List[string]
    $SecretRisks   = New-Object System.Collections.Generic.List[string]
    $CodeEdits     = New-Object System.Collections.Generic.List[string]

    foreach ($Line in $StatusLines) {
        if ($Line.Length -lt 4) { continue }
        $Xy = $Line.Substring(0, 2)
        $RelPath = $Line.Substring(3).Trim().Trim('"')
        if ($RelPath -match ' -> ') {
            $RelPath = ($RelPath -split ' -> ')[-1].Trim().Trim('"')
        }

        if ($RelPath -match '(\.key$|private\.pem$|\.jsonl$|^\.env($|\.))') {
            $SecretRisks.Add("$Xy $RelPath")
        } elseif ($RelPath -match '\.bak($|_)' -and $RelPath -notmatch '^_backups/') {
            $SafeRemovals.Add($RelPath)
        } elseif ($RelPath -match '^src/.+\.js$') {
            $TsTwin = Join-Path $RepoRoot ($RelPath -replace '\.js$', '.ts')
            if (Test-Path $TsTwin) {
                $CompiledTwins.Add($RelPath)
            } else {
                $CodeEdits.Add("$Xy $RelPath")
            }
        } else {
            $CodeEdits.Add("$Xy $RelPath")
        }
    }

    if ($SecretRisks.Count -gt 0) {
        Write-Warning "SECRET / RUNTIME LEDGER FILES IN GIT STATUS (add to .gitignore, NEVER commit):"
        $SecretRisks | ForEach-Object { Write-Host ("  [BLOCK] {0}" -f $_) }
    }

    if ($SafeRemovals.Count -gt 0) {
        Write-Host ("Temporary .bak files ({0}):" -f $SafeRemovals.Count)
        foreach ($F in $SafeRemovals) {
            if ($AutoResolveSafe) {
                Remove-Item -Path (Join-Path $RepoRoot $F) -Force -ErrorAction SilentlyContinue
                Write-Host ("  [REMOVED] {0}" -f $F)
            } else {
                Write-Host ("  [CLEANABLE] {0}" -f $F)
            }
        }
    }

    if ($CompiledTwins.Count -gt 0) {
        Write-Host ("Compiled src/**/*.js TS twins ({0}):" -f $CompiledTwins.Count)
        foreach ($F in $CompiledTwins) {
            if ($AutoResolveSafe) {
                Remove-Item -Path (Join-Path $RepoRoot $F) -Force -ErrorAction SilentlyContinue
                Write-Host ("  [REMOVED TS TWIN] {0}" -f $F)
            } else {
                Write-Host ("  [CLEANABLE TS TWIN] {0}" -f $F)
            }
        }
        if ($AutoResolveSafe) {
            $GiPath = Join-Path $RepoRoot ".gitignore"
            $GiRaw  = if (Test-Path $GiPath) { [System.IO.File]::ReadAllText($GiPath) } else { "" }
            if ($GiRaw -notmatch '(?m)^src/\*\*/\*\.js\s*$') {
                [System.IO.File]::WriteAllText($GiPath, $GiRaw.TrimEnd() + "`nsrc/**/*.js`n", $Utf8NoBom)
                Write-Host "  [IGNORED] Added src/**/*.js to .gitignore"
            }
        }
    }

    if ($CodeEdits.Count -gt 0) {
        Write-Host ("Source / config changes requiring review ({0}):" -f $CodeEdits.Count)
        $CodeEdits | ForEach-Object { Write-Host ("  [REVIEW] {0}" -f $_) }
        Write-Host "`n  Inspect diffs with: git diff --stat"
        Write-Host "  Commit intended edits, or discard unintended edits with: git checkout -- <file>"
    }

    if (-not $AutoResolveSafe -and (($SafeRemovals.Count + $CompiledTwins.Count) -gt 0)) {
        Write-Host "`n  Re-run with -AutoResolveSafe to auto-clean temporary .bak files and compiled TS twins."
    }
}

Write-Host "`n=== 3. Session Environment Guard ==="
foreach ($VarName in @("STARMAPS_LIVE_URL", "AROHA_BASE_URL", "AROHA_API_URL")) {
    $Val = [Environment]::GetEnvironmentVariable($VarName, "Process")
    if ($Val) {
        Write-Warning ("Process env {0}='{1}' is set (clear before Gate 3 so local tests do not hit stale origins)." -f $VarName, $Val)
    } else {
        Write-Host ("  [OK] {0} is unset" -f $VarName)
    }
}

if ($CheckGate3) {
    Write-Host "`n=== 4. Gate 3 Golden Baseline Two-Pass Audit ==="
    $AuditScript = Join-Path $RepoRoot "scripts\Audit-ChladniGoldenBaseline.ps1"
    if (Test-Path $AuditScript) {
        $PrevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & $AuditScript
        $AuditRc = $LASTEXITCODE
        $ErrorActionPreference = $PrevEap
        if ($AuditRc -ne 0) {
            Write-Warning "Gate 3 golden baseline diverged. Review the stability verdict above before running -ConfirmRefresh."
        }
    } else {
        Write-Warning "scripts\Audit-ChladniGoldenBaseline.ps1 not found."
    }
}
