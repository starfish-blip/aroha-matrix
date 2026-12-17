import { createHash } from "crypto";

export type PunaChangeOutcome =
  | "COMMITTED"
  | "ROLLED_BACK"
  | "REJECTED"
  | "QUARANTINED";

export interface PunaCheckpointRef {
  checkpointId: string;
  status: "APPROVED" | "REJECTED" | "QUARANTINED";
  evaluatedAt: string;
  reason?: string;
}

export interface PunaRollbackMeta {
  triggeredBy: string;
  reason: string;
  restoredStateHash: string;
  rolledBackAt: string;
}

export interface PunaChangeRecord {
  recordId: string;
  timestamp: string;
  actor: string;
  action: string;
  priorHash: string;
  payloadHash: string;
  recordHash: string;
  outcome: PunaChangeOutcome;
  checkpoint: PunaCheckpointRef;
  diffSummary: string;
  rollback?: PunaRollbackMeta;
}

export interface CreatePunaChangeRecordInput {
  recordId: string;
  actor: string;
  action: string;
  priorHash: string;
  payload: unknown;
  outcome: PunaChangeOutcome;
  checkpoint: PunaCheckpointRef;
  diffSummary: string;
  rollback?: PunaRollbackMeta;
  timestamp?: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => stableStringify(item)).join(",") + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return (
    "{" +
    keys
      .filter((k) => obj[k] !== undefined)
      .map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k]))
      .join(",") +
    "}"
  );
}

export function computeRecordHash(
  record: Omit<PunaChangeRecord, "recordHash">
): string {
  return sha256(stableStringify(record));
}

export function createPunaChangeRecord(
  input: CreatePunaChangeRecordInput
): PunaChangeRecord {
  const timestamp = input.timestamp ?? new Date().toISOString();
  const payloadHash = sha256(stableStringify(input.payload));

  const unsignedRecord: Omit<PunaChangeRecord, "recordHash"> = {
    recordId: input.recordId,
    timestamp,
    actor: input.actor,
    action: input.action,
    priorHash: input.priorHash,
    payloadHash,
    outcome: input.outcome,
    checkpoint: input.checkpoint,
    diffSummary: input.diffSummary,
    ...(input.rollback ? { rollback: input.rollback } : {}),
  };

  return {
    ...unsignedRecord,
    recordHash: computeRecordHash(unsignedRecord),
  };
}

export function validatePunaChangeRecord(
  candidate: unknown
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!candidate || typeof candidate !== "object") {
    return { valid: false, errors: ["Record must be a non-null object."] };
  }

  const r = candidate as Partial<PunaChangeRecord>;

  if (!r.recordId || typeof r.recordId !== "string") errors.push("Missing or invalid recordId.");
  if (!r.timestamp || typeof r.timestamp !== "string") errors.push("Missing or invalid timestamp.");
  if (!r.actor || typeof r.actor !== "string") errors.push("Missing or invalid actor.");
  if (!r.action || typeof r.action !== "string") errors.push("Missing or invalid action.");
  if (!r.priorHash || typeof r.priorHash !== "string") errors.push("Missing or invalid priorHash.");
  if (!r.payloadHash || typeof r.payloadHash !== "string") errors.push("Missing or invalid payloadHash.");
  if (!r.recordHash || typeof r.recordHash !== "string") errors.push("Missing or invalid recordHash.");
  if (!r.diffSummary || typeof r.diffSummary !== "string") errors.push("Missing or invalid diffSummary.");

  if (
    r.outcome !== "COMMITTED" &&
    r.outcome !== "ROLLED_BACK" &&
    r.outcome !== "REJECTED" &&
    r.outcome !== "QUARANTINED"
  ) {
    errors.push("Invalid outcome.");
  }

  if (!r.checkpoint || typeof r.checkpoint !== "object") {
    errors.push("Missing checkpoint reference.");
  } else {
    if (!r.checkpoint.checkpointId) errors.push("Missing checkpoint.checkpointId.");
    if (!r.checkpoint.evaluatedAt) errors.push("Missing checkpoint.evaluatedAt.");
  }

  if (errors.length === 0) {
    const { recordHash, ...unsignedPart } = r as PunaChangeRecord;
    const expectedHash = computeRecordHash(unsignedPart);
    if (recordHash !== expectedHash) {
      errors.push(`Hash mismatch: expected ${expectedHash}, got ${recordHash}.`);
    }
  }

  return { valid: errors.length === 0, errors };
}