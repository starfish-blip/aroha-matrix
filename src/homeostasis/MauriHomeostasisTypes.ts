import {
  LivingStateTransitionOutcome,
  LivingStateVerdict,
} from '../living_state/LivingStateTypes';

export type MauriBalanceState =
  | 'HARMONIC_EQUILIBRIUM'
  | 'DAMPENING_ACTIVE'
  | 'CIRCUIT_OPEN'
  | 'RECOVERY_PROBATION';

export interface MauriHomeostasisThresholds {
  readonly maxEffectiveGain: number;
  readonly maxMeshJitterMs: number;
  readonly maxLoadRatio: number;
  readonly maxConsecutiveDegraded: number;
  readonly circuitCooldownMs: number;
  readonly probationRequiredSuccesses: number;
}

export interface MauriTelemetrySample {
  readonly observedAtMs: number;
  readonly harmonicSaturationRatio: number;
  readonly systemLoadRatio: number;
  readonly meshJitterMs: number;
  readonly transitionOutcome: LivingStateTransitionOutcome;
}

export interface MauriDampenerDirectives {
  readonly gainCeilingNormalized: number;
  readonly maxFrequencyStepHz: number;
  readonly recommendedPollIntervalMs: number;
  readonly allowStateMutations: boolean;
}

export interface MauriHomeostasisVerdict {
  readonly state: MauriBalanceState;
  readonly previousState: MauriBalanceState;
  readonly consecutiveDegradedCount: number;
  readonly probationSuccessCount: number;
  readonly livingStateVerdict: LivingStateVerdict;
  readonly reasonCodes: readonly string[];
  readonly directives: MauriDampenerDirectives;
  readonly evaluatedAtMs: number;
}

export interface MauriHomeostasisAuditRecord {
  readonly layer: 'PRIORITY_5_MAURI_HOMEOSTASIS';
  readonly actor: string;
  readonly state: MauriBalanceState;
  readonly previousState: MauriBalanceState;
  readonly consecutiveDegradedCount: number;
  readonly allowStateMutations: boolean;
  readonly reasonCodes: readonly string[];
  readonly snapshotHash: string;
  readonly recordedAtMs: number;
}

export type MauriHomeostasisAuditSink = (record: MauriHomeostasisAuditRecord) => void;