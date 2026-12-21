const assert = require('assert');
const path = require('path');

const buildDir = process.argv[2];
if (!buildDir) {
  process.stderr.write('Missing buildDir argument\n');
  process.exit(1);
}

const { LivingStateEngine } = require(path.join(buildDir, 'living_state', 'LivingStateEngine.js'));
const { MauriHomeostasisEngine } = require(path.join(buildDir, 'homeostasis', 'MauriHomeostasisEngine.js'));

const t0 = 1766362000000;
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
  60000
);

const coherentOutcome = livingEngine.proposeTransition({
  actor: 'p5-verify',
  reason: 'nominal-harmonic-state',
  proposedAtMs: t0 + 1000,
  acoustic: { baseFrequencyHz: 432.0, gainNormalized: 0.35 },
});

const auditLog = [];
const mauriEngine = new MauriHomeostasisEngine(
  {
    maxEffectiveGain: 0.85,
    maxMeshJitterMs: 120,
    maxLoadRatio: 0.85,
    maxConsecutiveDegraded: 3,
    circuitCooldownMs: 30000,
    probationRequiredSuccesses: 2,
  },
  (record) => auditLog.push(record)
);

// Test 1: Nominal sample maintains HARMONIC_EQUILIBRIUM
const v1 = mauriEngine.evaluate({
  observedAtMs: t0 + 1000,
  harmonicSaturationRatio: 0.1,
  systemLoadRatio: 0.3,
  meshJitterMs: 15,
  transitionOutcome: coherentOutcome,
});
assert.strictEqual(v1.state, 'HARMONIC_EQUILIBRIUM');
assert.strictEqual(v1.directives.allowStateMutations, true);
assert.strictEqual(v1.consecutiveDegradedCount, 0);

// Test 2: Harmonic saturation ceiling triggers DAMPENING_ACTIVE and clamps gain
const v2 = mauriEngine.evaluate({
  observedAtMs: t0 + 2000,
  harmonicSaturationRatio: 1.6,
  systemLoadRatio: 0.35,
  meshJitterMs: 20,
  transitionOutcome: coherentOutcome,
});
assert.strictEqual(v2.state, 'DAMPENING_ACTIVE');
assert.strictEqual(v2.consecutiveDegradedCount, 1);
assert.ok(v2.reasonCodes.includes('HARMONIC_SATURATION_CEILING'));
assert.ok(v2.directives.gainCeilingNormalized <= 0.33);

// Test 3: 3 consecutive degraded samples trip CIRCUIT_OPEN and block mutations
mauriEngine.evaluate({
  observedAtMs: t0 + 3000,
  harmonicSaturationRatio: 0.1,
  systemLoadRatio: 0.35,
  meshJitterMs: 200,
  transitionOutcome: coherentOutcome,
});

const v4 = mauriEngine.evaluate({
  observedAtMs: t0 + 4000,
  harmonicSaturationRatio: 0.1,
  systemLoadRatio: 0.95,
  meshJitterMs: 20,
  transitionOutcome: coherentOutcome,
});
assert.strictEqual(v4.state, 'CIRCUIT_OPEN');
assert.strictEqual(v4.consecutiveDegradedCount, 3);
assert.strictEqual(v4.directives.allowStateMutations, false);
assert.ok(v4.reasonCodes.includes('CONSECUTIVE_DEGRADATION_BREAKER_TRIPPED'));

// Cooldown guard blocks premature recovery
const v5 = mauriEngine.evaluate({
  observedAtMs: t0 + 9000,
  harmonicSaturationRatio: 0.1,
  systemLoadRatio: 0.25,
  meshJitterMs: 10,
  transitionOutcome: coherentOutcome,
});
assert.strictEqual(v5.state, 'CIRCUIT_OPEN');
assert.ok(v5.reasonCodes.includes('CIRCUIT_COOLDOWN_ACTIVE'));

// Test 4: Cooldown + 2 healthy probes transition RECOVERY_PROBATION -> HARMONIC_EQUILIBRIUM
const v6 = mauriEngine.evaluate({
  observedAtMs: t0 + 35000,
  harmonicSaturationRatio: 0.1,
  systemLoadRatio: 0.25,
  meshJitterMs: 10,
  transitionOutcome: coherentOutcome,
});
assert.strictEqual(v6.state, 'RECOVERY_PROBATION');
assert.strictEqual(v6.probationSuccessCount, 1);

const v7 = mauriEngine.evaluate({
  observedAtMs: t0 + 36000,
  harmonicSaturationRatio: 0.1,
  systemLoadRatio: 0.25,
  meshJitterMs: 10,
  transitionOutcome: coherentOutcome,
});
assert.strictEqual(v7.state, 'HARMONIC_EQUILIBRIUM');
assert.ok(v7.reasonCodes.includes('PROBATION_COMPLETED_EQUILIBRIUM_RESTORED'));

// Test 5: Puna audit sink captured all 7 evaluations with matching snapshotHash
assert.strictEqual(auditLog.length, 7);
assert.strictEqual(auditLog[6].snapshotHash, coherentOutcome.activeSnapshot.hash);

process.stdout.write('PRIORITY_5_MAURI_HOMEOSTASIS_VERIFICATION: ALL 5 INVARIANTS PASSED\n');