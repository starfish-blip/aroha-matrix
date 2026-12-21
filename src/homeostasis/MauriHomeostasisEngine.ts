import {
  MauriBalanceState,
  MauriDampenerDirectives,
  MauriHomeostasisAuditSink,
  MauriHomeostasisThresholds,
  MauriHomeostasisVerdict,
  MauriTelemetrySample,
} from './MauriHomeostasisTypes';

const DEFAULT_THRESHOLDS: MauriHomeostasisThresholds = {
  maxEffectiveGain: 0.85,
  maxMeshJitterMs: 120,
  maxLoadRatio: 0.85,
  maxConsecutiveDegraded: 3,
  circuitCooldownMs: 30_000,
  probationRequiredSuccesses: 2,
};

export class MauriHomeostasisEngine {
  private state: MauriBalanceState = 'HARMONIC_EQUILIBRIUM';
  private consecutiveDegradedCount = 0;
  private probationSuccessCount = 0;
  private circuitOpenedAtMs: number | null = null;
  private readonly thresholds: MauriHomeostasisThresholds;

  public constructor(
    thresholds: Partial<MauriHomeostasisThresholds> = {},
    private readonly auditSink?: MauriHomeostasisAuditSink
  ) {
    this.thresholds = {
      ...DEFAULT_THRESHOLDS,
      ...thresholds,
    };
  }

  public getState(): MauriBalanceState {
    return this.state;
  }

  public evaluate(
    sample: MauriTelemetrySample,
    actor: string = 'mauri-homeostasis-loop'
  ): MauriHomeostasisVerdict {
    const previousState = this.state;
    const reasonCodes: string[] = [];
    const activeSnapshot = sample.transitionOutcome.activeSnapshot;

    const saturation = Math.max(0, sample.harmonicSaturationRatio);
    const effectiveGain = activeSnapshot.acoustic.gainNormalized * (1 + saturation);

    const livingDegraded =
      !sample.transitionOutcome.accepted ||
      sample.transitionOutcome.verdict !== 'COHERENT';
    if (livingDegraded) {
      reasonCodes.push(`LIVING_STATE_${sample.transitionOutcome.verdict}`);
    }

    const gainExceeded = effectiveGain > this.thresholds.maxEffectiveGain;
    if (gainExceeded) {
      reasonCodes.push('HARMONIC_SATURATION_CEILING');
    }

    const jitterExceeded = sample.meshJitterMs > this.thresholds.maxMeshJitterMs;
    if (jitterExceeded) {
      reasonCodes.push('MESH_JITTER_HIGH');
    }

    const loadExceeded = sample.systemLoadRatio > this.thresholds.maxLoadRatio;
    if (loadExceeded) {
      reasonCodes.push('SYSTEM_LOAD_HIGH');
    }

    const isDegraded = livingDegraded || gainExceeded || jitterExceeded || loadExceeded;

    if (this.state === 'CIRCUIT_OPEN') {
      const openedAt = this.circuitOpenedAtMs ?? sample.observedAtMs;
      const elapsedMs = Math.max(0, sample.observedAtMs - openedAt);

      if (elapsedMs < this.thresholds.circuitCooldownMs) {
        reasonCodes.push('CIRCUIT_COOLDOWN_ACTIVE');
      } else if (isDegraded) {
        this.circuitOpenedAtMs = sample.observedAtMs;
        reasonCodes.push('CIRCUIT_PROBE_FAILED');
      } else {
        this.state = 'RECOVERY_PROBATION';
        this.probationSuccessCount = 1;
        this.consecutiveDegradedCount = 0;
        this.circuitOpenedAtMs = null;
        reasonCodes.push('ENTERING_RECOVERY_PROBATION');
      }
    } else if (isDegraded) {
      this.consecutiveDegradedCount += 1;
      this.probationSuccessCount = 0;

      if (this.consecutiveDegradedCount >= this.thresholds.maxConsecutiveDegraded) {
        this.state = 'CIRCUIT_OPEN';
        this.circuitOpenedAtMs = sample.observedAtMs;
        reasonCodes.push('CONSECUTIVE_DEGRADATION_BREAKER_TRIPPED');
      } else {
        this.state = 'DAMPENING_ACTIVE';
      }
    } else {
      this.consecutiveDegradedCount = 0;
      if (this.state === 'RECOVERY_PROBATION') {
        this.probationSuccessCount += 1;
        if (this.probationSuccessCount >= this.thresholds.probationRequiredSuccesses) {
          this.state = 'HARMONIC_EQUILIBRIUM';
          this.probationSuccessCount = 0;
          reasonCodes.push('PROBATION_COMPLETED_EQUILIBRIUM_RESTORED');
        } else {
          reasonCodes.push('PROBATION_STEP_VERIFIED');
        }
      } else {
        this.state = 'HARMONIC_EQUILIBRIUM';
      }
    }

    const directives = this.computeDirectives(saturation);

    if (this.auditSink) {
      this.auditSink({
        layer: 'PRIORITY_5_MAURI_HOMEOSTASIS',
        actor,
        state: this.state,
        previousState,
        consecutiveDegradedCount: this.consecutiveDegradedCount,
        allowStateMutations: directives.allowStateMutations,
        reasonCodes,
        snapshotHash: activeSnapshot.hash,
        recordedAtMs: sample.observedAtMs,
      });
    }

    return {
      state: this.state,
      previousState,
      consecutiveDegradedCount: this.consecutiveDegradedCount,
      probationSuccessCount: this.probationSuccessCount,
      livingStateVerdict: sample.transitionOutcome.verdict,
      reasonCodes,
      directives,
      evaluatedAtMs: sample.observedAtMs,
    };
  }

  private computeDirectives(saturation: number): MauriDampenerDirectives {
    const safeGainCeiling = Math.min(
      1,
      Number((this.thresholds.maxEffectiveGain / (1 + saturation)).toFixed(4))
    );

    switch (this.state) {
      case 'CIRCUIT_OPEN':
        return {
          gainCeilingNormalized: Math.min(0.25, safeGainCeiling),
          maxFrequencyStepHz: 0,
          recommendedPollIntervalMs: 5000,
          allowStateMutations: false,
        };
      case 'DAMPENING_ACTIVE':
        return {
          gainCeilingNormalized: safeGainCeiling,
          maxFrequencyStepHz: 12,
          recommendedPollIntervalMs: 1500,
          allowStateMutations: true,
        };
      case 'RECOVERY_PROBATION':
        return {
          gainCeilingNormalized: Math.min(0.65, safeGainCeiling),
          maxFrequencyStepHz: 24,
          recommendedPollIntervalMs: 750,
          allowStateMutations: true,
        };
      case 'HARMONIC_EQUILIBRIUM':
        return {
          gainCeilingNormalized: safeGainCeiling,
          maxFrequencyStepHz: 200,
          recommendedPollIntervalMs: 250,
          allowStateMutations: true,
        };
    }
  }
}