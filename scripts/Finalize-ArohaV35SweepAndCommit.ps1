function Invoke-NodeFileSafe {
    param(
        [Parameter(Mandatory = $true)][string]$JavaScriptCode,
        [string[]]$NodeArgs = @()
    )
    $tmpJs = Join-Path $env:TEMP ("aroha_node_" + [Guid]::NewGuid().ToString("N") + ".cjs")
    try {
        [System.IO.File]::WriteAllText($tmpJs, $JavaScriptCode, [System.Text.UTF8Encoding]::new($false))
        & node $tmpJs @NodeArgs
        if ($LASTEXITCODE -ne 0) {
            throw "Node exited with code $LASTEXITCODE ($tmpJs)"
        }
    }
    finally {
        if (Test-Path $tmpJs) {
            Remove-Item -Path $tmpJs -Force -ErrorAction SilentlyContinue
        }
    }
}
[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix",
    [string]$BaseUrl  = "http://127.0.0.1:8080",
    [switch]$SkipCommit
)

$ErrorActionPreference = "Stop"
Set-Location $RepoRoot

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$logDir    = Join-Path $RepoRoot "logs"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$logFile   = Join-Path $logDir ("unified_sweep_verify_" + $timestamp + ".log")

function Write-Log {
    param([string]$Message)
    $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $Message
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

Write-Log "=== AROHA v35 Unified Sweep, Ledger Verification & Commit ($timestamp) ==="

# 1. Verify PM2 services via Node stdin JSON.parse (avoids 32KB CLI limit and PS 5.1 username/USERNAME collision)
$pm2Cmd  = Get-Command pm2 -ErrorAction SilentlyContinue
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($null -ne $pm2Cmd -and $null -ne $nodeCmd) {
    Write-Log "Checking PM2 service states..."
    $pm2Raw = (& pm2 jlist 2>$null) -join "`n"
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($pm2Raw)) {
        $nodeFilter = 'const fs = require("fs"); const raw = fs.readFileSync(0, "utf8"); const idx = raw.indexOf("["); const list = idx >= 0 ? JSON.parse(raw.slice(idx)) : []; process.stdout.write(JSON.stringify(list.map(p => ({ name: p.name, pid: p.pid, status: p.pm2_env && p.pm2_env.status, restarts: p.pm2_env && p.pm2_env.restart_time }))));'
        $cleanPm2Json = $pm2Raw | & node -e $nodeFilter
        $procs = @($cleanPm2Json | ConvertFrom-Json)

        foreach ($svc in @("aroha-matrix-app", "aroha-ws-relay")) {
            $match = $procs | Where-Object { $_.name -eq $svc } | Select-Object -First 1
            if ($null -eq $match) {
                Write-Log "WARNING: PM2 process '$svc' not registered."
            } elseif ($match.status -ne "online") {
                Write-Log "PM2 process '$svc' status is '$($match.status)'. Restarting..."
                & pm2 restart $svc | Out-Null
            } else {
                Write-Log "PM2 process '$svc' is online (pid=$($match.pid), restarts=$($match.restarts))."
            }
        }
    }
}

# 2. Run scripts\Run-ArohaV35UnifiedSweep.ps1
$sweepScript = Join-Path $RepoRoot "scripts\Run-ArohaV35UnifiedSweep.ps1"
if (-not (Test-Path $sweepScript)) {
    throw "Missing unified sweep script: $sweepScript"
}

Write-Log "=== Stage 1: Executing Run-ArohaV35UnifiedSweep.ps1 ==="
$sweepOut  = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sweepScript 2>&1
$sweepCode = $LASTEXITCODE
$sweepOut | ForEach-Object { Write-Log ("  [Sweep] " + $_) }
Write-Log "Run-ArohaV35UnifiedSweep.ps1 exit code: $sweepCode"

if ($sweepCode -ne 0) {
    throw "Run-ArohaV35UnifiedSweep.ps1 failed with exit code $sweepCode. Aborting before commit."
}

# 3. Verify GET /api/checkpoint/ledger and logs\puna_telemetry_ledger.jsonl
Write-Log "=== Stage 2: Verifying GET /api/checkpoint/ledger and JSONL Ledger ==="
$ledgerEndpoint = $BaseUrl.TrimEnd('/') + "/api/checkpoint/ledger"

try {
    $httpResp = Invoke-WebRequest -Uri $ledgerEndpoint -Method Get -UseBasicParsing -TimeoutSec 10
} catch {
    throw "HTTP request to $ledgerEndpoint failed: $($_.Exception.Message)"
}

if ($httpResp.StatusCode -ne 200) {
    throw "Expected HTTP 200 from $ledgerEndpoint, received $($httpResp.StatusCode)"
}
Write-Log "HTTP 200 OK from $ledgerEndpoint ($($httpResp.Content.Length) chars)"

$apiPayload = $httpResp.Content | ConvertFrom-Json
$apiEntries = @()
if ($apiPayload -is [System.Array]) {
    $apiEntries = @($apiPayload)
} elseif ($null -ne $apiPayload) {
    $topProps = $apiPayload.PSObject.Properties.Name
    foreach ($candidateKey in @("entries", "ledger", "records", "chain", "items")) {
        if ($topProps -contains $candidateKey) {
            $apiEntries = @($apiPayload.$candidateKey)
            break
        }
    }
}
Write-Log "API /api/checkpoint/ledger returned $($apiEntries.Count) entry record(s)."

$ledgerFile = Join-Path $RepoRoot "logs\puna_telemetry_ledger.jsonl"
if (-not (Test-Path $ledgerFile)) {
    throw "Ledger file not found on disk: $ledgerFile"
}

$rawLines = @(Get-Content -Path $ledgerFile -Encoding UTF8 | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
if ($rawLines.Count -eq 0) {
    throw "Ledger file $ledgerFile is empty (0 JSONL lines)."
}

$diskEntries = New-Object System.Collections.Generic.List[PSObject]
$lineNum = 0
foreach ($rawLine in $rawLines) {
    $lineNum++
    try {
        $parsed = $rawLine | ConvertFrom-Json
        $diskEntries.Add($parsed)
    } catch {
        throw "Invalid JSON in $ledgerFile at line ${lineNum}: $($_.Exception.Message)"
    }
}
Write-Log "Disk JSONL $ledgerFile parsed cleanly: $($diskEntries.Count) line(s)."

$firstProps = $diskEntries[0].PSObject.Properties.Name
$hashField  = @("hash", "entryHash", "recordHash", "sha256") | Where-Object { $firstProps -contains $_ } | Select-Object -First 1
$prevField  = @("prevHash", "previousHash", "parentHash", "prevEntryHash") | Where-Object { $firstProps -contains $_ } | Select-Object -First 1

if ($null -ne $hashField -and $null -ne $prevField) {
    $brokenLinks = 0
    for ($i = 1; $i -lt $diskEntries.Count; $i++) {
        $expectedPrev = [string]$diskEntries[$i - 1].$hashField
        $actualPrev   = [string]$diskEntries[$i].$prevField
        if ($expectedPrev -ne $actualPrev) {
            $brokenLinks++
            Write-Log ("CHAIN BREAK at index {0}: expected {1}='{2}', got '{3}'" -f $i, $prevField, $expectedPrev, $actualPrev)
        }
    }
    if ($brokenLinks -gt 0) {
        throw "Hash chain verification failed in $ledgerFile with $brokenLinks broken link(s)."
    }
    $headHash = [string]$diskEntries[$diskEntries.Count - 1].$hashField
    Write-Log "Hash chain verified intact across $($diskEntries.Count) entries (head $hashField=$headHash)."
} else {
    Write-Log ("Note: Standard hash/prevHash fields not both detected (fields: {0}); JSONL syntax verified." -f ($firstProps -join ", "))
}

if ($apiEntries.Count -gt 0 -and $apiEntries.Count -ne $diskEntries.Count) {
    Write-Log ("WARNING: API entry count ({0}) differs from disk JSONL count ({1})." -f $apiEntries.Count, $diskEntries.Count)
} elseif ($apiEntries.Count -eq $diskEntries.Count) {
    Write-Log "API ledger count matches disk JSONL count ($($diskEntries.Count) entries)."
}

# 4. Stage and commit patched governance files
if (-not $SkipCommit) {
    Write-Log "=== Stage 3: Staging & Committing Patched Governance Files ==="
    $candidatePaths = @(
        "tsconfig.json",
        "scripts/Verify-ArohaV35ConstitutionalInvariants.ps1",
        "scripts/Sanitize-ArohaV35Sources.ps1",
        "scripts/Repair-ArohaV35SweepScripts.ps1",
        "scripts/Finalize-ArohaV35SweepAndCommit.ps1"
    )

    foreach ($relPath in $candidatePaths) {
        $fullPath = Join-Path $RepoRoot ($relPath -replace '/', '\')
        if (Test-Path $fullPath) {
            & git add -- $relPath
        }
    }

    $stagedFiles = @(& git diff --cached --name-only)
    if ($stagedFiles.Count -eq 0) {
        Write-Log "No changes staged among patched files (already committed)."
    } else {
        Write-Log ("Staged files ({0}): {1}" -f $stagedFiles.Count, ($stagedFiles -join ", "))
        $commitMsg = "fix(v35): align TS7 compiler flags in constitutional invariants and add -Strict to source sanitizer"
        & git commit -m $commitMsg
        if ($LASTEXITCODE -ne 0) {
            throw "git commit failed with exit code $LASTEXITCODE (check pre-commit hook output above)."
        }
        Write-Log "Commit succeeded. Latest commit summary:"
        & git log -1 --stat | ForEach-Object { Write-Log ("  " + $_) }
    }
}

# 5. Surface Priority 4 (Living State) blueprint spec & current src/accountability exports for next step
Write-Log "=== Stage 4: Priority 4 (Living State) Blueprint Context ==="
$bpPath = Join-Path $RepoRoot "AROHA_v35_Blueprint.md"
if (Test-Path $bpPath) {
    $bpLines = Get-Content -Path $bpPath -Encoding UTF8
    $inP4 = $false
    foreach ($line in $bpLines) {
        if ($line -match '^#{1,3}\s+.*Priority\s*4') { $inP4 = $true }
        elseif ($inP4 -and $line -match '^#{1,3}\s+.*Priority\s*5') { break }
        if ($inP4) { Write-Host $line }
    }
}
Get-ChildItem -Path (Join-Path $RepoRoot "src\accountability") -File -ErrorAction SilentlyContinue |
    ForEach-Object { Write-Log ("Existing accountability module: " + $_.Name) }

Write-Log "=== ALL STAGES COMPLETE ==="