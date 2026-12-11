import type { PunaChangeRecord } from "./PunaChangeRecord.ts";

export function validateChange(
  record: PunaChangeRecord
) {
  const failures: string[] = [];

  if (!record.id) failures.push("Missing change ID");
  if (!record.reason?.trim()) failures.push("Missing reason");
  if (!record.objective?.trim()) failures.push("Missing objective");
  if (!record.previousStateId) failures.push("Missing previous state");
  if (!record.provenanceId) failures.push("Missing provenance");

  if (!record.evidence?.length) {
    failures.push("Missing supporting evidence");
  }

  if (record.evidence?.some(e => !e.sourceId || !e.supports)) {
    failures.push("Incomplete evidence reference");
  }

  if (record.evidence?.some(e => e.verified !== true)) {
    failures.push("Unverified supporting evidence");
  }

  for (const [name, result] of Object.entries(record.axioms)) {
    if (result !== "PASS") {
      failures.push(`Axiom ${name}: ${result}`);
    }
  }

  return {
    valid: failures.length === 0,
    failures
  };
}
