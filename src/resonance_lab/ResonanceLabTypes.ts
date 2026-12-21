import { MauriBalanceState } from '../homeostasis/MauriHomeostasisTypes';

export type ResonanceExperimentVerdict =
  | 'VERIFIED_RESONANCE'
  | 'BEAT_DRIFT_OUT_OF_BAND'
  | 'DEGENERATE_CHLADNI_MODE'
  | 'MAURI_BLOCKED';

export interface DichoticCalibrationSpec {
  readonly leftCarrierHz: number;
  readonly rightCarrierHz: number;
  readonly beatFrequencyHz: number;
  readonly gainNormalized: number;
  readonly morseOvertoneEnabled: boolean;
  readonly morseOvertoneHz: number;
}

export interface ChladniResonanceSpec {
  readonly modeM: number;
  readonly modeN: number;
  readonly plateAspectRatio: number;
}

export interface ChladniComputedMetrics {
  readonly nodalIndexRatio: number;
  readonly eigenvalueProxy: number;
  readonly harmonicIntervalLabel: string;
}

export interface ResonanceExperimentProposal {
  readonly actor: string;
  readonly label: string;
  readonly seed: string;
  readonly executedAtMs: number;
  readonly ttlMs: number;
  readonly livingStateSnapshotHash: string;
  readonly mauriState: MauriBalanceState;
  readonly dichotic: DichoticCalibrationSpec;
  readonly chladni: ChladniResonanceSpec;
}

export interface ResonanceExperimentRecord {
  readonly experimentId: string;
  readonly reproducibilityDigest: string;
  readonly label: string;
  readonly verdict: ResonanceExperimentVerdict;
  readonly reasonCodes: readonly string[];
  readonly dichotic: DichoticCalibrationSpec;
  readonly chladni: ChladniResonanceSpec;
  readonly metrics: ChladniComputedMetrics;
  readonly livingStateSnapshotHash: string;
  readonly mauriState: MauriBalanceState;
  readonly graphNodeId: string | null;
  readonly graphChainHash: string;
  readonly executedAtMs: number;
  readonly ttlMs: number;
}

export interface ResonanceLabAuditRecord {
  readonly layer: 'PRIORITY_7_RESONANCE_LAB';
  readonly actor: string;
  readonly experimentId: string;
  readonly verdict: ResonanceExperimentVerdict;
  readonly reproducibilityDigest: string;
  readonly graphChainHash: string;
  readonly reasonCodes: readonly string[];
  readonly recordedAtMs: number;
}

export type ResonanceLabAuditSink = (record: ResonanceLabAuditRecord) => void;