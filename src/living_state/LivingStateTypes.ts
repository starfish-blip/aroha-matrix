export type LivingStateVerdict =
  | 'COHERENT'
  | 'DRIFTING'
  | 'QUARANTINED'
  | 'ROLLBACK_REQUIRED';

export interface AcousticFieldState {
  readonly baseFrequencyHz: number;
  readonly binauralOffsetHz: number;
  readonly chladniModeM: number;
  readonly chladniModeN: number;
  readonly gainNormalized: number;
}

export interface MaramatakaTemporalState {
  readonly phaseName: string;
  readonly lunarDayIndex: number;
  readonly illuminationRatio: number;
  readonly epochIso: string;
}

export interface MeshNodeHealth {
  readonly nodeId: string;
  readonly transport: 'tailscale' | 'broadcast-channel' | 'local';
  readonly lastHeartbeatMs: number;
  readonly latencyMs: number;
}

export interface LivingStateSnapshot {
  readonly sequence: number;
  readonly timestampMs: number;
  readonly ttlMs: number;
  readonly verdict: LivingStateVerdict;
  readonly acoustic: AcousticFieldState;
  readonly maramataka: MaramatakaTemporalState;
  readonly meshNodes: readonly MeshNodeHealth[];
  readonly prevHash: string;
  readonly hash: string;
}

export interface LivingStateMutationProposal {
  readonly actor: string;
  readonly reason: string;
  readonly proposedAtMs: number;
  readonly ttlMs?: number;
  readonly acoustic?: Partial<AcousticFieldState>;
  readonly maramataka?: Partial<MaramatakaTemporalState>;
  readonly meshNodes?: readonly MeshNodeHealth[];
}

export interface LivingStateTransitionOutcome {
  readonly accepted: boolean;
  readonly verdict: LivingStateVerdict;
  readonly reasonCodes: readonly string[];
  readonly previousSnapshot: LivingStateSnapshot;
  readonly activeSnapshot: LivingStateSnapshot;
}