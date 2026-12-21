const assert = require('assert');
const path = require('path');

const buildDir = process.argv[2];
if (!buildDir) {
  process.stderr.write('Missing buildDir argument\n');
  process.exit(1);
}

const { LivingStateEngine } = require(path.join(buildDir, 'LivingStateEngine.js'));
const { PunaLivingStateBridge } = require(path.join(buildDir, 'PunaLivingStateBridge.js'));

const t0 = 1766361600000;
const engine = new LivingStateEngine(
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
  [
    {
      nodeId: 'teabagged-win11',
      transport: 'local',
      lastHeartbeatMs: t0,
      latencyMs: 0,
    },
  ],
  t0,
  60000
);

const auditRecords = [];
const bridge = new PunaLivingStateBridge(engine, (rec) => auditRecords.push(rec));

// Test 1: Valid transition commits and links SHA-256 prevHash
const genesis = engine.getCurrentSnapshot();
assert.strictEqual(genesis.sequence, 0);
assert.strictEqual(genesis.verdict, 'COHERENT');

const validOutcome = bridge.applyWithAccountability({
  actor: 'verify-suite',
  reason: 'harmonic-shift-432',
  proposedAtMs: t0 + 5000,
  acoustic: { baseFrequencyHz: 432.0, chladniModeM: 4, chladniModeN: 6 },
});

assert.strictEqual(validOutcome.accepted, true);
assert.strictEqual(validOutcome.verdict, 'COHERENT');
assert.strictEqual(validOutcome.activeSnapshot.sequence, 1);
assert.strictEqual(validOutcome.activeSnapshot.prevHash, genesis.hash);

// Test 2: Out-of-bounds values trigger ROLLBACK_REQUIRED without advancing sequence
const badOutcome = bridge.applyWithAccountability({
  actor: 'verify-suite',
  reason: 'invalid-frequency-and-lunar-day',
  proposedAtMs: t0 + 10000,
  acoustic: { baseFrequencyHz: -50 },
  maramataka: { lunarDayIndex: 35 },
});

assert.strictEqual(badOutcome.accepted, false);
assert.strictEqual(badOutcome.verdict, 'ROLLBACK_REQUIRED');
assert.ok(badOutcome.reasonCodes.includes('INVALID_BASE_FREQUENCY_HZ'));
assert.ok(badOutcome.reasonCodes.includes('INVALID_MARAMATAKA_DAY_INDEX'));
assert.strictEqual(engine.getCurrentSnapshot().hash, validOutcome.activeSnapshot.hash);
assert.strictEqual(engine.getCurrentSnapshot().sequence, 1);

// Test 3: Article II TTL expiration triggers QUARANTINED
const freshCheck = engine.evaluateFreshness(t0 + 5000 + 30000);
assert.strictEqual(freshCheck.isFresh, true);
assert.strictEqual(freshCheck.verdict, 'COHERENT');

const staleCheck = engine.evaluateFreshness(t0 + 5000 + 60001);
assert.strictEqual(staleCheck.isFresh, false);
assert.strictEqual(staleCheck.verdict, 'QUARANTINED');

// Test 4: Tamper detection across snapshot chain
assert.deepStrictEqual(engine.verifyChainIntegrity(), {
  valid: true,
  brokenAtSequence: null,
});

const internalHistory = engine.history;
internalHistory[1].acoustic.baseFrequencyHz = 999.9;
const tamperedResult = engine.verifyChainIntegrity();
assert.strictEqual(tamperedResult.valid, false);
assert.strictEqual(tamperedResult.brokenAtSequence, 1);

// Test 5: Puna audit sink captured both committed and rolled-back transitions
assert.strictEqual(auditRecords.length, 2);
assert.strictEqual(auditRecords[0].committed, true);
assert.strictEqual(auditRecords[1].committed, false);
assert.strictEqual(auditRecords[1].verdict, 'ROLLBACK_REQUIRED');

process.stdout.write('PRIORITY_4_LIVING_STATE_VERIFICATION: ALL 5 INVARIANTS PASSED\n');