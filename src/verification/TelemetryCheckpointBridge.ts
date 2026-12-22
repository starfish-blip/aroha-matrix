import {
  EvidenceArtifact,
  EvidenceAuthenticationOptions,
  computeCanonicalDigest,
} from "./EvidenceAuthenticator.js";
import {
  ExternalCheckpoint,
  ExternalCheckpointDecision,
} from "./ExternalCheckpoint.js";
import {
  GuardTransitionResult,
  PunaStateTransitionGuard,
} from "../accountability/PunaStateTransitionGuard.js";

export interface RawTelemetryEnvelope {
  eventId: string;
  channel: string;
  nodeSource: string;
  actor: string;
  fromState?: string;
  toState: string;
  observedAt?: string;
  payload: unknown;
  digest?: string;
  signature?: string;
  allowQuarantineOnStale?: boolean;
}

export interface TelemetryBridgeOutcome {
  decision: ExternalCheckpointDecision;
  transition: GuardTransitionResult;
}

export class TelemetryCheckpointBridge {
  private readonly checkpoint: ExternalCheckpoint;
  private readonly guard: PunaStateTransitionGuard;
  private readonly defaultAuthOptions?: EvidenceAuthenticationOptions;

  constructor(params: {
    checkpoint: ExternalCheckpoint;
    guard: PunaStateTransitionGuard;
    defaultAuthOptions?: EvidenceAuthenticationOptions;
  }) {
    this.checkpoint = params.checkpoint;
    this.guard = params.guard;
    this.defaultAuthOptions = params.defaultAuthOptions;
  }

  public toEvidenceArtifact(envelope: RawTelemetryEnvelope): EvidenceArtifact {
    const observedAt =
      typeof envelope.observedAt === "string" && envelope.observedAt.trim().length > 0
        ? envelope.observedAt.trim()
        : new Date().toISOString();

    const digest =
      typeof envelope.digest === "string" && envelope.digest.trim().length > 0
        ? envelope.digest.trim()
        : computeCanonicalDigest(envelope.payload);

    return {
      id: envelope.eventId,
      kind: envelope.channel,
      source: envelope.nodeSource,
      observedAt,
      payload: envelope.payload,
      digest,
      ...(envelope.signature !== undefined ? { signature: envelope.signature } : {}),
    };
  }

  public async processTelemetry(
    envelope: RawTelemetryEnvelope,
    authOptionsOverride?: EvidenceAuthenticationOptions
  ): Promise<TelemetryBridgeOutcome> {
    const fromState =
      typeof envelope.fromState === "string" && envelope.fromState.trim().length > 0
        ? envelope.fromState.trim()
        : this.guard.getCurrentState();

    const artifact = this.toEvidenceArtifact(envelope);
    const decision = await this.checkpoint.evaluate({
      checkpointId: `cp:${envelope.eventId}`,
      actor: envelope.actor,
      fromState,
      toState: envelope.toState,
      artifact,
      authOptions: authOptionsOverride ?? this.defaultAuthOptions,
      ...(envelope.allowQuarantineOnStale !== undefined
        ? { allowQuarantineOnStale: envelope.allowQuarantineOnStale }
        : {}),
    });

    const transition = this.guard.evaluateDecision(decision);
    return { decision, transition };
  }
}