import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface EvidenceArtifact {
  id: string;
  kind: string;
  source: string;
  observedAt: string;
  payload: unknown;
  digest?: string;
  signature?: string;
}

export interface EvidenceAuthenticationOptions {
  expectedDigest?: string;
  expectedSignature?: string;
  hmacSecret?: string;
  maxAgeMs?: number;
  nowMs?: number;
}

export interface EvidenceAuthenticationResult {
  authenticated: boolean;
  evidenceId: string;
  kind: string;
  source: string;
  computedDigest: string;
  verifiedAt: string;
  reasons: string[];
}

export function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const normalized: Record<string, unknown> = {};

  for (const key of sortedKeys) {
    const propVal = record[key];
    if (propVal !== undefined) {
      normalized[key] = canonicalizeValue(propVal);
    }
  }

  return normalized;
}

export function computeCanonicalDigest(payload: unknown): string {
  const serialized =
    typeof payload === "string"
      ? payload
      : JSON.stringify(canonicalizeValue(payload));
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

function constantTimeHexEquals(actualHex: string, expectedHex: string): boolean {
  const normalizedActual = actualHex.trim().toLowerCase();
  const normalizedExpected = expectedHex.trim().toLowerCase();

  if (
    normalizedActual.length === 0 ||
    normalizedActual.length !== normalizedExpected.length ||
    !/^[0-9a-f]+$/.test(normalizedActual) ||
    !/^[0-9a-f]+$/.test(normalizedExpected)
  ) {
    return false;
  }

  const actualBuf = Buffer.from(normalizedActual, "hex");
  const expectedBuf = Buffer.from(normalizedExpected, "hex");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(actualBuf, expectedBuf);
}

export class EvidenceAuthenticator {
  private readonly defaultHmacSecret?: string;
  private readonly defaultMaxAgeMs?: number;

  constructor(config?: { hmacSecret?: string; maxAgeMs?: number }) {
    this.defaultHmacSecret = config?.hmacSecret;
    this.defaultMaxAgeMs = config?.maxAgeMs;
  }

  public authenticate(
    artifact: EvidenceArtifact,
    options: EvidenceAuthenticationOptions = {}
  ): EvidenceAuthenticationResult {
    const reasons: string[] = [];
    const nowMs = options.nowMs ?? Date.now();
    const verifiedAt = new Date(nowMs).toISOString();

    if (!artifact || typeof artifact !== "object") {
      return {
        authenticated: false,
        evidenceId: "",
        kind: "",
        source: "",
        computedDigest: "",
        verifiedAt,
        reasons: ["MISSING_ARTIFACT"],
      };
    }

    const evidenceId = typeof artifact.id === "string" ? artifact.id.trim() : "";
    const kind = typeof artifact.kind === "string" ? artifact.kind.trim() : "";
    const source = typeof artifact.source === "string" ? artifact.source.trim() : "";

    if (!evidenceId) {
      reasons.push("MISSING_EVIDENCE_ID");
    }
    if (!kind) {
      reasons.push("MISSING_EVIDENCE_KIND");
    }
    if (!source) {
      reasons.push("MISSING_EVIDENCE_SOURCE");
    }
    if (artifact.payload === undefined || artifact.payload === null) {
      reasons.push("MISSING_EVIDENCE_PAYLOAD");
    }

    const observedMs = Date.parse(artifact.observedAt);
    if (!artifact.observedAt || Number.isNaN(observedMs)) {
      reasons.push("INVALID_OBSERVED_TIMESTAMP");
    } else {
      const maxAgeMs = options.maxAgeMs ?? this.defaultMaxAgeMs;
      if (typeof maxAgeMs === "number" && maxAgeMs >= 0) {
        const ageMs = nowMs - observedMs;
        if (ageMs > maxAgeMs) {
          reasons.push("STALE_EVIDENCE_EXCEEDED_MAX_AGE");
        }
        if (observedMs - nowMs > 60_000) {
          reasons.push("FUTURE_TIMESTAMP_BEYOND_SKEW");
        }
      }
    }

    const computedDigest =
      artifact.payload !== undefined && artifact.payload !== null
        ? computeCanonicalDigest(artifact.payload)
        : "";

    const expectedDigest = options.expectedDigest ?? artifact.digest;
    if (expectedDigest !== undefined) {
      if (!computedDigest || !constantTimeHexEquals(computedDigest, expectedDigest)) {
        reasons.push("DIGEST_MISMATCH");
      }
    }

    const expectedSignature = options.expectedSignature ?? artifact.signature;
    const secret = options.hmacSecret ?? this.defaultHmacSecret;
    if (expectedSignature !== undefined || secret !== undefined) {
      if (!secret) {
        reasons.push("MISSING_HMAC_SECRET");
      } else if (!expectedSignature) {
        reasons.push("MISSING_EVIDENCE_SIGNATURE");
      } else {
        const signingInput = `${evidenceId}|${kind}|${source}|${artifact.observedAt}|${computedDigest}`;
        const expectedHmacHex = createHmac("sha256", secret)
          .update(signingInput, "utf8")
          .digest("hex");
        if (!constantTimeHexEquals(expectedHmacHex, expectedSignature)) {
          reasons.push("INVALID_HMAC_SIGNATURE");
        }
      }
    }

    return {
      authenticated: reasons.length === 0,
      evidenceId,
      kind,
      source,
      computedDigest,
      verifiedAt,
      reasons,
    };
  }
}

// === ARTICLE II PROVENANCE & FRESHNESS GUARD ===
export interface ArticleIIEvidenceEnvelope {
  sourceId: string;
  contentHash: string;
  observedAt: string;
  maxAgeMs: number;
}

export interface ArticleIIAuthVerdict {
  status: "APPROVED" | "REJECTED" | "QUARANTINED";
  reason: string;
  evaluatedAt: string;
}

export function enforceArticleIIEvidence(
  envelope: ArticleIIEvidenceEnvelope,
  nowMs: number = Date.now()
): ArticleIIAuthVerdict {
  const evaluatedAt = new Date(nowMs).toISOString();

  if (!envelope.sourceId?.trim() || !envelope.contentHash?.trim()) {
    return {
      status: "REJECTED",
      reason: "Missing required provenance fields (sourceId or contentHash).",
      evaluatedAt,
    };
  }

  const observedMs = Date.parse(envelope.observedAt);
  if (Number.isNaN(observedMs)) {
    return {
      status: "REJECTED",
      reason: "Invalid observedAt timestamp.",
      evaluatedAt,
    };
  }

  if (nowMs - observedMs > envelope.maxAgeMs) {
    return {
      status: "QUARANTINED",
      reason: `Evidence stale: age ${nowMs - observedMs}ms exceeds maxAgeMs ${envelope.maxAgeMs}ms.`,
      evaluatedAt,
    };
  }

  return {
    status: "APPROVED",
    reason: "Provenance and freshness verified under Article II.",
    evaluatedAt,
  };
}