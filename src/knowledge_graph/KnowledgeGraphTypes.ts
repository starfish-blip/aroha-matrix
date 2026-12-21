export type KnowledgeNodeKind =
  | 'MARAMATAKA_PHASE'
  | 'CHLADNI_MODE'
  | 'ACOUSTIC_CARRIER'
  | 'LIVING_STATE_SNAPSHOT'
  | 'MAURI_VERDICT'
  | 'CONCEPT_NODE';

export type KnowledgeEdgeRelation =
  | 'RESONATES_WITH'
  | 'OBSERVED_IN_PHASE'
  | 'DERIVED_FROM_SNAPSHOT'
  | 'REGULATED_BY_MAURI'
  | 'HARMONIC_RATIO';

export type KnowledgeMetadataValue = string | number | boolean;

export interface KnowledgeGraphNode {
  readonly id: string;
  readonly kind: KnowledgeNodeKind;
  readonly label: string;
  readonly provenanceHash: string;
  readonly confidenceWeight: number;
  readonly recordedAtMs: number;
  readonly ttlMs: number;
  readonly metadata: Readonly<Record<string, KnowledgeMetadataValue>>;
}

export interface KnowledgeGraphEdge {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly relation: KnowledgeEdgeRelation;
  readonly provenanceHash: string;
  readonly confidenceWeight: number;
  readonly recordedAtMs: number;
}

export interface KnowledgeGraphNeighborhood {
  readonly rootNodeId: string;
  readonly activeNodes: readonly KnowledgeGraphNode[];
  readonly edges: readonly KnowledgeGraphEdge[];
  readonly quarantinedNodeIds: readonly string[];
  readonly chainHash: string;
}

export interface KnowledgeGraphExportPayload {
  readonly layer: 'PRIORITY_6_KNOWLEDGE_GRAPH';
  readonly exportedAtMs: number;
  readonly chainHash: string;
  readonly nodes: readonly KnowledgeGraphNode[];
  readonly edges: readonly KnowledgeGraphEdge[];
  readonly quarantinedNodeIds: readonly string[];
}

export interface KnowledgeGraphAuditRecord {
  readonly layer: 'PRIORITY_6_KNOWLEDGE_GRAPH';
  readonly actor: string;
  readonly operation: 'UPSERT_NODE' | 'UPSERT_EDGE' | 'INGEST_SNAPSHOT';
  readonly entityId: string;
  readonly provenanceHash: string;
  readonly chainHash: string;
  readonly recordedAtMs: number;
}

export type KnowledgeGraphAuditSink = (record: KnowledgeGraphAuditRecord) => void;