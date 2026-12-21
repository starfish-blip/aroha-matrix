import { createHash } from 'crypto';
import {
  AgentCapabilityScope,
  AgentRegistration,
  GovernanceActionProposal,
  GovernanceAuditSink,
  GovernanceDecisionRecord,
  GovernanceDecisionVerdict,
  GovernanceRiskTier,
  HumanSignOffAttestation,
} from './AiGovernanceTypes';

const GENESIS_GOVERNANCE_HASH =
  '0000000000000000000000000000000000000000000000000000000000000000';

const RISK_RANK: Readonly<Record<GovernanceRiskTier, number>> = {
  LOW: 1,
  ELEVATED: 2,
  CRITICAL: 3,
};

const MUTATING_SCOPES: ReadonlySet<AgentCapabilityScope> = new Set([
  'PROPOSE_LIVING_STATE',
  'EXECUTE_RESONANCE_LAB',
  'MUTATE_KNOWLEDGE_GRAPH',
  'DISPATCH_MESH_COMMAND',
  'MODIFY_CONSTITUTIONAL_POLICY',
]);

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function computeExpectedSignOffHash(
  approverId: string,
  actionDigest: string,
  issuedAtMs: number,
  ttlMs: number
): string {
  return sha256Hex(
    JSON.stringify({
      approverId,
      actionDigest,
      issuedAtMs,
      ttlMs,
    })
  );
}

export class AiGovernanceEngine {
  private readonly registry = new Map<string, AgentRegistration>();
  private readonly decisions: GovernanceDecisionRecord[] = [];
  private tailHash: string = GENESIS_GOVERNANCE_HASH;

  public constructor(private readonly auditSink?: GovernanceAuditSink) {}

  public registerAgent(agent: AgentRegistration): void {
    this.registry.set(agent.agentId, {
      ...agent,
      grantedScopes: [...agent.grantedScopes],
    });
  }

  public getDecisions(): readonly GovernanceDecisionRecord[] {
    return [...this.decisions];
  }

  public getTailHash(): string {
    return this.tailHash;
  }

  public evaluateProposal(
    proposal: GovernanceActionProposal
  ): GovernanceDecisionRecord {
    const reasonCodes: string[] = [];
    let verdict: GovernanceDecisionVerdict = 'PERMITTED';

    const agent = this.registry.get(proposal.agentId);

    if (!agent || !agent.active) {
      verdict = 'DENIED_CONSTITUTIONAL_VIOLATION';
      reasonCodes.push('UNREGISTERED_OR_INACTIVE_AGENT');
    } else if (!agent.grantedScopes.includes(proposal.requiredScope)) {
      verdict = 'DENIED_CONSTITUTIONAL_VIOLATION';
      reasonCodes.push('SCOPE_NOT_GRANTED');
    }

    if (
      typeof proposal.livingStateSnapshotHash !== 'string' ||
      proposal.livingStateSnapshotHash.trim().length < 16 ||
      typeof proposal.payloadHash !== 'string' ||
      proposal.payloadHash.trim().length < 16
    ) {
      verdict = 'DENIED_CONSTITUTIONAL_VIOLATION';
      reasonCodes.push('ARTICLE_II_MISSING_PROVENANCE_DIGEST');
    }

    if (
      verdict === 'PERMITTED' &&
      proposal.mauriState === 'CIRCUIT_OPEN' &&
      MUTATING_SCOPES.has(proposal.requiredScope)
    ) {
      verdict = 'DENIED_MAURI_CIRCUIT_OPEN';
      reasonCodes.push('MAURI_CIRCUIT_BREAKER_BLOCKS_MUTATION');
    }

    if (verdict === 'PERMITTED' && agent) {
      const requiresHumanSignOff =
        proposal.riskTier === 'CRITICAL' ||
        proposal.requiredScope === 'MODIFY_CONSTITUTIONAL_POLICY' ||
        RISK_RANK[proposal.riskTier] > RISK_RANK[agent.maxAutonomousRiskTier];

      if (requiresHumanSignOff) {
        const signOffValidation = this.validateHumanSignOff(
          proposal.humanSignOff,
          proposal.payloadHash,
          proposal.requestedAtMs
        );
        if (!signOffValidation.valid) {
          verdict = 'ESCALATE_HUMAN_SIGNOFF';
          reasonCodes.push(signOffValidation.reasonCode);
        } else {
          reasonCodes.push('HUMAN_SIGNOFF_VERIFIED');
        }
      }
    }

    const prevDecisionHash = this.tailHash;
    const unsignedDecision = {
      proposalId: proposal.proposalId,
      agentId: proposal.agentId,
      requiredScope: proposal.requiredScope,
      riskTier: proposal.riskTier,
      verdict,
      reasonCodes,
      prevDecisionHash,
      evaluatedAtMs: proposal.requestedAtMs,
    };

    const decisionHash = sha256Hex(JSON.stringify(unsignedDecision));
    const record: GovernanceDecisionRecord = {
      decisionId: `gov:${decisionHash.slice(0, 16)}`,
      ...unsignedDecision,
      decisionHash,
    };

    this.decisions.push(record);
    this.tailHash = decisionHash;

    if (this.auditSink) {
      this.auditSink(record);
    }

    return record;
  }

  public verifyDecisionChainIntegrity(): {
    readonly valid: boolean;
    readonly brokenAtIndex: number | null;
  } {
    let expectedPrev = GENESIS_GOVERNANCE_HASH;
    for (let i = 0; i < this.decisions.length; i++) {
      const d = this.decisions[i];
      if (d.prevDecisionHash !== expectedPrev) {
        return { valid: false, brokenAtIndex: i };
      }
      const recomputed = sha256Hex(
        JSON.stringify({
          proposalId: d.proposalId,
          agentId: d.agentId,
          requiredScope: d.requiredScope,
          riskTier: d.riskTier,
          verdict: d.verdict,
          reasonCodes: d.reasonCodes,
          prevDecisionHash: d.prevDecisionHash,
          evaluatedAtMs: d.evaluatedAtMs,
        })
      );
      if (recomputed !== d.decisionHash) {
        return { valid: false, brokenAtIndex: i };
      }
      expectedPrev = d.decisionHash;
    }
    return { valid: true, brokenAtIndex: null };
  }

  private validateHumanSignOff(
    signOff: HumanSignOffAttestation | undefined,
    expectedActionDigest: string,
    nowMs: number
  ): { readonly valid: boolean; readonly reasonCode: string } {
    if (!signOff) {
      return { valid: false, reasonCode: 'HUMAN_SIGNOFF_REQUIRED' };
    }
    if (signOff.actionDigest !== expectedActionDigest) {
      return { valid: false, reasonCode: 'HUMAN_SIGNOFF_DIGEST_MISMATCH' };
    }
    if (
      !Number.isFinite(signOff.ttlMs) ||
      signOff.ttlMs <= 0 ||
      nowMs - signOff.issuedAtMs > signOff.ttlMs ||
      nowMs < signOff.issuedAtMs
    ) {
      return { valid: false, reasonCode: 'HUMAN_SIGNOFF_EXPIRED_OR_FUTURE' };
    }
    const expectedSig = computeExpectedSignOffHash(
      signOff.approverId,
      signOff.actionDigest,
      signOff.issuedAtMs,
      signOff.ttlMs
    );
    if (signOff.signatureHash !== expectedSig) {
      return { valid: false, reasonCode: 'HUMAN_SIGNOFF_SIGNATURE_INVALID' };
    }
    return { valid: true, reasonCode: 'OK' };
  }
}