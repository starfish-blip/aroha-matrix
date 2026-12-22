import {
  EvidenceArtifact,
  EvidenceAuthenticator,
  EvidenceAuthenticationOptions,
  EvidenceAuthenticationResult,
} from "./EvidenceAuthenticator.js";

export type CheckpointOutcome = "APPROVED" | "REJECTED" | "QUARANTINED";

export interface ExternalCheckpointRequest {
  checkpointId: string;
  actor: string;
  fromState: string;
  toState: string;
  artifact: EvidenceArtifact;
  authOptions?: EvidenceAuthenticationOptions;
  allowQuarantineOnStale?: boolean;
}

export interface ExternalCheckpointDecision {
  checkpointId: string;
  actor: string;
  fromState: string;
  toState: string;
  outcome: CheckpointOutcome;
  allowed: boolean;
  evidenceId: string;
  evidenceDigest: string;
  reasons: string[];
  evaluatedAt: string;
  authentication: EvidenceAuthenticationResult;
}

export interface CheckpointDecisionListener {
  onCheckpointDecision(decision: ExternalCheckpointDecision): Promise<void> | void;
}

export class ExternalCheckpoint {
  private readonly authenticator: EvidenceAuthenticator;
  private readonly listeners: CheckpointDecisionListener[];

  constructor(
    authenticator: EvidenceAuthenticator = new EvidenceAuthenticator(),
    listeners: CheckpointDecisionListener[] = []
  ) {
    this.authenticator = authenticator;
    this.listeners = listeners;
  }

  public async evaluate(
    request: ExternalCheckpointRequest
  ): Promise<ExternalCheckpointDecision> {
    const evaluatedAt = new Date().toISOString();
    const reasons: string[] = [];

    const checkpointId =
      typeof request.checkpointId === "string" ? request.checkpointId.trim() : "";
    const actor = typeof request.actor === "string" ? request.actor.trim() : "";
    const fromState =
      typeof request.fromState === "string" ? request.fromState.trim() : "";
    const toState = typeof request.toState === "string" ? request.toState.trim() : "";

    if (!checkpointId) {
      reasons.push("MISSING_CHECKPOINT_ID");
    }
    if (!actor) {
      reasons.push("MISSING_ACTOR");
    }
    if (!fromState) {
      reasons.push("MISSING_FROM_STATE");
    }
    if (!toState) {
      reasons.push("MISSING_TO_STATE");
    }

    const authResult = this.authenticator.authenticate(
      request.artifact,
      request.authOptions
    );

    if (!authResult.authenticated) {
      reasons.push(...authResult.reasons);
    }

    let outcome: CheckpointOutcome = "APPROVED";
    let allowed = true;

    if (reasons.length > 0) {
      const onlyStale =
        request.allowQuarantineOnStale !== false &&
        reasons.every((code) => code === "STALE_EVIDENCE_EXCEEDED_MAX_AGE");

      if (onlyStale) {
        outcome = "QUARANTINED";
        allowed = false;
      } else {
        outcome = "REJECTED";
        allowed = false;
      }
    }

    const decision: ExternalCheckpointDecision = {
      checkpointId,
      actor,
      fromState,
      toState,
      outcome,
      allowed,
      evidenceId: authResult.evidenceId,
      evidenceDigest: authResult.computedDigest,
      reasons,
      evaluatedAt,
      authentication: authResult,
    };

    for (const listener of this.listeners) {
      await listener.onCheckpointDecision(decision);
    }

    return decision;
  }
}

// === ARTICLE II DETERMINISTIC CHECKPOINT GATE ===
export type ArticleIICheckpointStatus = "APPROVED" | "REJECTED" | "QUARANTINED";

export interface ArticleIICheckpointResult {
  checkpointId: string;
  status: ArticleIICheckpointStatus;
  evaluatedAt: string;
  reason: string;
}

export function resolveArticleIICheckpoint(params: {
  checkpointId: string;
  provenanceValid: boolean;
  isStale: boolean;
  reason?: string;
  nowMs?: number;
}): ArticleIICheckpointResult {
  const evaluatedAt = new Date(params.nowMs ?? Date.now()).toISOString();

  if (!params.provenanceValid) {
    return {
      checkpointId: params.checkpointId,
      status: "REJECTED",
      evaluatedAt,
      reason: params.reason ?? "Provenance check failed.",
    };
  }

  if (params.isStale) {
    return {
      checkpointId: params.checkpointId,
      status: "QUARANTINED",
      evaluatedAt,
      reason: params.reason ?? "Evidence exceeded freshness threshold.",
    };
  }

  return {
    checkpointId: params.checkpointId,
    status: "APPROVED",
    evaluatedAt,
    reason: params.reason ?? "Checkpoint passed Article II verification.",
  };
}