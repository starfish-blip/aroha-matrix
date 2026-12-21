import { MauriBalanceState } from '../homeostasis/MauriHomeostasisTypes';

export type AgentCapabilityScope =
  | 'READ_TELEMETRY'
  | 'PROPOSE_LIVING_STATE'
  | 'EXECUTE_RESONANCE_LAB'
  | 'MUTATE_KNOWLEDGE_GRAPH'
  | 'DISPATCH_MESH_COMMAND'
  | 'MODIFY_CONSTITUTIONAL_POLICY';

export type GovernanceRiskTier = 'LOW' | 'ELEVATED' | 'CRITICAL';

export type GovernanceDecisionVerdict =
  | 'PERMITTED'
  | 'ESCALATE_HUMAN_SIGNOFF'
  | 'DENIED_CONSTITUTIONAL_VIOLATION'
  | 'DENIED_MAURI_CIRCUIT_OPEN';

export interface AgentRegistration {
  readonly agentId: string;
  readonly roleLabel: string;
  readonly grantedScopes: readonly AgentCapabilityScope[];
  readonly maxAutonomousRiskTier: GovernanceRiskTier;
  readonly active: boolean;
}

export interface HumanSignOffAttestation {
  readonly approverId: string;
  readonly actionDigest: string;
  readonly issuedAtMs: number;
  readonly ttlMs: number;
  readonly signatureHash: string;
}

export interface GovernanceActionProposal {
  readonly proposalId: string;
  readonly agentId: string;
  readonly requiredScope: AgentCapabilityScope;
  readonly riskTier: GovernanceRiskTier;
  readonly targetResource: string;
  readonly payloadHash: string;
  readonly livingStateSnapshotHash: string;
  readonly mauriState: MauriBalanceState;
  readonly requestedAtMs: number;
  readonly humanSignOff?: HumanSignOffAttestation;
}

export interface GovernanceDecisionRecord {
  readonly decisionId: string;
  readonly proposalId: string;
  readonly agentId: string;
  readonly requiredScope: AgentCapabilityScope;
  readonly riskTier: GovernanceRiskTier;
  readonly verdict: GovernanceDecisionVerdict;
  readonly reasonCodes: readonly string[];
  readonly decisionHash: string;
  readonly prevDecisionHash: string;
  readonly evaluatedAtMs: number;
}

export type GovernanceAuditSink = (record: GovernanceDecisionRecord) => void;