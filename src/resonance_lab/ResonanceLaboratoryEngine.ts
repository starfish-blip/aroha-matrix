import { createHash } from 'crypto';
import { KnowledgeGraphEngine } from '../knowledge_graph/KnowledgeGraphEngine';
import {
  ChladniComputedMetrics,
  ChladniResonanceSpec,
  DichoticCalibrationSpec,
  ResonanceExperimentProposal,
  ResonanceExperimentRecord,
  ResonanceExperimentVerdict,
  ResonanceLabAuditSink,
} from './ResonanceLabTypes';

const BEAT_TOLERANCE_HZ = 0.001;
const MAX_BINAURAL_BEAT_HZ = 40.0;
const MAX_SAFE_GAIN = 0.85;

function sha256Hex(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

function classifyHarmonicInterval(m: number, n: number): string {
  const low = Math.min(m, n);
  const high = Math.max(m, n);
  if (low === high) {
    return '1:1 Unison';
  }
  if (low === 1 && high === 2) {
    return '1:2 Octave';
  }
  if (low === 2 && high === 3) {
    return '2:3 Fifth';
  }
  if (low === 3 && high === 4) {
    return '3:4 Fourth';
  }
  if (low === 3 && high === 5) {
    return '3:5 Major Sixth';
  }
  if (low === 4 && high === 5) {
    return '4:5 Major Third';
  }
  return `${low}:${high} Ratio`;
}

export function computeChladniMetrics(
  spec: ChladniResonanceSpec
): ChladniComputedMetrics {
  const low = Math.min(spec.modeM, spec.modeN);
  const high = Math.max(spec.modeM, spec.modeN);
  const nodalIndexRatio = high > 0 ? Number((low / high).toFixed(6)) : 0;
  const aspectSq = spec.plateAspectRatio * spec.plateAspectRatio;
  const eigenvalueProxy = Number(
    (spec.modeM * spec.modeM + spec.modeN * spec.modeN * aspectSq).toFixed(6)
  );
  return {
    nodalIndexRatio,
    eigenvalueProxy,
    harmonicIntervalLabel: classifyHarmonicInterval(spec.modeM, spec.modeN),
  };
}

export function computeReproducibilityDigest(
  seed: string,
  dichotic: DichoticCalibrationSpec,
  chladni: ChladniResonanceSpec,
  livingStateSnapshotHash: string
): string {
  const canonical = JSON.stringify({
    seed,
    dichotic: {
      leftCarrierHz: dichotic.leftCarrierHz,
      rightCarrierHz: dichotic.rightCarrierHz,
      beatFrequencyHz: dichotic.beatFrequencyHz,
      gainNormalized: dichotic.gainNormalized,
      morseOvertoneEnabled: dichotic.morseOvertoneEnabled,
      morseOvertoneHz: dichotic.morseOvertoneHz,
    },
    chladni: {
      modeM: chladni.modeM,
      modeN: chladni.modeN,
      plateAspectRatio: chladni.plateAspectRatio,
    },
    livingStateSnapshotHash,
  });
  return sha256Hex(canonical);
}

export class ResonanceLaboratoryEngine {
  private readonly experiments: ResonanceExperimentRecord[] = [];

  public constructor(
    private readonly knowledgeGraph: KnowledgeGraphEngine,
    private readonly auditSink?: ResonanceLabAuditSink
  ) {}

  public getExperiments(): readonly ResonanceExperimentRecord[] {
    return [...this.experiments];
  }

  public executeExperiment(
    proposal: ResonanceExperimentProposal
  ): ResonanceExperimentRecord {
    const reasonCodes: string[] = [];
    const metrics = computeChladniMetrics(proposal.chladni);
    const reproducibilityDigest = computeReproducibilityDigest(
      proposal.seed,
      proposal.dichotic,
      proposal.chladni,
      proposal.livingStateSnapshotHash
    );
    const experimentId = `exp:${reproducibilityDigest.slice(0, 16)}`;

    let verdict: ResonanceExperimentVerdict = 'VERIFIED_RESONANCE';

    if (proposal.mauriState === 'CIRCUIT_OPEN') {
      verdict = 'MAURI_BLOCKED';
      reasonCodes.push('MAURI_CIRCUIT_BREAKER_OPEN');
    }

    const actualBeat = Number(
      (proposal.dichotic.rightCarrierHz - proposal.dichotic.leftCarrierHz).toFixed(6)
    );
    const beatDelta = Math.abs(actualBeat - proposal.dichotic.beatFrequencyHz);

    if (
      !Number.isFinite(proposal.dichotic.leftCarrierHz) ||
      !Number.isFinite(proposal.dichotic.rightCarrierHz) ||
      proposal.dichotic.leftCarrierHz <= 0 ||
      proposal.dichotic.rightCarrierHz <= 0 ||
      proposal.dichotic.leftCarrierHz > 20_000 ||
      proposal.dichotic.rightCarrierHz > 20_000
    ) {
      reasonCodes.push('CARRIER_FREQUENCY_OUT_OF_RANGE');
      if (verdict === 'VERIFIED_RESONANCE') {
        verdict = 'BEAT_DRIFT_OUT_OF_BAND';
      }
    }

    if (
      beatDelta > BEAT_TOLERANCE_HZ ||
      Math.abs(proposal.dichotic.beatFrequencyHz) > MAX_BINAURAL_BEAT_HZ
    ) {
      reasonCodes.push('DICHOTIC_BEAT_MISMATCH_OR_OUT_OF_BAND');
      if (verdict === 'VERIFIED_RESONANCE') {
        verdict = 'BEAT_DRIFT_OUT_OF_BAND';
      }
    }

    if (
      !Number.isFinite(proposal.dichotic.gainNormalized) ||
      proposal.dichotic.gainNormalized < 0 ||
      proposal.dichotic.gainNormalized > MAX_SAFE_GAIN
    ) {
      reasonCodes.push('DICHOTIC_GAIN_EXCEEDS_SAFE_CEILING');
      if (verdict === 'VERIFIED_RESONANCE') {
        verdict = 'BEAT_DRIFT_OUT_OF_BAND';
      }
    }

    if (
      !Number.isInteger(proposal.chladni.modeM) ||
      !Number.isInteger(proposal.chladni.modeN) ||
      proposal.chladni.modeM < 1 ||
      proposal.chladni.modeN < 1 ||
      !Number.isFinite(proposal.chladni.plateAspectRatio) ||
      proposal.chladni.plateAspectRatio <= 0
    ) {
      reasonCodes.push('INVALID_CHLADNI_MODE_PARAMETERS');
      if (verdict === 'VERIFIED_RESONANCE') {
        verdict = 'DEGENERATE_CHLADNI_MODE';
      }
    } else if (
      proposal.chladni.modeM === proposal.chladni.modeN &&
      Math.abs(proposal.chladni.plateAspectRatio - 1.0) < 1e-6
    ) {
      reasonCodes.push('SQUARE_PLATE_DEGENERATE_DIAGONAL_MODE');
      if (verdict === 'VERIFIED_RESONANCE') {
        verdict = 'DEGENERATE_CHLADNI_MODE';
      }
    }

    let graphNodeId: string | null = null;

    if (verdict === 'VERIFIED_RESONANCE') {
      graphNodeId = `resonance:${reproducibilityDigest.slice(0, 24)}`;
      const modeNodeId = `chladni:${proposal.chladni.modeM}x${proposal.chladni.modeN}`;
      const carrierNodeId = `dichotic:${proposal.dichotic.leftCarrierHz}-${proposal.dichotic.rightCarrierHz}Hz`;

      this.knowledgeGraph.upsertNode(
        {
          id: graphNodeId,
          kind: 'CONCEPT_NODE',
          label: `${proposal.label} (${metrics.harmonicIntervalLabel})`,
          provenanceHash: reproducibilityDigest,
          confidenceWeight: 1.0,
          recordedAtMs: proposal.executedAtMs,
          ttlMs: proposal.ttlMs,
          metadata: {
            experimentId,
            seed: proposal.seed,
            nodalIndexRatio: metrics.nodalIndexRatio,
            eigenvalueProxy: metrics.eigenvalueProxy,
            beatFrequencyHz: proposal.dichotic.beatFrequencyHz,
            morseOvertoneEnabled: proposal.dichotic.morseOvertoneEnabled,
          },
        },
        proposal.actor
      );

      this.knowledgeGraph.upsertNode(
        {
          id: modeNodeId,
          kind: 'CHLADNI_MODE',
          label: `Chladni (${proposal.chladni.modeM}, ${proposal.chladni.modeN})`,
          provenanceHash: reproducibilityDigest,
          confidenceWeight: 1.0,
          recordedAtMs: proposal.executedAtMs,
          ttlMs: proposal.ttlMs,
          metadata: {
            modeM: proposal.chladni.modeM,
            modeN: proposal.chladni.modeN,
            nodalIndexRatio: metrics.nodalIndexRatio,
          },
        },
        proposal.actor
      );

      this.knowledgeGraph.upsertNode(
        {
          id: carrierNodeId,
          kind: 'ACOUSTIC_CARRIER',
          label: `Dichotic ${proposal.dichotic.leftCarrierHz}/${proposal.dichotic.rightCarrierHz} Hz (beat ${proposal.dichotic.beatFrequencyHz} Hz)`,
          provenanceHash: reproducibilityDigest,
          confidenceWeight: 1.0,
          recordedAtMs: proposal.executedAtMs,
          ttlMs: proposal.ttlMs,
          metadata: {
            leftCarrierHz: proposal.dichotic.leftCarrierHz,
            rightCarrierHz: proposal.dichotic.rightCarrierHz,
            beatFrequencyHz: proposal.dichotic.beatFrequencyHz,
          },
        },
        proposal.actor
      );

      this.knowledgeGraph.upsertEdge(
        {
          id: `edge:${graphNodeId}->${modeNodeId}`,
          sourceId: graphNodeId,
          targetId: modeNodeId,
          relation: 'HARMONIC_RATIO',
          provenanceHash: reproducibilityDigest,
          confidenceWeight: 1.0,
          recordedAtMs: proposal.executedAtMs,
        },
        proposal.actor
      );

      this.knowledgeGraph.upsertEdge(
        {
          id: `edge:${carrierNodeId}->${graphNodeId}`,
          sourceId: carrierNodeId,
          targetId: graphNodeId,
          relation: 'RESONATES_WITH',
          provenanceHash: reproducibilityDigest,
          confidenceWeight: 1.0,
          recordedAtMs: proposal.executedAtMs,
        },
        proposal.actor
      );
    }

    const graphChainHash = this.knowledgeGraph.getChainHash();
    const record: ResonanceExperimentRecord = {
      experimentId,
      reproducibilityDigest,
      label: proposal.label,
      verdict,
      reasonCodes,
      dichotic: { ...proposal.dichotic },
      chladni: { ...proposal.chladni },
      metrics,
      livingStateSnapshotHash: proposal.livingStateSnapshotHash,
      mauriState: proposal.mauriState,
      graphNodeId,
      graphChainHash,
      executedAtMs: proposal.executedAtMs,
      ttlMs: proposal.ttlMs,
    };

    this.experiments.push(record);

    if (this.auditSink) {
      this.auditSink({
        layer: 'PRIORITY_7_RESONANCE_LAB',
        actor: proposal.actor,
        experimentId,
        verdict,
        reproducibilityDigest,
        graphChainHash,
        reasonCodes,
        recordedAtMs: proposal.executedAtMs,
      });
    }

    return record;
  }
}