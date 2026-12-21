const assert = require('assert');
const path = require('path');

const buildDir = process.argv[2];
if (!buildDir) {
  process.stderr.write('Missing buildDir argument\n');
  process.exit(1);
}

const {
  AiGovernanceEngine,
  computeExpectedSignOffHash,
} = require(path.join(buildDir, 'governance', 'AiGovernanceEngine.js'));

const t0 = 1766365000000;
const snapHash = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const payloadHash = 'f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f';

const auditLog = [];
const gov = new AiGovernanceEngine((rec) => auditLog.push(rec));

gov.registerAgent({
  agentId: 'hermes-chladni-agent',
  roleLabel: 'Chladni & Resonance Operator',
  grantedScopes: ['READ_TELEMETRY', 'PROPOSE_LIVING_STATE', 'EXECUTE_RESONANCE_LAB'],
  maxAutonomousRiskTier: 'ELEVATED',
  active: true,
});

// Test 1: Permitted ELEVATED action within granted scope & HARMONIC_EQUILIBRIUM
const d1 = gov.evaluateProposal({
  proposalId: 'prop-001',
  agentId: 'hermes-chladni-agent',
  requiredScope: 'PROPOSE_LIVING_STATE',
  riskTier: 'ELEVATED',
  targetResource: 'living_state:acoustic',
  payloadHash,
  livingStateSnapshotHash: snapHash,
  mauriState: 'HARMONIC_EQUILIBRIUM',
  requestedAtMs: t0 + 1000,
});
assert.strictEqual(d1.verdict, 'PERMITTED');

// Test 2: Undeclared capability scope triggers DENIED_CONSTITUTIONAL_VIOLATION
const d2 = gov.evaluateProposal({
  proposalId: 'prop-002',
  agentId: 'hermes-chladni-agent',
  requiredScope: 'MUTATE_KNOWLEDGE_GRAPH',
  riskTier: 'LOW',
  targetResource: 'knowledge_graph:nodes',
  payloadHash,
  livingStateSnapshotHash: snapHash,
  mauriState: 'HARMONIC_EQUILIBRIUM',
  requestedAtMs: t0 + 2000,
});
assert.strictEqual(d2.verdict, 'DENIED_CONSTITUTIONAL_VIOLATION');
assert.ok(d2.reasonCodes.includes('SCOPE_NOT_GRANTED'));

// Test 3: CRITICAL risk tier requires valid non-expired human sign-off attestation
const d3Escalated = gov.evaluateProposal({
  proposalId: 'prop-003',
  agentId: 'hermes-chladni-agent',
  requiredScope: 'EXECUTE_RESONANCE_LAB',
  riskTier: 'CRITICAL',
  targetResource: 'resonance_lab:high_gain_sweep',
  payloadHash,
  livingStateSnapshotHash: snapHash,
  mauriState: 'HARMONIC_EQUILIBRIUM',
  requestedAtMs: t0 + 3000,
});
assert.strictEqual(d3Escalated.verdict, 'ESCALATE_HUMAN_SIGNOFF');
assert.ok(d3Escalated.reasonCodes.includes('HUMAN_SIGNOFF_REQUIRED'));

const validSig = computeExpectedSignOffHash('steward-root', payloadHash, t0 + 3500, 30000);
const d3Approved = gov.evaluateProposal({
  proposalId: 'prop-004',
  agentId: 'hermes-chladni-agent',
  requiredScope: 'EXECUTE_RESONANCE_LAB',
  riskTier: 'CRITICAL',
  targetResource: 'resonance_lab:high_gain_sweep',
  payloadHash,
  livingStateSnapshotHash: snapHash,
  mauriState: 'HARMONIC_EQUILIBRIUM',
  requestedAtMs: t0 + 4000,
  humanSignOff: {
    approverId: 'steward-root',
    actionDigest: payloadHash,
    issuedAtMs: t0 + 3500,
    ttlMs: 30000,
    signatureHash: validSig,
  },
});
assert.strictEqual(d3Approved.verdict, 'PERMITTED');
assert.ok(d3Approved.reasonCodes.includes('HUMAN_SIGNOFF_VERIFIED'));

// Expired human sign-off is rejected
const d3Expired = gov.evaluateProposal({
  proposalId: 'prop-005',
  agentId: 'hermes-chladni-agent',
  requiredScope: 'EXECUTE_RESONANCE_LAB',
  riskTier: 'CRITICAL',
  targetResource: 'resonance_lab:high_gain_sweep',
  payloadHash,
  livingStateSnapshotHash: snapHash,
  mauriState: 'HARMONIC_EQUILIBRIUM',
  requestedAtMs: t0 + 40000,
  humanSignOff: {
    approverId: 'steward-root',
    actionDigest: payloadHash,
    issuedAtMs: t0 + 3500,
    ttlMs: 30000,
    signatureHash: validSig,
  },
});
assert.strictEqual(d3Expired.verdict, 'ESCALATE_HUMAN_SIGNOFF');
assert.ok(d3Expired.reasonCodes.includes('HUMAN_SIGNOFF_EXPIRED_OR_FUTURE'));

// Test 4: Mauri CIRCUIT_OPEN halts mutating actions with DENIED_MAURI_CIRCUIT_OPEN
const d4Circuit = gov.evaluateProposal({
  proposalId: 'prop-006',
  agentId: 'hermes-chladni-agent',
  requiredScope: 'PROPOSE_LIVING_STATE',
  riskTier: 'LOW',
  targetResource: 'living_state:acoustic',
  payloadHash,
  livingStateSnapshotHash: snapHash,
  mauriState: 'CIRCUIT_OPEN',
  requestedAtMs: t0 + 41000,
});
assert.strictEqual(d4Circuit.verdict, 'DENIED_MAURI_CIRCUIT_OPEN');
assert.ok(d4Circuit.reasonCodes.includes('MAURI_CIRCUIT_BREAKER_BLOCKS_MUTATION'));

// Test 5: Decision SHA-256 chain integrity & audit sink completeness
assert.strictEqual(auditLog.length, 6);
assert.deepStrictEqual(gov.verifyDecisionChainIntegrity(), {
  valid: true,
  brokenAtIndex: null,
});

process.stdout.write('PRIORITY_8_AI_GOVERNANCE_VERIFICATION: ALL 5 INVARIANTS PASSED\n');