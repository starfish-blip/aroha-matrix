import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import type {
  CheckpointDecisionListener,
  CheckpointOutcome,
  ExternalCheckpointDecision,
} from "../verification/ExternalCheckpoint.js";
import {
  PunaChangeRecord,
  validatePunaChangeRecord,
} from "./PunaChangeRecord.js";

export interface PunaLedgerEntry {
  seq: number;
  recordedAt: string;
  checkpointId: string;
  actor: string;
  fromState: string;
  toState: string;
  outcome: CheckpointOutcome;
  allowed: boolean;
  evidenceId: string;
  evidenceDigest: string;
  reasons: string[];
  prevHash: string;
  entryHash: string;
  changeRecord?: PunaChangeRecord;
}

export interface LedgerVerificationReport {
  valid: boolean;
  entryCount: number;
  brokenAtSeq?: number;
  reason?: string;
}

const GENESIS_HASH = "0".repeat(64);

export function computeLedgerEntryHash(entry: Omit<PunaLedgerEntry, "entryHash">): string {
  const payload: Record<string, unknown> = {
    seq: entry.seq,
    recordedAt: entry.recordedAt,
    checkpointId: entry.checkpointId,
    actor: entry.actor,
    fromState: entry.fromState,
    toState: entry.toState,
    outcome: entry.outcome,
    allowed: entry.allowed,
    evidenceId: entry.evidenceId,
    evidenceDigest: entry.evidenceDigest,
    reasons: entry.reasons,
    prevHash: entry.prevHash,
  };

  if (entry.changeRecord !== undefined) {
    payload.changeRecord = entry.changeRecord;
  }

  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

export class PunaAccountabilityLedger implements CheckpointDecisionListener {
  private readonly filePath: string;
  private entries: PunaLedgerEntry[] = [];

  constructor(filePath: string) {
    this.filePath = filePath;
    mkdirSync(dirname(this.filePath), { recursive: true });
    if (!existsSync(this.filePath)) {
      writeFileSync(this.filePath, "", "utf8");
    } else {
      const report = this.reloadAndVerify();
      if (!report.valid) {
        throw new Error(
          `PunaAccountabilityLedger integrity check failed at seq ${report.brokenAtSeq ?? "unknown"}: ${report.reason ?? "invalid chain"}`
        );
      }
    }
  }

  public getEntries(): readonly PunaLedgerEntry[] {
    return this.entries;
  }

  public getChangeRecords(): readonly PunaChangeRecord[] {
    const records: PunaChangeRecord[] = [];
    for (const entry of this.entries) {
      if (entry.changeRecord) {
        records.push(entry.changeRecord);
      }
    }
    return records;
  }

  public getHeadHash(): string {
    if (this.entries.length === 0) {
      return GENESIS_HASH;
    }
    return this.entries[this.entries.length - 1].entryHash;
  }

  public async onCheckpointDecision(decision: ExternalCheckpointDecision): Promise<void> {
    this.recordCheckpointDecision(decision);
  }

  public recordCheckpointDecision(
    decision: ExternalCheckpointDecision,
    changeRecord?: PunaChangeRecord
  ): PunaLedgerEntry {
    if (changeRecord !== undefined) {
      const check = validatePunaChangeRecord(changeRecord);
      if (!check.valid) {
        throw new Error(`Invalid PunaChangeRecord: ${check.errors.join("; ")}`);
      }
    }

    const seq = this.entries.length + 1;
    const prevHash = this.getHeadHash();
    const recordedAt = new Date().toISOString();

    const unsignedEntry: Omit<PunaLedgerEntry, "entryHash"> = {
      seq,
      recordedAt,
      checkpointId: decision.checkpointId,
      actor: decision.actor,
      fromState: decision.fromState,
      toState: decision.toState,
      outcome: decision.outcome,
      allowed: decision.allowed,
      evidenceId: decision.evidenceId,
      evidenceDigest: decision.evidenceDigest,
      reasons: [...decision.reasons],
      prevHash,
      ...(changeRecord !== undefined ? { changeRecord } : {}),
    };

    const entryHash = computeLedgerEntryHash(unsignedEntry);
    const entry: PunaLedgerEntry = { ...unsignedEntry, entryHash };

    appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, "utf8");
    this.entries.push(entry);
    return entry;
  }

  public reloadAndVerify(): LedgerVerificationReport {
    if (!existsSync(this.filePath)) {
      this.entries = [];
      return { valid: true, entryCount: 0 };
    }

    const raw = readFileSync(this.filePath, "utf8");
    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const parsed: PunaLedgerEntry[] = [];
    let expectedPrevHash = GENESIS_HASH;

    for (let i = 0; i < lines.length; i += 1) {
      let obj: unknown;
      try {
        obj = JSON.parse(lines[i]);
      } catch {
        return {
          valid: false,
          entryCount: parsed.length,
          brokenAtSeq: i + 1,
          reason: "MALFORMED_JSONL_LINE",
        };
      }

      if (!obj || typeof obj !== "object") {
        return {
          valid: false,
          entryCount: parsed.length,
          brokenAtSeq: i + 1,
          reason: "NON_OBJECT_LEDGER_ENTRY",
        };
      }

      const candidate = obj as PunaLedgerEntry;
      if (candidate.seq !== i + 1) {
        return {
          valid: false,
          entryCount: parsed.length,
          brokenAtSeq: i + 1,
          reason: `SEQUENCE_MISMATCH_EXPECTED_${i + 1}`,
        };
      }

      if (candidate.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          entryCount: parsed.length,
          brokenAtSeq: candidate.seq,
          reason: "PREV_HASH_CHAIN_BROKEN",
        };
      }

      if (candidate.changeRecord !== undefined) {
        const recordCheck = validatePunaChangeRecord(candidate.changeRecord);
        if (!recordCheck.valid) {
          return {
            valid: false,
            entryCount: parsed.length,
            brokenAtSeq: candidate.seq,
            reason: `CHANGE_RECORD_INVALID:${recordCheck.errors.join("|")}`,
          };
        }
      }

      const { entryHash, ...unsigned } = candidate;
      const expectedHash = computeLedgerEntryHash(unsigned);
      if (typeof entryHash !== "string" || entryHash !== expectedHash) {
        return {
          valid: false,
          entryCount: parsed.length,
          brokenAtSeq: candidate.seq,
          reason: "ENTRY_HASH_TAMPERED",
        };
      }

      parsed.push(candidate);
      expectedPrevHash = candidate.entryHash;
    }

    this.entries = parsed;
    return { valid: true, entryCount: parsed.length };
  }
}

export interface Priority4LivingStateAuditSummary {
  readonly layer: 'PRIORITY_4_LIVING_STATE';
  readonly committed: boolean;
  readonly verdict: string;
  readonly fromSequence: number;
  readonly toSequence: number;
  readonly toHash: string;
}

export function formatLivingStateLedgerTag(
  summary: Priority4LivingStateAuditSummary
): string {
  return `${summary.layer}:${summary.verdict}:seq=${summary.toSequence}:hash=${summary.toHash.slice(0, 12)}`;
}