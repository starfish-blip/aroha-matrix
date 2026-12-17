import {
  PunaChangeRecord,
  PunaChangeOutcome,
  PunaCheckpointRef,
  PunaRollbackMeta,
  createPunaChangeRecord,
  validatePunaChangeRecord,
} from "./PunaChangeRecord";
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
  checkpointId: string;
  reasons: string[];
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

  public getLastResult(): GuardTransitionResult | undefined {
    return this.lastResult;
  }

  public async onCheckpointDecision(decision: ExternalCheckpointDecision): Promise<void> {
    this.evaluateDecision(decision);
  }

  public evaluateDecision(decision: ExternalCheckpointDecision): GuardTransitionResult {
    const reasons: string[] = [...decision.reasons];

    if (this.ledger) {
      const chainReport = this.ledger.reloadAndVerify();
      if (!chainReport.valid) {
        reasons.push(`LEDGER_INTEGRITY_FAILED:${chainReport.reason ?? "UNKNOWN"}`);
      }
      this.ledger.recordCheckpointDecision(decision);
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
      this.consecutiveDegradedTransitions < this.maxDegradedBeforeTrip;

    if (canCommit) {
      this.currentState = decision.toState;
      this.consecutiveDegradedTransitions = 0;
      const result: GuardTransitionResult = {
        action: "COMMITTED",
        committed: true,
        currentState: this.currentState,
        consecutiveDegradedTransitions: this.consecutiveDegradedTransitions,
        checkpointId: decision.checkpointId,
        reasons: [],
      };
      this.lastResult = result;
      return result;
    }

    this.consecutiveDegradedTransitions += 1;
    if (this.consecutiveDegradedTransitions >= this.maxDegradedBeforeTrip) {
      reasons.push("DEGRADED_TRANSITION_THRESHOLD_REACHED");
    }

    const result: GuardTransitionResult = {
      action: "ROLLED_BACK",
      committed: false,
      currentState: this.currentState,
      consecutiveDegradedTransitions: this.consecutiveDegradedTransitions,
      checkpointId: decision.checkpointId,
      reasons,
    };
    this.lastResult = result;
    return result;
  }
}

// === PUNA CHANGE RECORD TRANSITION BUILDERS ===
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