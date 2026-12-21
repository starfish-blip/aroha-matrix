const assert = require('assert');
const path = require('path');

const buildDir = process.argv[2];
if (!buildDir) {
  process.stderr.write('Missing buildDir argument\n');
  process.exit(1);
}

const { LivingStateEngine } = require(path.join(buildDir, 'living_state', 'LivingStateEngine.js'));
const { KnowledgeGraphEngine } = require(path.join(buildDir, 'knowledge_graph', 'KnowledgeGraphEngine.js'));
const { ResonanceLaboratoryEngine } = require(path.join(buildDir, 'resonance_lab', 'ResonanceLaboratoryEngine.js'));

const t0 = 1766364000000;
const livingEngine = new LivingStateEngine(
  {
    baseFrequencyHz: 408.3,
    binauralOffsetHz: 7.83,
    chladniModeM: 3,
    chladniModeN: 5,
    gainNormalized: 0.35,
  },
  {
    phaseName: 'Rakaunui',
    lunarDayIndex: 15,
    illuminationRatio: 0.96,
    epochIso: '2026-12-22T00:00:00.000Z',
  },
  [],
  t0,
  120000
);

const snap = livingEngine.getCurrentSnapshot();
const kg = new KnowledgeGraphEngine();
const auditRecords = [];
const lab = new ResonanceLaboratoryEngine(kg, (rec) => auditRecords.push(rec));

// Test 1: Verified resonance run computes deterministic digest & ingests into KnowledgeGraph
const baseProposal = {
  actor: 'p7-verify',
  label: 'Schumann-408.3-Morse-Chladni-3x5',
  seed: 'aroha-seed-001',
  executedAtMs: t0 + 1000,
  ttlMs: 120000,
  livingStateSnapshotHash: snap.hash,
  mauriState: 'HARMONIC_EQUILIBRIUM',
  dichotic: {
    leftCarrierHz: 404.385,
    rightCarrierHz: 412.215,
    beatFrequencyHz: 7.83,
    gainNormalized: 0.35,
    morseOvertoneEnabled: true,
    morseOvertoneHz: 408.3,
  },
  chladni: {
    modeM: 3,
    modeN: 5,
    plateAspectRatio: 1.0,
  },
};

const run1 = lab.executeExperiment(baseProposal);
assert.strictEqual(run1.verdict, 'VERIFIED_RESONANCE');
assert.strictEqual(run1.metrics.nodalIndexRatio, 0.6);
assert.strictEqual(run1.metrics.eigenvalueProxy, 34);
assert.strictEqual(run1.metrics.harmonicIntervalLabel, '3:5 Major Sixth');
assert.ok(run1.graphNodeId !== null);
assert.strictEqual(kg.verifyGraphChainIntegrity().valid, true);

// Re-running with identical seed & physics yields identical reproducibilityDigest
const run1Replay = lab.executeExperiment({
  ...baseProposal,
  executedAtMs: t0 + 2000,
});
assert.strictEqual(run1Replay.reproducibilityDigest, run1.reproducibilityDigest);
assert.strictEqual(run1Replay.experimentId, run1.experimentId);

// Test 2: Dichotic beat mismatch rejects experiment & leaves KnowledgeGraph untouched
const graphHashBeforeBadRun = kg.getChainHash();
const badBeatRun = lab.executeExperiment({
  ...baseProposal,
  label: 'Drifted-Beat-Run',
  seed: 'aroha-seed-002',
  executedAtMs: t0 + 3000,
  dichotic: {
    ...baseProposal.dichotic,
    rightCarrierHz: 420.0,
    beatFrequencyHz: 7.83,
  },
});
assert.strictEqual(badBeatRun.verdict, 'BEAT_DRIFT_OUT_OF_BAND');
assert.strictEqual(badBeatRun.graphNodeId, null);
assert.ok(badBeatRun.reasonCodes.includes('DICHOTIC_BEAT_MISMATCH_OR_OUT_OF_BAND'));
assert.strictEqual(kg.getChainHash(), graphHashBeforeBadRun);

// Test 3: Degenerate square-plate Chladni diagonal mode (4, 4) is caught
const degenerateRun = lab.executeExperiment({
  ...baseProposal,
  label: 'Degenerate-Square-4x4',
  seed: 'aroha-seed-003',
  executedAtMs: t0 + 4000,
  chladni: {
    modeM: 4,
    modeN: 4,
    plateAspectRatio: 1.0,
  },
});
assert.strictEqual(degenerateRun.verdict, 'DEGENERATE_CHLADNI_MODE');
assert.strictEqual(degenerateRun.graphNodeId, null);
assert.ok(degenerateRun.reasonCodes.includes('SQUARE_PLATE_DEGENERATE_DIAGONAL_MODE'));

// Test 4: Mauri CIRCUIT_OPEN halts execution with MAURI_BLOCKED
const blockedRun = lab.executeExperiment({
  ...baseProposal,
  label: 'Circuit-Open-Run',
  seed: 'aroha-seed-004',
  executedAtMs: t0 + 5000,
  mauriState: 'CIRCUIT_OPEN',
});
assert.strictEqual(blockedRun.verdict, 'MAURI_BLOCKED');
assert.strictEqual(blockedRun.graphNodeId, null);
assert.ok(blockedRun.reasonCodes.includes('MAURI_CIRCUIT_BREAKER_OPEN'));

// Test 5: Audit sink captured all 5 runs with matching KnowledgeGraph chainHash
assert.strictEqual(auditRecords.length, 5);
assert.strictEqual(auditRecords[4].graphChainHash, kg.getChainHash());

process.stdout.write('PRIORITY_7_RESONANCE_LAB_VERIFICATION: ALL 5 INVARIANTS PASSED\n');