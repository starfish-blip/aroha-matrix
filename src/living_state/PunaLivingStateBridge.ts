import { LivingStateEngine } from './LivingStateEngine';
import {
  LivingStateMutationProposal,
  LivingStateTransitionOutcome,
} from './LivingStateTypes';

export interface LivingStateAuditRecord {
  readonly layer: 'PRIORITY_4_LIVING_STATE';
  readonly actor: string;
  readonly reason: string;
  readonly committed: boolean;
  readonly verdict: LivingStateTransitionOutcome['verdict'];
  readonly reasonCodes: readonly string[];
  readonly fromSequence: number;
  readonly toSequence: number;
  readonly fromHash: string;
  readonly toHash: string;
  readonly recordedAtMs: number;
}

export type LivingStateAuditSink = (record: LivingStateAuditRecord) => void;

export class PunaLivingStateBridge {
  public constructor(
    private readonly engine: LivingStateEngine,
    private readonly auditSink: LivingStateAuditSink
  ) {}

  public applyWithAccountability(
    proposal: LivingStateMutationProposal
  ): LivingStateTransitionOutcome {
    const outcome = this.engine.proposeTransition(proposal);

    const record: LivingStateAuditRecord = {
      layer: 'PRIORITY_4_LIVING_STATE',
      actor: proposal.actor,
      reason: proposal.reason,
      committed: outcome.accepted,
      verdict: outcome.verdict,
      reasonCodes: outcome.reasonCodes,
      fromSequence: outcome.previousSnapshot.sequence,
      toSequence: outcome.activeSnapshot.sequence,
      fromHash: outcome.previousSnapshot.hash,
      toHash: outcome.activeSnapshot.hash,
      recordedAtMs: proposal.proposedAtMs,
    };

    this.auditSink(record);
    return outcome;
  }
}