import { createHash } from 'crypto';
import {
  AcousticFieldState,
  LivingStateMutationProposal,
  LivingStateSnapshot,
  LivingStateTransitionOutcome,
  LivingStateVerdict,
  MaramatakaTemporalState,
  MeshNodeHealth,
} from './LivingStateTypes';

const GENESIS_PREV_HASH = '0000000000000000000000000000000000000000000000000000000000000000';
const DEFAULT_TTL_MS = 300_000;

function computeSnapshotHash(payload: Omit<LivingStateSnapshot, 'hash'>): string {
  const canonical = JSON.stringify({
    sequence: payload.sequence,
    timestampMs: payload.timestampMs,
    ttlMs: payload.ttlMs,
    verdict: payload.verdict,
    acoustic: payload.acoustic,
    maramataka: payload.maramataka,
    meshNodes: payload.meshNodes,
    prevHash: payload.prevHash,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export class LivingStateEngine {
  private readonly history: LivingStateSnapshot[] = [];

  public constructor(
    initialAcoustic: AcousticFieldState,
    initialMaramataka: MaramatakaTemporalState,
    initialMeshNodes: readonly MeshNodeHealth[] = [],
    nowMs: number = Date.now(),
    ttlMs: number = DEFAULT_TTL_MS
  ) {
    const unsignedGenesis: Omit<LivingStateSnapshot, 'hash'> = {
      sequence: 0,
      timestampMs: nowMs,
      ttlMs,
      verdict: 'COHERENT',
      acoustic: { ...initialAcoustic },
      maramataka: { ...initialMaramataka },
      meshNodes: initialMeshNodes.map((n) => ({ ...n })),
      prevHash: GENESIS_PREV_HASH,
    };
    const genesis: LivingStateSnapshot = {
      ...unsignedGenesis,
      hash: computeSnapshotHash(unsignedGenesis),
    };
    this.history.push(genesis);
  }

  public getCurrentSnapshot(): LivingStateSnapshot {
    return this.history[this.history.length - 1];
  }

  public getHistory(): readonly LivingStateSnapshot[] {
    return [...this.history];
  }

  public evaluateFreshness(nowMs: number = Date.now()): {
    readonly isFresh: boolean;
    readonly ageMs: number;
    readonly verdict: LivingStateVerdict;
  } {
    const current = this.getCurrentSnapshot();
    const ageMs = Math.max(0, nowMs - current.timestampMs);
    if (ageMs > current.ttlMs) {
      return {
        isFresh: false,
        ageMs,
        verdict: 'QUARANTINED',
      };
    }
    return {
      isFresh: true,
      ageMs,
      verdict: current.verdict,
    };
  }

  public proposeTransition(proposal: LivingStateMutationProposal): LivingStateTransitionOutcome {
    const previous = this.getCurrentSnapshot();
    const reasonCodes: string[] = [];

    const nextAcoustic: AcousticFieldState = {
      ...previous.acoustic,
      ...(proposal.acoustic ?? {}),
    };

    const nextMaramataka: MaramatakaTemporalState = {
      ...previous.maramataka,
      ...(proposal.maramataka ?? {}),
    };

    const nextMeshNodes: readonly MeshNodeHealth[] = proposal.meshNodes
      ? proposal.meshNodes.map((n) => ({ ...n }))
      : previous.meshNodes.map((n) => ({ ...n }));

    if (!Number.isFinite(nextAcoustic.baseFrequencyHz) || nextAcoustic.baseFrequencyHz <= 0 || nextAcoustic.baseFrequencyHz > 20_000) {
      reasonCodes.push('INVALID_BASE_FREQUENCY_HZ');
    }
    if (!Number.isFinite(nextAcoustic.binauralOffsetHz) || Math.abs(nextAcoustic.binauralOffsetHz) > 100) {
      reasonCodes.push('INVALID_BINAURAL_OFFSET_HZ');
    }
    if (!Number.isFinite(nextAcoustic.gainNormalized) || nextAcoustic.gainNormalized < 0 || nextAcoustic.gainNormalized > 1) {
      reasonCodes.push('INVALID_NORMALIZED_GAIN');
    }
    if (!Number.isInteger(nextAcoustic.chladniModeM) || !Number.isInteger(nextAcoustic.chladniModeN)) {
      reasonCodes.push('NON_INTEGER_CHLADNI_MODE');
    }
    if (nextMaramataka.lunarDayIndex < 1 || nextMaramataka.lunarDayIndex > 30) {
      reasonCodes.push('INVALID_MARAMATAKA_DAY_INDEX');
    }
    if (proposal.proposedAtMs < previous.timestampMs) {
      reasonCodes.push('NON_MONOTONIC_TIMESTAMP');
    }

    if (reasonCodes.length > 0) {
      return {
        accepted: false,
        verdict: 'ROLLBACK_REQUIRED',
        reasonCodes,
        previousSnapshot: previous,
        activeSnapshot: previous,
      };
    }

    const staleMeshCount = nextMeshNodes.filter(
      (n) => proposal.proposedAtMs - n.lastHeartbeatMs > (proposal.ttlMs ?? previous.ttlMs)
    ).length;

    const verdict: LivingStateVerdict = staleMeshCount > 0 ? 'DRIFTING' : 'COHERENT';
    if (staleMeshCount > 0) {
      reasonCodes.push(`STALE_MESH_NODES_${staleMeshCount}`);
    }

    const unsignedNext: Omit<LivingStateSnapshot, 'hash'> = {
      sequence: previous.sequence + 1,
      timestampMs: proposal.proposedAtMs,
      ttlMs: proposal.ttlMs ?? previous.ttlMs,
      verdict,
      acoustic: nextAcoustic,
      maramataka: nextMaramataka,
      meshNodes: nextMeshNodes,
      prevHash: previous.hash,
    };

    const committed: LivingStateSnapshot = {
      ...unsignedNext,
      hash: computeSnapshotHash(unsignedNext),
    };

    this.history.push(committed);

    return {
      accepted: true,
      verdict,
      reasonCodes,
      previousSnapshot: previous,
      activeSnapshot: committed,
    };
  }

  public verifyChainIntegrity(): { readonly valid: boolean; readonly brokenAtSequence: number | null } {
    for (let i = 0; i < this.history.length; i++) {
      const snap = this.history[i];
      const expectedPrev = i === 0 ? GENESIS_PREV_HASH : this.history[i - 1].hash;
      if (snap.prevHash !== expectedPrev) {
        return { valid: false, brokenAtSequence: snap.sequence };
      }
      const { hash, ...unsigned } = snap;
      if (computeSnapshotHash(unsigned) !== hash) {
        return { valid: false, brokenAtSequence: snap.sequence };
      }
    }
    return { valid: true, brokenAtSequence: null };
  }
}