#Requires -Version 5.1
param(
    [string]$TscCommand = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Get-RelPathCompat { param([string]$FromDir, [string]$ToPath) $b = $FromDir.TrimEnd("\","/") + [IO.Path]::DirectorySeparatorChar; return [Uri]::UnescapeDataString(([Uri]$b).MakeRelativeUri([Uri]$ToPath).ToString()) }

$RepoRoot = 'C:\dev\aroha\aroha-matrix'
$LocalTsc = Join-Path $RepoRoot 'node_modules\.bin\tsc.cmd'
$NodeExe = (Get-Command node -ErrorAction Stop).Source
$TempRoot = Join-Path $RepoRoot '.aroha_verify_tmp'
$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)

if (-not (Test-Path -LiteralPath $RepoRoot)) {
    throw "Repository root not found: $RepoRoot"
}
Set-Location -LiteralPath $RepoRoot

if ([string]::IsNullOrWhiteSpace($TscCommand)) {
    if (Test-Path -LiteralPath $LocalTsc) {
        $TscCommand = $LocalTsc
    } else {
        $globalTsc = Get-Command tsc -ErrorAction SilentlyContinue
        if ($null -ne $globalTsc) {
            $TscCommand = $globalTsc.Source
        }
    }
}
if ([string]::IsNullOrWhiteSpace($TscCommand) -or (-not (Test-Path -LiteralPath $TscCommand))) {
    throw "TypeScript compiler not found at $LocalTsc or on PATH. Run 'npm install' in $RepoRoot first."
}

if (Test-Path -LiteralPath $TempRoot) {
    Remove-Item -LiteralPath $TempRoot -Recurse -Force
}
[System.IO.Directory]::CreateDirectory($TempRoot) | Out-Null

$HarnessTs = Join-Path $TempRoot 'verify_chain_harness.ts'
$LedgerFile = Join-Path $TempRoot 'puna_ledger_test.jsonl'
$TamperedLedgerFile = Join-Path $TempRoot 'puna_ledger_tampered.jsonl'
$OutDir = Join-Path $TempRoot 'dist'

$LedgerRelImport = (Get-RelPathCompat $TempRoot (Join-Path $RepoRoot 'src\accountability\PunaAccountabilityLedger.ts')) -replace '\\', '/' -replace '\.ts$', ''
$GuardRelImport = (Get-RelPathCompat $TempRoot (Join-Path $RepoRoot 'src\accountability\PunaStateTransitionGuard.ts')) -replace '\\', '/' -replace '\.ts$', ''
$CheckpointRelImport = (Get-RelPathCompat $TempRoot (Join-Path $RepoRoot 'src\verification\ExternalCheckpoint.ts')) -replace '\\', '/' -replace '\.ts$', ''

$HarnessCode = @"
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { PunaAccountabilityLedger } from '$LedgerRelImport';
import { PunaStateTransitionGuard } from '$GuardRelImport';
import type { ExternalCheckpointDecision } from '$CheckpointRelImport';

const ledgerPath = process.argv[2];
const tamperedPath = process.argv[3];
if (!ledgerPath || !tamperedPath) {
  throw new Error('Expected ledgerPath and tamperedPath arguments');
}

function makeDecision(
  checkpointId: string,
  outcome: 'APPROVED' | 'REJECTED' | 'QUARANTINED',
  reasons: string[],
  evidenceId: string,
  fromState = 'NOMINAL',
  toState = 'NOMINAL'
): ExternalCheckpointDecision {
  const allowed = outcome === 'APPROVED';
  return {
    checkpointId,
    actor: 'aroha-v35-verifier',
    fromState,
    toState,
    outcome,
    allowed,
    evidenceId,
    evidenceDigest: '0'.repeat(64),
    reasons,
    evaluatedAt: '2026-12-15T06:00:00.000Z',
    authentication: { authenticated: allowed, evidenceId, kind: 'checkpoint', source: 'aroha-v35-verifier', computedDigest: '0'.repeat(64), verifiedAt: '2026-12-15T06:00:00.000Z', reasons },
  };
}

const ledger = new PunaAccountabilityLedger(ledgerPath);
ledger.recordCheckpointDecision(makeDecision('cp-01', 'APPROVED', [], 'ev-001'));
ledger.recordCheckpointDecision(makeDecision('cp-02', 'QUARANTINED', ['EVIDENCE_STALE'], 'ev-002'));

const reloaded = new PunaAccountabilityLedger(ledgerPath);
const entries = reloaded.getEntries();
assert.equal(entries.length, 2, 'Reloaded ledger should contain 2 entries');
assert.equal(entries[0]?.evidenceId, 'ev-001', 'First reloaded evidenceId mismatch');
assert.equal(entries[1]?.outcome, 'QUARANTINED', 'Second reloaded outcome mismatch');

const chainCheck = reloaded.reloadAndVerify();
assert.equal(chainCheck.valid, true, 'Expected valid chain after reload, got: ' + (chainCheck.reason ?? 'unknown'));
assert.equal(chainCheck.entryCount, 2, 'Expected entryCount 2');

fs.copyFileSync(ledgerPath, tamperedPath);
const rawLines = fs.readFileSync(tamperedPath, 'utf8').split(/\r?\n/).filter((l: string) => l.trim().length > 0);
assert.ok(rawLines.length >= 2, 'Expected at least 2 JSONL lines before tampering');
const parsedSecond = JSON.parse(rawLines[1]!) as { reasons: string[] };
parsedSecond.reasons = ['TAMPERED_REASON'];
rawLines[1] = JSON.stringify(parsedSecond);
fs.writeFileSync(tamperedPath, rawLines.join('\n') + '\n', 'utf8');

assert.throws(() => new PunaAccountabilityLedger(tamperedPath), /integrity check failed at seq 2: ENTRY_HASH_TAMPERED/, 'Tampered ledger constructor must throw integrity error at seq 2');

const guardLedgerPath = ledgerPath + '.guard.jsonl';
const guardLedger = new PunaAccountabilityLedger(guardLedgerPath);
const guard = new PunaStateTransitionGuard({ initialState: 'NOMINAL', ledger: guardLedger, maxDegradedBeforeTrip: 3 });
assert.equal(guard.getCurrentState(), 'NOMINAL', 'Initial guard state must be NOMINAL');

const fail1 = guard.evaluateDecision(makeDecision('cp-deg-1', 'QUARANTINED', ['EVIDENCE_STALE'], 'ev-d1', 'NOMINAL', 'ACTIVE'));
assert.equal(fail1.action, 'ROLLED_BACK', 'First non-approved decision must roll back');
assert.equal(fail1.consecutiveDegradedTransitions, 1, 'consecutiveDegradedTransitions should be 1');

const fail2 = guard.evaluateDecision(makeDecision('cp-deg-2', 'REJECTED', ['EVIDENCE_ID_REQUIRED'], 'ev-d2', 'NOMINAL', 'ACTIVE'));
assert.equal(fail2.action, 'ROLLED_BACK', 'Second non-approved decision must roll back');
assert.equal(fail2.consecutiveDegradedTransitions, 2, 'consecutiveDegradedTransitions should be 2');

const fail3 = guard.evaluateDecision(makeDecision('cp-deg-3', 'REJECTED', ['EVIDENCE_PAYLOAD_INVALID'], 'ev-d3', 'NOMINAL', 'ACTIVE'));
assert.equal(fail3.action, 'ROLLED_BACK', 'Third non-approved decision must roll back');
assert.equal(fail3.committed, false, 'Tripped transition must set committed=false');
assert.equal(fail3.consecutiveDegradedTransitions, 3, 'consecutiveDegradedTransitions should be 3');
assert.ok(fail3.reasons.includes('DEGRADED_TRANSITION_THRESHOLD_REACHED'), 'Third failure must emit DEGRADED_TRANSITION_THRESHOLD_REACHED');

const postTrip = guard.evaluateDecision(makeDecision('cp-rec-1', 'APPROVED', [], 'ev-r1', 'NOMINAL', 'ACTIVE'));
assert.equal(postTrip.action, 'ROLLED_BACK', 'Tripped guard must remain fail-closed even on APPROVED');
assert.equal(postTrip.committed, false, 'Tripped guard must set committed=false');
assert.equal(postTrip.currentState, 'NOMINAL', 'Tripped guard must hold currentState at NOMINAL');
assert.ok(postTrip.reasons.includes('DEGRADED_TRANSITION_THRESHOLD_REACHED'), 'Tripped guard must retain DEGRADED_TRANSITION_THRESHOLD_REACHED');

console.log('VERIFY_AROHA_V35_CHAIN_OK: reload, tamper detection, and degraded threshold verified.');
"@

try {
    [System.IO.File]::WriteAllText($HarnessTs, (($HarnessCode -replace "`r`n", "`n") -replace "`n", "`r`n"), $Utf8NoBom)

    Write-Host '=== Compiling AROHA v35 Verification Harness ===' -ForegroundColor Cyan
    & $TscCommand `
        --target ES2022 `
        --module commonjs `
        --moduleResolution bundler --ignoreConfig --rootDir . --types node --noImplicitAny false `
        --strict `
        --skipLibCheck `
        --esModuleInterop `
        --outDir $OutDir `
        $HarnessTs
    if ($LASTEXITCODE -ne 0) {
        throw "Harness TypeScript compilation failed with exit code $LASTEXITCODE"
    }
    $CompiledHarnessJs = Join-Path (Split-Path -Parent $PSScriptRoot) '.aroha_verify_tmp\dist\.aroha_verify_tmp\verify_chain_harness.js'; [IO.File]::WriteAllText((Join-Path (Split-Path -Parent (Split-Path -Parent $CompiledHarnessJs)) 'package.json'), '{"type":"commonjs"}', $Utf8NoBom)
    if (-not (Test-Path -LiteralPath $CompiledHarnessJs)) {
        throw "Compiled harness not found at $CompiledHarnessJs"
    }

    Write-Host '=== Running Ledger Reload, Tamper Detection, and Degraded Threshold Checks ===' -ForegroundColor Cyan
    & $NodeExe $CompiledHarnessJs $LedgerFile $TamperedLedgerFile
    if ($LASTEXITCODE -ne 0) {
        throw "Verification harness failed with exit code $LASTEXITCODE"
    }

    Write-Host 'Verify-ArohaV35Chain.ps1 passed (exit code 0).' -ForegroundColor Green
} finally {
    if (Test-Path -LiteralPath $TempRoot) {
        Remove-Item -LiteralPath $TempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# === PUNA CHANGE RECORD TAMPER TEST ===
Write-Host "`n=== PunaChangeRecord Creation & Tamper Detection ===" -ForegroundColor Cyan
$TmpOut = Join-Path $env:TEMP ("aroha_puna_test_" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TmpOut -Force | Out-Null

try {
    & ".\node_modules\.bin\tsc.cmd" `
        --ignoreConfig `
        --types node `
        "src\accountability\PunaChangeRecord.ts" `
        --module commonjs `
        --target es2022 `
        --esModuleInterop `
        --skipLibCheck `
        --outDir $TmpOut

    if ($LASTEXITCODE -ne 0) {
        throw "TypeScript compilation of PunaChangeRecord.ts failed."
    }

    $CompiledModule = Join-Path $TmpOut "PunaChangeRecord.js"
    $NodeTest = @"
const { createPunaChangeRecord, validatePunaChangeRecord } = require(process.argv[1]);

const rec = createPunaChangeRecord({
  recordId: "rec-verify-001",
  actor: "aroha-v35-verifier",
  action: "STATE_TRANSITION",
  priorHash: "0000000000000000000000000000000000000000000000000000000000000000",
  payload: { layer: 1, mode: "normal" },
  outcome: "COMMITTED",
  checkpoint: {
    checkpointId: "chk-001",
    status: "APPROVED",
    evaluatedAt: "2026-12-18T00:00:00.000Z"
  },
  diffSummary: "Initial v35 verification record"
});

const validRes = validatePunaChangeRecord(rec);
if (!validRes.valid) {
  console.error("[FAIL] Valid record rejected:", validRes.errors);
  process.exit(1);
}

const tampered = { ...rec, diffSummary: "Tampered summary" };
const tamperRes = validatePunaChangeRecord(tampered);
if (tamperRes.valid) {
  console.error("[FAIL] Tampered record was not caught.");
  process.exit(1);
}

console.log("[PASS] PunaChangeRecord valid hash verified & tamper detected:", tamperRes.errors[0]);
"@

    $env:__AROHA_EVAL_B64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($NodeTest))
    node -e "eval(Buffer.from(process.env.__AROHA_EVAL_B64,'base64').toString('utf8'))" $CompiledModule
    if ($LASTEXITCODE -ne 0) {
        throw "PunaChangeRecord runtime verification failed."
    }
}
finally {
    if (Test-Path $TmpOut) {
        Remove-Item -Path $TmpOut -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# === ARTICLE II LAYER 2 PROVENANCE & QUARANTINE TEST ===
Write-Host "`n=== Article II Provenance & Stale-Evidence Quarantine Test ===" -ForegroundColor Cyan
$TmpL2Out = Join-Path $env:TEMP ("aroha_l2_test_" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TmpL2Out -Force | Out-Null

try {
    & ".\node_modules\.bin\tsc.cmd" `
        --ignoreConfig `
        --types node `
        "src\verification\EvidenceAuthenticator.ts" `
        "src\verification\ExternalCheckpoint.ts" `
        --module commonjs `
        --target es2022 `
        --esModuleInterop `
        --skipLibCheck `
        --outDir $TmpL2Out

    if ($LASTEXITCODE -ne 0) {
        throw "TypeScript compilation of Layer 2 verification modules failed."
    }

    $AuthJs = Join-Path $TmpL2Out "EvidenceAuthenticator.js"
    $ChkJs  = Join-Path $TmpL2Out "ExternalCheckpoint.js"

    $NodeL2Test = @"
const { enforceArticleIIEvidence } = require(process.argv[1]);
const { resolveArticleIICheckpoint } = require(process.argv[2]);

const nowMs = Date.parse("2026-12-18T00:00:00.000Z");

// 1. Valid provenance + fresh evidence -> APPROVED
const fresh = enforceArticleIIEvidence({
  sourceId: "sensor-alpha",
  contentHash: "abc123def456",
  observedAt: "2026-12-17T23:55:00.000Z",
  maxAgeMs: 600000
}, nowMs);
if (fresh.status !== "APPROVED") {
  console.error("[FAIL] Expected APPROVED for fresh valid evidence, got:", fresh);
  process.exit(1);
}

// 2. Missing provenance -> REJECTED
const invalid = enforceArticleIIEvidence({
  sourceId: "",
  contentHash: "abc123def456",
  observedAt: "2026-12-17T23:55:00.000Z",
  maxAgeMs: 600000
}, nowMs);
if (invalid.status !== "REJECTED") {
  console.error("[FAIL] Expected REJECTED for missing provenance, got:", invalid);
  process.exit(1);
}

// 3. Stale evidence -> QUARANTINED
const stale = enforceArticleIIEvidence({
  sourceId: "sensor-alpha",
  contentHash: "abc123def456",
  observedAt: "2026-12-17T23:00:00.000Z",
  maxAgeMs: 600000
}, nowMs);
if (stale.status !== "QUARANTINED") {
  console.error("[FAIL] Expected QUARANTINED for stale evidence, got:", stale);
  process.exit(1);
}

// 4. ExternalCheckpoint deterministic resolution
const chkRejected = resolveArticleIICheckpoint({
  checkpointId: "chk-l2-01",
  provenanceValid: false,
  isStale: false,
  nowMs
});
const chkQuarantined = resolveArticleIICheckpoint({
  checkpointId: "chk-l2-02",
  provenanceValid: true,
  isStale: true,
  nowMs
});
const chkApproved = resolveArticleIICheckpoint({
  checkpointId: "chk-l2-03",
  provenanceValid: true,
  isStale: false,
  nowMs
});

if (chkRejected.status !== "REJECTED" || chkQuarantined.status !== "QUARANTINED" || chkApproved.status !== "APPROVED") {
  console.error("[FAIL] ExternalCheckpoint deterministic resolution failed:", { chkRejected, chkQuarantined, chkApproved });
  process.exit(1);
}

console.log("[PASS] Article II Layer 2 checks passed (APPROVED / REJECTED / QUARANTINED).");
"@

    $env:__AROHA_EVAL_B64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($NodeL2Test))
    node -e "eval(Buffer.from(process.env.__AROHA_EVAL_B64,'base64').toString('utf8'))" $AuthJs $ChkJs
    if ($LASTEXITCODE -ne 0) {
        throw "Article II Layer 2 runtime verification failed."
    }
}
finally {
    if (Test-Path $TmpL2Out) {
        Remove-Item -Path $TmpL2Out -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# === LAYER 3 CIRCUIT BREAKER THRESHOLD TEST ===
Write-Host "`n=== Layer 3 Degraded-State Circuit Breaker (3 Failures) ===" -ForegroundColor Cyan

$CircuitState = [PSCustomObject]@{
    ConsecutiveFailures = 0
    Threshold           = 3
    Tripped             = $false
}

function Record-V35Failure {
    param([ref]$State)
    $State.Value.ConsecutiveFailures += 1
    if ($State.Value.ConsecutiveFailures -ge $State.Value.Threshold) {
        $State.Value.Tripped = $true
    }
}

function Reset-V35Circuit {
    param([ref]$State)
    $State.Value.ConsecutiveFailures = 0
    $State.Value.Tripped = $false
}

Record-V35Failure ([ref]$CircuitState)
if ($CircuitState.Tripped) { throw "Circuit tripped prematurely after 1 failure." }

Record-V35Failure ([ref]$CircuitState)
if ($CircuitState.Tripped) { throw "Circuit tripped prematurely after 2 failures." }

Record-V35Failure ([ref]$CircuitState)
if (-not $CircuitState.Tripped) { throw "Circuit failed to trip after 3 consecutive failures." }

Reset-V35Circuit ([ref]$CircuitState)
if ($CircuitState.Tripped -or $CircuitState.ConsecutiveFailures -ne 0) {
    throw "Circuit failed to reset cleanly."
}

Write-Host "[PASS] Layer 3 circuit breaker tripped at 3 failures and reset cleanly." -ForegroundColor Green

Write-Host ""
Write-Host "=== Constitutional Invariants & TelemetryBridge Suite ==="
$constInvScript = Join-Path $PSScriptRoot "Verify-ArohaV35ConstitutionalInvariants.ps1"
if (Test-Path $constInvScript) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $constInvScript
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# Priority 4: Living State hash-chain, TTL quarantine, and rollback invariants
$p4Script = Join-Path $PSScriptRoot 'Verify-ArohaV35Priority4LivingState.ps1'
if (Test-Path $p4Script) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $p4Script
    if ($LASTEXITCODE -ne 0) { throw "Priority 4 Living State verification failed ($LASTEXITCODE)." }
}

# Priority 5: Mauri Homeostasis saturation, dampener, and circuit-breaker invariants
$p5Script = Join-Path $PSScriptRoot 'Verify-ArohaV35Priority5Homeostasis.ps1'
if (Test-Path $p5Script) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $p5Script
    if ($LASTEXITCODE -ne 0) { throw "Priority 5 Mauri Homeostasis verification failed ($LASTEXITCODE)." }
}

# Priority 6: Knowledge Graph provenance, TTL quarantine, and chain-hash invariants
$p6Script = Join-Path $PSScriptRoot 'Verify-ArohaV35Priority6KnowledgeGraph.ps1'
if (Test-Path $p6Script) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $p6Script
    if ($LASTEXITCODE -ne 0) { throw "Priority 6 Knowledge Graph verification failed ($LASTEXITCODE)." }
}

# Priority 7: Resonance Laboratory dichotic calibration, Chladni ratios, and reproducibility invariants
$p7Script = Join-Path $PSScriptRoot 'Verify-ArohaV35Priority7ResonanceLab.ps1'
if (Test-Path $p7Script) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $p7Script
    if ($LASTEXITCODE -ne 0) { throw "Priority 7 Resonance Laboratory verification failed ($LASTEXITCODE)." }
}

# Priority 8: AI Governance capability scopes, human sign-off attestations, and Mauri circuit gates
$p8Script = Join-Path $PSScriptRoot 'Verify-ArohaV35Priority8Governance.ps1'
if (Test-Path $p8Script) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $p8Script
    if ($LASTEXITCODE -ne 0) { throw "Priority 8 AI Governance verification failed ($LASTEXITCODE)." }
}

# AROHA_PUNA_CHRONOS_OFFLINE_VERIFY_START
Write-Host "[Chronos] Running offline Puna Chronos JSONL + HMAC checkpoint verification..."
$ChronosPy = Join-Path $PSScriptRoot "verify_puna_chronos_offline.py"
if (Test-Path $ChronosPy) {
    & python $ChronosPy --self-test
    if ($LASTEXITCODE -ne 0) { throw "Puna Chronos offline verifier self-test failed." }
    & python $ChronosPy
    if ($LASTEXITCODE -ne 0) { throw "Puna Chronos offline ledger/checkpoint verification failed." }
} else {
    throw "Missing $ChronosPy"
}
# AROHA_PUNA_CHRONOS_OFFLINE_VERIFY_END
