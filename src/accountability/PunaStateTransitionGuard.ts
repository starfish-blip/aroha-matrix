import {
  PunaChangeRecord,
  PunaChangeOutcome,
  PunaCheckpointRef,
  PunaRollbackMeta,
  createPunaChangeRecord,
  validatePunaChangeRecord,
} from "./PunaChangeRecord.js";
export type {
  PunaChangeRecord,
  PunaChangeOutcome,
  PunaCheckpointRef,
  PunaRollbackMeta,
};
export { createPunaChangeRecord, validatePunaChangeRecord };
import type {
  CheckpointDecisionListener,
  ExternalCheckpointDecision,
} from "../verification/ExternalCheckpoint.js";
import type { PunaAccountabilityLedger } from "./PunaAccountabilityLedger.js";

export type GuardAction = "COMMITTED" | "ROLLED_BACK";

export interface GuardTransitionResult {
  action: GuardAction;
  committed: boolean;
  currentState: string;
  consecutiveDegradedTransitions: number;
  circuitTripped: boolean;
  checkpointId: string;
  reasons: string[];
  changeRecord: PunaChangeRecord;
}

export class PunaStateTransitionGuard implements CheckpointDecisionListener {
  private currentState: string;
  private consecutiveDegradedTransitions = 0;
  private readonly maxDegradedBeforeTrip: number;
  private readonly ledger?: PunaAccountabilityLedger;
  private lastResult?: GuardTransitionResult;

  constructor(options: {
    initialState: string;
    ledger?: PunaAccountabilityLedger;
    maxDegradedBeforeTrip?: number;
  }) {
    this.currentState = options.initialState;
    this.ledger = options.ledger;
    this.maxDegradedBeforeTrip = options.maxDegradedBeforeTrip ?? 3;
  }

  public getCurrentState(): string {
    return this.currentState;
  }

  public getConsecutiveDegradedTransitions(): number {
    return this.consecutiveDegradedTransitions;
  }

  public isTripped(): boolean {
    return this.consecutiveDegradedTransitions >= this.maxDegradedBeforeTrip;
  }

  public clearDegradedState(): void {
    this.consecutiveDegradedTransitions = 0;
  }

  public getLastResult(): GuardTransitionResult | undefined {
    return this.lastResult;
  }

  public async onCheckpointDecision(decision: ExternalCheckpointDecision): Promise<void> {
    this.evaluateDecision(decision);
  }

  public evaluateDecision(decision: ExternalCheckpointDecision): GuardTransitionResult {
    const reasons: string[] = [...decision.reasons];
    let priorHash = "0".repeat(64);

    if (this.ledger) {
      const chainReport = this.ledger.reloadAndVerify();
      if (!chainReport.valid) {
        reasons.push(`LEDGER_INTEGRITY_FAILED:${chainReport.reason ?? "UNKNOWN"}`);
      }
      priorHash = this.ledger.getHeadHash();
    }

    if (this.isTripped()) {
      reasons.push("CIRCUIT_BREAKER_TRIPPED");
    }

    if (decision.fromState && decision.fromState !== this.currentState) {
      reasons.push(
        `STATE_MISMATCH_EXPECTED_${this.currentState}_GOT_${decision.fromState}`
      );
    }

    const canCommit =
      decision.allowed &&
      decision.outcome === "APPROVED" &&
      reasons.length === 0 &&
      !this.isTripped();

    const checkpointRef: PunaCheckpointRef = {
      checkpointId: decision.checkpointId,
      status: decision.outcome,
      evaluatedAt: decision.evaluatedAt,
      ...(reasons.length > 0 ? { reason: reasons.join("; ") } : {}),
    };

    if (canCommit) {
      const previousState = this.currentState;
      this.currentState = decision.toState;
      this.consecutiveDegradedTransitions = 0;

      const changeRecord = buildCommittedChangeRecord({
        recordId: `${decision.checkpointId}:commit`,
        actor: decision.actor,
        action: `TRANSITION:${previousState}->${decision.toState}`,
        priorHash,
        payload: {
          fromState: previousState,
          toState: decision.toState,
          evidenceId: decision.evidenceId,
          evidenceDigest: decision.evidenceDigest,
        },
        checkpoint: checkpointRef,
        diffSummary: `Committed state transition ${previousState} -> ${decision.toState}`,
      });

      if (this.ledger) {
        this.ledger.recordCheckpointDecision(decision, changeRecord);
      }

      const result: GuardTransitionResult = {
        action: "COMMITTED",
        committed: true,
        currentState: this.currentState,
        consecutiveDegradedTransitions: this.consecutiveDegradedTransitions,
        circuitTripped: false,
        checkpointId: decision.checkpointId,
        reasons: [],
        changeRecord,
      };
      this.lastResult = result;
      return result;
    }

    this.consecutiveDegradedTransitions += 1;
    if (
      this.consecutiveDegradedTransitions >= this.maxDegradedBeforeTrip &&
      !reasons.includes("DEGRADED_TRANSITION_THRESHOLD_REACHED")
    ) {
      reasons.push("DEGRADED_TRANSITION_THRESHOLD_REACHED");
    }

    const recordOutcome: PunaChangeOutcome =
      decision.outcome === "QUARANTINED"
        ? "QUARANTINED"
        : decision.outcome === "REJECTED"
          ? "REJECTED"
          : "ROLLED_BACK";

    const changeRecord =
      recordOutcome === "ROLLED_BACK"
        ? buildRolledBackChangeRecord({
            recordId: `${decision.checkpointId}:rolled_back`,
            actor: decision.actor,
            action: `TRANSITION:${decision.fromState}->${decision.toState}`,
            priorHash,
            payload: {
              fromState: decision.fromState,
              toState: decision.toState,
              evidenceId: decision.evidenceId,
              evidenceDigest: decision.evidenceDigest,
              reasons,
            },
            checkpoint: checkpointRef,
            diffSummary: `Rolled back state transition ${decision.fromState} -> ${decision.toState}`,
            rollback: {
              triggeredBy: "PunaStateTransitionGuard",
              reason: reasons.join("; ") || "Guard transition halted",
              restoredStateHash: priorHash,
              rolledBackAt: new Date().toISOString(),
            },
          })
        : createPunaChangeRecord({
            recordId: `${decision.checkpointId}:${recordOutcome.toLowerCase()}`,
            actor: decision.actor,
            action: `TRANSITION:${decision.fromState}->${decision.toState}`,
            priorHash,
            payload: {
              fromState: decision.fromState,
              toState: decision.toState,
              evidenceId: decision.evidenceId,
              evidenceDigest: decision.evidenceDigest,
              reasons,
            },
            outcome: recordOutcome,
            checkpoint: checkpointRef,
            diffSummary: `${recordOutcome} state transition ${decision.fromState} -> ${decision.toState}`,
          });

    if (this.ledger) {
      this.ledger.recordCheckpointDecision(decision, changeRecord);
    }

    const result: GuardTransitionResult = {
      action: "ROLLED_BACK",
      committed: false,
      currentState: this.currentState,
      consecutiveDegradedTransitions: this.consecutiveDegradedTransitions,
      circuitTripped: this.isTripped(),
      checkpointId: decision.checkpointId,
      reasons,
      changeRecord,
    };
    this.lastResult = result;
    return result;
  }
}

export function buildCommittedChangeRecord(params: {
  recordId: string;
  actor: string;
  action: string;
  priorHash: string;
  payload: unknown;
  checkpoint: PunaCheckpointRef;
  diffSummary: string;
}): PunaChangeRecord {
  const record = createPunaChangeRecord({
    ...params,
    outcome: "COMMITTED",
  });
  const check = validatePunaChangeRecord(record);
  if (!check.valid) {
    throw new Error(`Invalid committed PunaChangeRecord: ${check.errors.join("; ")}`);
  }
  return record;
}

export function buildRolledBackChangeRecord(params: {
  recordId: string;
  actor: string;
  action: string;
  priorHash: string;
  payload: unknown;
  checkpoint: PunaCheckpointRef;
  diffSummary: string;
  rollback: PunaRollbackMeta;
}): PunaChangeRecord {
  const record = createPunaChangeRecord({
    ...params,
    outcome: "ROLLED_BACK",
  });
  const check = validatePunaChangeRecord(record);
  if (!check.valid) {
    throw new Error(`Invalid rolled-back PunaChangeRecord: ${check.errors.join("; ")}`);
  }
  return record;
}