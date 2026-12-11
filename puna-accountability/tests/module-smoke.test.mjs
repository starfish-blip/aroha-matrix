import test from "node:test";
import assert from "node:assert/strict";

import { validateChange } from "../ChangeValidator.ts";
import { calculateMauriShift } from "../MauriShiftCalculator.ts";
import { validateContinuity } from "../ContinuityGuard.ts";
import { validateProvenance } from "../ProvenanceGraph.ts";
import { assessTradeoffs } from "../TradeoffEngine.ts";
import { checkCommitAuthorization } from "../AuthorisationGate.ts";

function makeRecord() {
  return {
    id: "change-001",
    timestamp: "2026-12-11T00:00:00.000Z",
    previousStateId: "state-001",
    proposedStateId: "state-002",
    reason: "Improve validation",
    objective: "Make changes auditable",
    provenanceId: "source-chain-001",
    evidence: [
      {
        sourceId: "test-source-001",
        sourceType: "test",
        supports: "The proposed change is required",
        verified: true
      }
    ],
    axioms: {
      unity: "PASS",
      clarity: "PASS",
      growth: "PASS"
    },
    tradeoffs: {
      benefits: ["Improved traceability"],
      costs: ["Additional processing"],
      risks: ["Implementation defects"],
      alternatives: ["Keep current behaviour"]
    },
    mauriShift: {
      integrity: null,
      connectivity: null,
      clarity: null,
      capability: null,
      continuity: null,
      classification: "UNKNOWN"
    },
    status: "PROPOSED",
    validationResults: [],
    authorisedBy: null,
    previousRecordHash: null,
    recordHash: null
  };
}

test("complete change record passes validation", () => {
  const result = validateChange(makeRecord());
  assert.equal(result.valid, true);
  assert.deepEqual(result.failures, []);
});

test("missing reason fails validation", () => {
  const record = makeRecord();
  record.reason = "";

  const result = validateChange(record);
  assert.equal(result.valid, false);
  assert.ok(result.failures.includes("Missing reason"));
});

test("pending axiom fails validation", () => {
  const record = makeRecord();
  record.axioms.clarity = "PENDING";

  const result = validateChange(record);
  assert.equal(result.valid, false);
  assert.ok(result.failures.some(item => item.includes("Axiom clarity")));
});

test("empty provenance is rejected", () => {
  const result = validateProvenance([]);
  assert.equal(result.valid, false);
});

test("incomplete provenance relationship is rejected", () => {
  const result = validateProvenance([
    { sourceId: "source-1", claimId: "", relationship: "supports" }
  ]);
  assert.equal(result.valid, false);
});

test("missing trade-off categories produce warnings", () => {
  const result = assessTradeoffs({
    benefits: [],
    costs: [],
    risks: [],
    alternatives: []
  });

  assert.equal(result.complete, false);
  assert.equal(result.warnings.length, 4);
});

test("matching continuity identifiers pass", () => {
  const result = validateContinuity("state-001", "state-001", null, null);
  assert.equal(result.valid, true);
});

test("mismatched continuity identifiers fail", () => {
  const result = validateContinuity("state-001", "state-002", null, null);
  assert.equal(result.valid, false);
});

test("mauri shift calculation reports dimension changes", () => {
  const previous = {
    integrity: 2,
    connectivity: 3,
    clarity: 4,
    capability: 5,
    continuity: 6
  };

  const current = {
    integrity: 3,
    connectivity: 3,
    clarity: 2,
    capability: 5,
    continuity: 7
  };

  const result = calculateMauriShift(previous, current);

  assert.equal(result.shifts.integrity, 1);
  assert.equal(result.shifts.clarity, -2);
  assert.equal(result.classification, "MIXED");
});

test("unverified evidence prevents validation", () => {
  const record = makeRecord();
  record.evidence[0].verified = false;

  const result = validateChange(record);

  assert.equal(result.valid, false);
  assert.ok(result.failures.includes("Unverified supporting evidence"));
});
test("proposed change without authorisation cannot be committed", () => {
  const record = makeRecord();

  const result = checkCommitAuthorization(record);

  assert.equal(result.allowed, false);
  assert.ok(result.failures.includes("Change has not been authorised"));
  assert.ok(result.failures.includes("Missing authorising person"));
});

test("authorised change with a named approver passes the gate", () => {
  const record = makeRecord();
  record.status = "AUTHORISED";
  record.authorisedBy = "Human Reviewer";

  const result = checkCommitAuthorization(record);

  assert.equal(result.allowed, true);
  assert.deepEqual(result.failures, []);
});

test("rejected change cannot be committed even with an approver name", () => {
  const record = makeRecord();
  record.status = "REJECTED";
  record.authorisedBy = "Human Reviewer";

  const result = checkCommitAuthorization(record);

  assert.equal(result.allowed, false);
});

test("missing proposal base state fails continuity", () => {
  const result = validateContinuity("", "state-001", null, null);
  assert.equal(result.valid, false);
  assert.ok(result.failures.includes("Missing proposal base state"));
});

test("missing live state fails continuity", () => {
  const result = validateContinuity("state-001", "", null, null);
  assert.equal(result.valid, false);
  assert.ok(result.failures.includes("Missing current live state"));
});

test("historical record hash mismatch fails continuity", () => {
  const result = validateContinuity(
    "state-001",
    "state-001",
    "hash-old",
    "hash-expected"
  );

  assert.equal(result.valid, false);
  assert.ok(result.failures.includes("Historical record hash mismatch"));
});
