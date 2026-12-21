[CmdletBinding()]
param(
    [string]$RepoRoot = "C:\dev\aroha\aroha-matrix"
)


# --- AROHA v35 TS7-Safe Compiler Runner (Fixes TS2688, TS5108, TS5011) ---
function Invoke-ArohaTsCheck {
    param(
        [string]$ProjectRoot = "C:\dev\aroha\aroha-matrix"
    )
    $localTsc = Join-Path $ProjectRoot "node_modules\.bin\tsc.cmd"
    if (-not (Test-Path $localTsc)) {
        throw "Local TypeScript compiler not found at $localTsc"
    }
    $rootTsConfig = Join-Path $ProjectRoot "tsconfig.json"
    $output = & $localTsc -p $rootTsConfig --noEmit --rootDir $ProjectRoot 2>&1
    $code = $LASTEXITCODE
    return [PSCustomObject]@{
        ExitCode = $code
        Output   = ($output -join "`r`n")
    }
}
Set-Location $RepoRoot

$localTsc = Join-Path $RepoRoot "node_modules\.bin\tsc.cmd"
if (-not (Test-Path $localTsc)) {
    Write-Error "Local TypeScript compiler missing at $localTsc"
    exit 1
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$tempDir = Join-Path $RepoRoot (".tmp_v35_verify_" + [guid]::NewGuid().ToString("N"))
$distDir = Join-Path $tempDir "dist"
New-Item -ItemType Directory -Path $distDir -Force | Out-Null

try {
    $ambientPath = Join-Path $tempDir "node_ambient.d.ts"
    $ambientDts = @"
declare module "node:assert/strict" {
  const assert: {
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    ok(value: unknown, message?: string): asserts value;
  };
  export default assert;
}
declare module "node:fs" {
  export function mkdtempSync(prefix: string): string;
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string, encoding: "utf8"): void;
  export function appendFileSync(path: string, data: string, encoding: "utf8"): void;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
}
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:path" {
  export function join(...paths: string[]): string;
  export function dirname(path: string): string;
}
declare module "node:crypto" {
  export interface Hash {
    update(data: string, inputEncoding: "utf8"): Hash;
    digest(encoding: "hex"): string;
  }
  export function createHash(algorithm: string): Hash;
  export function createHmac(algorithm: string, key: string): Hash;
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}
declare module "crypto" {
  export * from "node:crypto";
}
declare const Buffer: {
  from(input: string, encoding: "hex" | "utf8"): Uint8Array;
};
declare const console: {
  log(...args: unknown[]): void;
  error(...args: unknown[]): void;
};
declare const process: {
  exit(code?: number): never;
};
"@
    [System.IO.File]::WriteAllText($ambientPath, $ambientDts, $utf8NoBom)

    $harnessPath = Join-Path $tempDir "verify_constitutional_invariants.ts"
    $harnessTs = @"
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvidenceAuthenticator } from "../src/verification/EvidenceAuthenticator.js";
import { ExternalCheckpoint } from "../src/verification/ExternalCheckpoint.js";
import { TelemetryCheckpointBridge } from "../src/verification/TelemetryCheckpointBridge.js";
import { PunaAccountabilityLedger } from "../src/accountability/PunaAccountabilityLedger.js";
import { PunaStateTransitionGuard } from "../src/accountability/PunaStateTransitionGuard.js";

async function main(): Promise<void> {
  const workDir = mkdtempSync(join(tmpdir(), "aroha-v35-ledger-"));
  const ledgerPath = join(workDir, "puna_audit.jsonl");

  try {
    const auth = new EvidenceAuthenticator({ maxAgeMs: 5_000 });
    const checkpoint = new ExternalCheckpoint(auth);

    // 1. Article II.3: Stale evidence quarantines by default
    const staleArtifact = {
      id: "ev-stale-default-01",
      kind: "sensor_frame",
      source: "tailscale-node-01",
      observedAt: new Date(Date.now() - 30_000).toISOString(),
      payload: { freqHz: 408.3 },
    };

    const staleQuarantined = await checkpoint.evaluate({
      checkpointId: "cp-stale-default-01",
      actor: "aroha-runtime",
      fromState: "INIT",
      toState: "CALIBRATED",
      artifact: staleArtifact,
    });
    assert.equal(staleQuarantined.outcome, "QUARANTINED");
    assert.equal(staleQuarantined.allowed, false);

    const staleExplicitReject = await checkpoint.evaluate({
      checkpointId: "cp-stale-explicit-reject-01",
      actor: "aroha-runtime",
      fromState: "INIT",
      toState: "CALIBRATED",
      artifact: staleArtifact,
      allowQuarantineOnStale: false,
    });
    assert.equal(staleExplicitReject.outcome, "REJECTED");

    // 2. Article III.1-III.3: ChangeRecord persistence & circuit breaker clearDegradedState()
    const ledger = new PunaAccountabilityLedger(ledgerPath);
    const guard = new PunaStateTransitionGuard({
      initialState: "INIT",
      ledger,
      maxDegradedBeforeTrip: 3,
    });

    const freshApproved = await checkpoint.evaluate({
      checkpointId: "cp-commit-01",
      actor: "aroha-runtime",
      fromState: "INIT",
      toState: "ACTIVE",
      artifact: {
        id: "ev-fresh-01",
        kind: "sensor_frame",
        source: "tailscale-node-01",
        observedAt: new Date().toISOString(),
        payload: { freqHz: 408.3 },
      },
    });
    const commitResult = guard.evaluateDecision(freshApproved);
    assert.equal(commitResult.action, "COMMITTED");
    assert.equal(commitResult.currentState, "ACTIVE");
    assert.equal(commitResult.changeRecord.outcome, "COMMITTED");

    guard.evaluateDecision(staleQuarantined);
    const invalidRejected = await checkpoint.evaluate({
      checkpointId: "cp-reject-02",
      actor: "aroha-runtime",
      fromState: "ACTIVE",
      toState: "LOCKED",
      artifact: {
        id: "",
        kind: "sensor_frame",
        source: "tailscale-node-01",
        observedAt: new Date().toISOString(),
        payload: null,
      },
    });
    guard.evaluateDecision(invalidRejected);
    const tripResult = guard.evaluateDecision(invalidRejected);
    assert.equal(tripResult.circuitTripped, true);
    assert.equal(guard.isTripped(), true);

    const validWhileTripped = await checkpoint.evaluate({
      checkpointId: "cp-blocked-while-tripped-01",
      actor: "aroha-runtime",
      fromState: "ACTIVE",
      toState: "LOCKED",
      artifact: {
        id: "ev-fresh-02",
        kind: "sensor_frame",
        source: "tailscale-node-01",
        observedAt: new Date().toISOString(),
        payload: { freqHz: 432.0 },
      },
    });
    const halted = guard.evaluateDecision(validWhileTripped);
    assert.equal(halted.committed, false);
    assert.ok(halted.reasons.includes("CIRCUIT_BREAKER_TRIPPED"));

    guard.clearDegradedState();
    assert.equal(guard.isTripped(), false);
    const recovered = guard.evaluateDecision(validWhileTripped);
    assert.equal(recovered.committed, true);
    assert.equal(recovered.currentState, "LOCKED");

    // 3. TelemetryCheckpointBridge end-to-end check
    const bridge = new TelemetryCheckpointBridge({ checkpoint, guard });
    const bridgeOut = await bridge.processTelemetry({
      eventId: "telem-01",
      channel: "maramataka_checkin",
      nodeSource: "starmaps13-ui",
      actor: "aroha-operator",
      toState: "VERIFIED",
      payload: { phase: "Whiro", coherent: true },
    });
    assert.equal(bridgeOut.decision.outcome, "APPROVED");
    assert.equal(bridgeOut.transition.committed, true);
    assert.equal(guard.getCurrentState(), "VERIFIED");

    // 4. JSONL reload & embedded PunaChangeRecord tamper detection
    const reloaded = new PunaAccountabilityLedger(ledgerPath);
    const validReport = reloaded.reloadAndVerify();
    assert.equal(validReport.valid, true);
    assert.equal(validReport.entryCount, 7);
    assert.equal(reloaded.getChangeRecords().length, 7);

    const rawLines = readFileSync(ledgerPath, "utf8").trim().split(/\r?\n/);
    const firstEntry = JSON.parse(rawLines[0]);
    firstEntry.changeRecord.diffSummary = "TAMPERED_SUMMARY";
    rawLines[0] = JSON.stringify(firstEntry);
    writeFileSync(ledgerPath, rawLines.join("\n") + "\n", "utf8");

    const tamperedReport = reloaded.reloadAndVerify();
    assert.equal(tamperedReport.valid, false);
    assert.equal(tamperedReport.brokenAtSeq, 1);

    console.log("[PASS] Constitutional invariants & TelemetryCheckpointBridge verified (7 JSONL entries + tamper detection).");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
"@
    [System.IO.File]::WriteAllText($harnessPath, $harnessTs, $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $distDir "package.json"), '{"type":"module"}', $utf8NoBom)

    $tsconfigPath = Join-Path $tempDir "tsconfig.json"
    $tsconfigJson = @"
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "rootDir": "..",
    "outDir": "./dist",
    "strict": true,
    "skipLibCheck": true
  },
  "include": [
    "./node_ambient.d.ts",
    "./verify_constitutional_invariants.ts",
    "../src/verification/EvidenceAuthenticator.ts",
    "../src/verification/ExternalCheckpoint.ts",
    "../src/verification/TelemetryCheckpointBridge.ts",
    "../src/accountability/PunaChangeRecord.ts",
    "../src/accountability/PunaAccountabilityLedger.ts",
    "../src/accountability/PunaStateTransitionGuard.ts"
  ]
}
"@
    [System.IO.File]::WriteAllText($tsconfigPath, $tsconfigJson, $utf8NoBom)

    & $localTsc -p $tsconfigPath
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed to compile constitutional invariant harness (exit $LASTEXITCODE)."
        exit $LASTEXITCODE
    }

    $compiledJs = Get-ChildItem -Path $distDir -Recurse -Filter "verify_constitutional_invariants.js" | Select-Object -First 1
    if (-not $compiledJs) {
        Write-Error "Compiled verify_constitutional_invariants.js not found in $distDir"
        exit 1
    }

    & node $compiledJs.FullName
    exit $LASTEXITCODE
} finally {
    if (Test-Path $tempDir) {
        Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}