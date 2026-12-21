const assert = require('assert');
const path = require('path');

const buildDir = process.argv[2];
if (!buildDir) {
  process.stderr.write('Missing buildDir argument\n');
  process.exit(1);
}

const { LivingStateEngine } = require(path.join(buildDir, 'living_state', 'LivingStateEngine.js'));
const { KnowledgeGraphEngine } = require(path.join(buildDir, 'knowledge_graph', 'KnowledgeGraphEngine.js'));

const t0 = 1766363000000;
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

const auditRecords = [];
const kg = new KnowledgeGraphEngine((rec) => auditRecords.push(rec));

// Test 1: Ingesting LivingStateSnapshot + Mauri state builds deterministic provenance graph
const snap = livingEngine.getCurrentSnapshot();
const ingested = kg.ingestLivingStateSnapshot(snap, 'HARMONIC_EQUILIBRIUM', 0.98, 'p6-verify');
assert.strictEqual(ingested.snapshotNodeId, `snap:${snap.hash}`);
assert.strictEqual(ingested.chainHash, kg.getChainHash());
assert.strictEqual(kg.verifyGraphChainIntegrity().valid, true);

const hood = kg.queryNeighborhood(ingested.snapshotNodeId, t0 + 5000, 0.5);
assert.strictEqual(hood.activeNodes.length, 4);
assert.strictEqual(hood.edges.length, 3);
assert.strictEqual(hood.quarantinedNodeIds.length, 0);

// Test 2: Article II provenance guard rejects missing hash or invalid confidence
assert.throws(() => {
  kg.upsertNode({
    id: 'concept:unverified',
    kind: 'CONCEPT_NODE',
    label: 'Unverified Claim',
    provenanceHash: '',
    confidenceWeight: 0.9,
    recordedAtMs: t0,
    ttlMs: 60000,
    metadata: {},
  });
}, /ARTICLE_II_MISSING_PROVENANCE_HASH/);

assert.throws(() => {
  kg.upsertNode({
    id: 'concept:bad-weight',
    kind: 'CONCEPT_NODE',
    label: 'Overconfident Claim',
    provenanceHash: snap.hash,
    confidenceWeight: 1.5,
    recordedAtMs: t0,
    ttlMs: 60000,
    metadata: {},
  });
}, /INVALID_CONFIDENCE_WEIGHT/);

// Test 3: Article II TTL expiry quarantines stale nodes without deleting provenance
const staleHood = kg.queryNeighborhood(ingested.snapshotNodeId, t0 + 60001, 0.5);
assert.strictEqual(staleHood.activeNodes.length, 0);
assert.strictEqual(staleHood.quarantinedNodeIds.length, 4);

// Test 4: Tamper detection catches direct mutation of stored node metadata
const exportedBeforeTamper = kg.exportRelationalPayload(t0 + 1000);
assert.strictEqual(exportedBeforeTamper.nodes.length, 5);

const storedPhase = kg.getNode('maramataka:15:Rakaunui');
storedPhase.metadata.lunarDayIndex = 29;
const integrityAfterTamper = kg.verifyGraphChainIntegrity();
assert.strictEqual(integrityAfterTamper.valid, false);

// Test 5: Audit sink captured all node, edge, and snapshot ingest operations
const ingestEvents = auditRecords.filter((r) => r.operation === 'INGEST_SNAPSHOT');
assert.strictEqual(ingestEvents.length, 1);
assert.strictEqual(ingestEvents[0].provenanceHash, snap.hash);

process.stdout.write('PRIORITY_6_KNOWLEDGE_GRAPH_VERIFICATION: ALL 5 INVARIANTS PASSED\n');