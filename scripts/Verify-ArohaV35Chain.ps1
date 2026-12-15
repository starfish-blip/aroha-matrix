function Get-RelPathCompat([string]$FromDir, [string]$ToPath) { $base = $FromDir.TrimEnd("\","/") + [IO.Path]::DirectorySeparatorChar; $uFrom = New-Object System.Uri($base); $uTo = New-Object System.Uri($ToPath); return [Uri]::UnescapeDataString($uFrom.MakeRelativeUri($uTo).ToString()) }
#Requires -Version 5.1
param(
    [string]$TscCommand = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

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

$LedgerRelImport = Get-RelPathCompat($TempRoot, (Join-Path $RepoRoot 'src\accountability\PunaAccountabilityLedger.ts')) -replace '\\', '/' -replace '\.ts$', ''
$GuardRelImport = Get-RelPathCompat($TempRoot, (Join-Path $RepoRoot 'src\accountability\PunaStateTransitionGuard.ts')) -replace '\\', '/' -replace '\.ts$', ''
$CheckpointRelImport = Get-RelPathCompat($TempRoot, (Join-Path $RepoRoot 'src\verification\ExternalCheckpoint.ts')) -replace '\\', '/' -replace '\.ts$', ''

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

const ledger = new PunaAccountabilityLedger(ledgerPath);
const d1: ExternalCheckpointDecision = {
  checkpointId: 'cp-01',
  outcome: 'APPROVED',
  reason: 'AUTHENTICATED',
  evidenceId: 'ev-001',
  decidedAtMs: 1734247200000,
};
const d2: ExternalCheckpointDecision = {
  checkpointId: 'cp-02',
  outcome: 'QUARANTINED',
  reason: 'EVIDENCE_STALE',
  evidenceId: 'ev-002',
  decidedAtMs: 1734247201000,
};
ledger.appendDecision(d1);
ledger.appendDecision(d2);

const reloaded = new PunaAccountabilityLedger(ledgerPath);
const entries = reloaded.reload();
assert.equal(entries.length, 2, 'Reloaded ledger should contain 2 entries');
assert.equal(entries[0]?.evidenceId, 'ev-001', 'First reloaded evidenceId mismatch');
assert.equal(entries[1]?.outcome, 'QUARANTINED', 'Second reloaded outcome mismatch');

const chainCheck = reloaded.verifyChain();
assert.equal(chainCheck.valid, true, `Expected valid chain after reload, got: ${chainCheck.error ?? 'unknown'}`);
assert.equal(chainCheck.entryCount, 2, 'Expected entryCount 2');

fs.copyFileSync(ledgerPath, tamperedPath);
const rawLines = fs.readFileSync(tamperedPath, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
assert.ok(rawLines.length >= 2, 'Expected at least 2 JSONL lines before tampering');
const parsedSecond = JSON.parse(rawLines[1]!) as { reason: string };
parsedSecond.reason = 'TAMPERED_REASON';
rawLines[1] = JSON.stringify(parsedSecond);
fs.writeFileSync(tamperedPath, `${rawLines.join('\n')}\n`, 'utf8');

const tamperedLedger = new PunaAccountabilityLedger(tamperedPath);
const tamperCheck = tamperedLedger.verifyChain();
assert.equal(tamperCheck.valid, false, 'Tampered ledger must fail verifyChain()');
assert.equal(tamperCheck.brokenAtIndex, 1, 'Expected brokenAtIndex to be 1');

const guardLedgerPath = `${ledgerPath}.guard.jsonl`;
const guardLedger = new PunaAccountabilityLedger(guardLedgerPath);
const guard = new PunaStateTransitionGuard({ ledger: guardLedger, degradedThreshold: 3 });
assert.equal(guard.getState(), 'NOMINAL', 'Initial guard state must be NOMINAL');

const fail1 = guard.recordAndEvaluate({
  checkpointId: 'cp-deg-1',
  outcome: 'QUARANTINED',
  reason: 'EVIDENCE_STALE',
  evidenceId: 'ev-d1',
  decidedAtMs: 1734247210000,
});
assert.equal(fail1.state, 'DEGRADED', 'First non-approved decision must enter DEGRADED');
assert.equal(fail1.consecutiveDegraded, 1, 'consecutiveDegraded should be 1');

const fail2 = guard.recordAndEvaluate({
  checkpointId: 'cp-deg-2',
  outcome: 'REJECTED',
  reason: 'EVIDENCE_ID_REQUIRED',
  evidenceId: 'ev-d2',
  decidedAtMs: 1734247211000,
});
assert.equal(fail2.state, 'DEGRADED', 'Second consecutive non-approved decision must remain DEGRADED');
assert.equal(fail2.consecutiveDegraded, 2, 'consecutiveDegraded should be 2');

const fail3 = guard.recordAndEvaluate({
  checkpointId: 'cp-deg-3',
  outcome: 'REJECTED',
  reason: 'EVIDENCE_PAYLOAD_INVALID',
  evidenceId: 'ev-d3',
  decidedAtMs: 1734247212000,
});
assert.equal(fail3.state, 'HALTED', 'Third consecutive non-approved decision must trip HALTED');
assert.equal(fail3.allowed, false, 'HALTED transition must set allowed=false');
assert.equal(fail3.consecutiveDegraded, 3, 'consecutiveDegraded should be 3');

const recovery = guard.recordAndEvaluate({
  checkpointId: 'cp-rec-1',
  outcome: 'APPROVED',
  reason: 'AUTHENTICATED',
  evidenceId: 'ev-r1',
  decidedAtMs: 1734247213000,
});
assert.equal(recovery.state, 'NOMINAL', 'Approved decision should restore NOMINAL');
assert.equal(recovery.allowed, true, 'Approved decision should set allowed=true');
assert.equal(guardLedger.getConsecutiveDegradedCount(), 0, 'consecutiveDegraded should reset to 0 after APPROVED');

console.log('VERIFY_AROHA_V35_CHAIN_OK: reload, tamper detection, and degraded threshold verified.');
"@

try {
    [System.IO.File]::WriteAllText($HarnessTs, (($HarnessCode -replace "`r`n", "`n") -replace "`n", "`r`n"), $Utf8NoBom)

    Write-Host '=== Compiling AROHA v35 Verification Harness ===' -ForegroundColor Cyan
    & $TscCommand `
        --target ES2022 `
        --module commonjs `
        --moduleResolution node `
        --strict `
        --skipLibCheck `
        --esModuleInterop `
        --outDir $OutDir `
        $HarnessTs
    if ($LASTEXITCODE -ne 0) {
        throw "Harness TypeScript compilation failed with exit code $LASTEXITCODE"
    }

    $CompiledHarnessJs = Join-Path $OutDir 'verify_chain_harness.js'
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