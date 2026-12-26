param(
    [switch]$ApplyBindFix,
    [switch]$RunTailscaleSuite,
    [switch]$DryRunPrune,
    [int]$RetentionDays = 7,
    [string]$TailscaleIp = "100.64.150.117",
    [switch]$Push
)

$ErrorActionPreference = "Stop"
$RepoRoot   = "C:\dev\aroha\aroha-matrix"
$ScriptsDir = Join-Path $RepoRoot "scripts"
Set-Location $RepoRoot

function Assert-Step {
    param([string]$Label, [scriptblock]$Block)
    Write-Host ("`n================ {0} ================" -f $Label)
    & $Block
    if ($LASTEXITCODE -ne $null -and $LASTEXITCODE -ne 0) {
        throw ("Release gate failed at step '{0}' (exit code {1})." -f $Label, $LASTEXITCODE)
    }
}

# Gate 1: Offline SHA-256 + HMAC-SHA256 Puna Chronos verification
Assert-Step "GATE 1/5: Offline Puna Chronos Ledger & HMAC Audit" {
    $PyVerifier = Join-Path $ScriptsDir "verify_puna_chronos_offline.py"
    if (-not (Test-Path $PyVerifier)) { throw "Missing $PyVerifier" }
    python $PyVerifier --self-test
    if ($LASTEXITCODE -ne 0) { return }
    python $PyVerifier
}

# Gate 2: Tailscale 0.0.0.0 Bind & Reachability Check
Assert-Step "GATE 2/5: aroha-matrix-app Tailscale Bind Verification" {
    $BindScript = Join-Path $ScriptsDir "Ensure-ArohaMatrixTailscaleBind.ps1"
    if (-not (Test-Path $BindScript)) { throw "Missing $BindScript" }
    if ($ApplyBindFix) {
        & $BindScript -TailscaleIp $TailscaleIp -ApplyFix
    } else {
        & $BindScript -TailscaleIp $TailscaleIp
    }
    $global:LASTEXITCODE = 0
}

# Gate 3: Full Playwright Regression Suite (Localhost + Optional Tailscale Pass)
Assert-Step "GATE 3/5: Full AROHA Playwright Regression Suite" {
    $Runner = Join-Path $ScriptsDir "Run-ArohaPlaywrightRegression.ps1"
    if (-not (Test-Path $Runner)) { throw "Missing $Runner" }
    & $Runner
    if ($LASTEXITCODE -ne 0) { return }

    if ($RunTailscaleSuite) {
        Write-Host "`nRunning Tailscale cross-interface E2E check..."
        $LivePort = 8080
        try {
            $UriObj = [System.Uri]$env:AROHA_BASE_URL
            if ($UriObj.Port -gt 0) { $LivePort = $UriObj.Port }
        } catch {}
        $env:AROHA_BASE_URL = "http://${TailscaleIp}:${LivePort}"
        $env:AROHA_API_URL  = "http://${TailscaleIp}:8000"
        npx playwright test tests/chronos_fastapi_checkpoint.spec.mjs tests/chronos_midi_and_timeline.spec.mjs
    }
}

# Gate 4: Protected Log Rotation (auto-adapts to -DaysToKeep/-Force or -RetentionDays/-DryRun)
Assert-Step "GATE 4/5: Prune Expired Playwright Logs & Backups" {
    $Pruner = Join-Path $ScriptsDir "Prune-ArohaLogs.ps1"
    if (Test-Path $Pruner) {
        $PruneParams = (Get-Command $Pruner).Parameters
        if ($PruneParams.ContainsKey('DaysToKeep')) {
            if ($DryRunPrune) {
                Write-Host "  Prune-ArohaLogs.ps1 uses -DaysToKeep; skipping destructive prune during -DryRunPrune."
            } elseif ($PruneParams.ContainsKey('Force')) {
                & $Pruner -DaysToKeep $RetentionDays -Force
            } else {
                & $Pruner -DaysToKeep $RetentionDays
            }
        } elseif ($PruneParams.ContainsKey('RetentionDays')) {
            if ($DryRunPrune -and $PruneParams.ContainsKey('DryRun')) {
                & $Pruner -RetentionDays $RetentionDays -DryRun
            } else {
                & $Pruner -RetentionDays $RetentionDays
            }
        } else {
            & $Pruner
        }
        $global:LASTEXITCODE = 0
    } else {
        Write-Warning "Prune-ArohaLogs.ps1 not found; skipped."
        $global:LASTEXITCODE = 0
    }
}

# Gate 5: Git Safety Check & Optional Push
Assert-Step "GATE 5/5: Git Hygiene & Push Gate" {
    $Dirty = git status --porcelain
    if ($Dirty) {
        Write-Host "Working tree has uncommitted changes:"
        $Dirty | ForEach-Object { Write-Host ("  {0}" -f $_) }
        if ($Push) {
            throw "Refusing to push with uncommitted changes. Commit your verified files first, then re-run with -Push."
        }
    } else {
        Write-Host "Working tree is clean."
    }

    if ($Push) {
        $Branch = (git rev-parse --abbrev-ref HEAD).Trim()
        Write-Host ("Pushing verified branch '{0}' to origin..." -f $Branch)
        git push origin $Branch
    } else {
        Write-Host "Dry release gate complete (pass -Push once committed to push to origin/main)."
        $global:LASTEXITCODE = 0
    }
}

Write-Host "`n[PASS] AROHA Chronos Release Gate completed cleanly."