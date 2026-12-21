import { createHash } from 'crypto';
import { LivingStateSnapshot } from '../living_state/LivingStateTypes';
import { MauriBalanceState } from '../homeostasis/MauriHomeostasisTypes';
import {
  KnowledgeGraphAuditSink,
  KnowledgeGraphEdge,
  KnowledgeGraphExportPayload,
  KnowledgeGraphNeighborhood,
  KnowledgeGraphNode,
} from './KnowledgeGraphTypes';

const GENESIS_GRAPH_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function validateProvenanceAndWeight(
  provenanceHash: string,
  confidenceWeight: number,
  recordedAtMs: number
): void {
  if (typeof provenanceHash !== 'string' || provenanceHash.trim().length < 8) {
    throw new Error('ARTICLE_II_MISSING_PROVENANCE_HASH');
  }
  if (!Number.isFinite(confidenceWeight) || confidenceWeight < 0 || confidenceWeight > 1) {
    throw new Error('INVALID_CONFIDENCE_WEIGHT');
  }
  if (!Number.isFinite(recordedAtMs) || recordedAtMs <= 0) {
    throw new Error('INVALID_RECORDED_TIMESTAMP');
  }
}

export class KnowledgeGraphEngine {
  private readonly nodes = new Map<string, KnowledgeGraphNode>();
  private readonly edges = new Map<string, KnowledgeGraphEdge>();
  private chainHash: string = GENESIS_GRAPH_HASH;

  public constructor(private readonly auditSink?: KnowledgeGraphAuditSink) {}

  public getChainHash(): string {
    return this.chainHash;
  }

  public getNode(id: string): KnowledgeGraphNode | undefined {
    return this.nodes.get(id);
  }

  public getEdge(id: string): KnowledgeGraphEdge | undefined {
    return this.edges.get(id);
  }

  public upsertNode(
    node: KnowledgeGraphNode,
    actor: string = 'knowledge-graph-engine'
  ): KnowledgeGraphNode {
    validateProvenanceAndWeight(
      node.provenanceHash,
      node.confidenceWeight,
      node.recordedAtMs
    );
    if (!Number.isFinite(node.ttlMs) || node.ttlMs <= 0) {
      throw new Error('INVALID_NODE_TTL_MS');
    }

    const stored: KnowledgeGraphNode = {
      ...node,
      metadata: { ...node.metadata },
    };

    this.nodes.set(stored.id, stored);
    this.chainHash = this.computeFullGraphHash();

    if (this.auditSink) {
      this.auditSink({
        layer: 'PRIORITY_6_KNOWLEDGE_GRAPH',
        actor,
        operation: 'UPSERT_NODE',
        entityId: stored.id,
        provenanceHash: stored.provenanceHash,
        chainHash: this.chainHash,
        recordedAtMs: stored.recordedAtMs,
      });
    }

    return stored;
  }

  public upsertEdge(
    edge: KnowledgeGraphEdge,
    actor: string = 'knowledge-graph-engine'
  ): KnowledgeGraphEdge {
    validateProvenanceAndWeight(
      edge.provenanceHash,
      edge.confidenceWeight,
      edge.recordedAtMs
    );
    if (!this.nodes.has(edge.sourceId) || !this.nodes.has(edge.targetId)) {
      throw new Error('DANGLING_EDGE_ENDPOINT');
    }

    const stored: KnowledgeGraphEdge = { ...edge };
    this.edges.set(stored.id, stored);
    this.chainHash = this.computeFullGraphHash();

    if (this.auditSink) {
      this.auditSink({
        layer: 'PRIORITY_6_KNOWLEDGE_GRAPH',
        actor,
        operation: 'UPSERT_EDGE',
        entityId: stored.id,
        provenanceHash: stored.provenanceHash,
        chainHash: this.chainHash,
        recordedAtMs: stored.recordedAtMs,
      });
    }

    return stored;
  }

  public ingestLivingStateSnapshot(
    snapshot: LivingStateSnapshot,
    mauriState?: MauriBalanceState,
    confidenceWeight: number = 1.0,
    actor: string = 'living-state-ingestor'
  ): {
    readonly snapshotNodeId: string;
    readonly chainHash: string;
  } {
    validateProvenanceAndWeight(
      snapshot.hash,
      confidenceWeight,
      snapshot.timestampMs
    );

    const snapshotNodeId = `snap:${snapshot.hash}`;
    const phaseNodeId = `maramataka:${snapshot.maramataka.lunarDayIndex}:${snapshot.maramataka.phaseName}`;
    const modeNodeId = `chladni:${snapshot.acoustic.chladniModeM}x${snapshot.acoustic.chladniModeN}`;
    const carrierNodeId = `carrier:${snapshot.acoustic.baseFrequencyHz}Hz`;

    this.upsertNode(
      {
        id: snapshotNodeId,
        kind: 'LIVING_STATE_SNAPSHOT',
        label: `Snapshot #${snapshot.sequence} (${snapshot.verdict})`,
        provenanceHash: snapshot.hash,
        confidenceWeight,
        recordedAtMs: snapshot.timestampMs,
        ttlMs: snapshot.ttlMs,
        metadata: {
          sequence: snapshot.sequence,
          verdict: snapshot.verdict,
          prevHash: snapshot.prevHash,
        },
      },
      actor
    );

    this.upsertNode(
      {
        id: phaseNodeId,
        kind: 'MARAMATAKA_PHASE',
        label: `${snapshot.maramataka.phaseName} (Day ${snapshot.maramataka.lunarDayIndex})`,
        provenanceHash: snapshot.hash,
        confidenceWeight,
        recordedAtMs: snapshot.timestampMs,
        ttlMs: snapshot.ttlMs,
        metadata: {
          phaseName: snapshot.maramataka.phaseName,
          lunarDayIndex: snapshot.maramataka.lunarDayIndex,
          illuminationRatio: snapshot.maramataka.illuminationRatio,
        },
      },
      actor
    );

    this.upsertNode(
      {
        id: modeNodeId,
        kind: 'CHLADNI_MODE',
        label: `Chladni (${snapshot.acoustic.chladniModeM}, ${snapshot.acoustic.chladniModeN})`,
        provenanceHash: snapshot.hash,
        confidenceWeight,
        recordedAtMs: snapshot.timestampMs,
        ttlMs: snapshot.ttlMs,
        metadata: {
          chladniModeM: snapshot.acoustic.chladniModeM,
          chladniModeN: snapshot.acoustic.chladniModeN,
        },
      },
      actor
    );

    this.upsertNode(
      {
        id: carrierNodeId,
        kind: 'ACOUSTIC_CARRIER',
        label: `${snapshot.acoustic.baseFrequencyHz} Hz / ${snapshot.acoustic.binauralOffsetHz} Hz`,
        provenanceHash: snapshot.hash,
        confidenceWeight,
        recordedAtMs: snapshot.timestampMs,
        ttlMs: snapshot.ttlMs,
        metadata: {
          baseFrequencyHz: snapshot.acoustic.baseFrequencyHz,
          binauralOffsetHz: snapshot.acoustic.binauralOffsetHz,
          gainNormalized: snapshot.acoustic.gainNormalized,
        },
      },
      actor
    );

    this.upsertEdge(
      {
        id: `edge:${snapshotNodeId}->${phaseNodeId}`,
        sourceId: snapshotNodeId,
        targetId: phaseNodeId,
        relation: 'OBSERVED_IN_PHASE',
        provenanceHash: snapshot.hash,
        confidenceWeight,
        recordedAtMs: snapshot.timestampMs,
      },
      actor
    );

    this.upsertEdge(
      {
        id: `edge:${carrierNodeId}->${modeNodeId}`,
        sourceId: carrierNodeId,
        targetId: modeNodeId,
        relation: 'RESONATES_WITH',
        provenanceHash: snapshot.hash,
        confidenceWeight,
        recordedAtMs: snapshot.timestampMs,
      },
      actor
    );

    this.upsertEdge(
      {
        id: `edge:${modeNodeId}->${snapshotNodeId}`,
        sourceId: modeNodeId,
        targetId: snapshotNodeId,
        relation: 'DERIVED_FROM_SNAPSHOT',
        provenanceHash: snapshot.hash,
        confidenceWeight,
        recordedAtMs: snapshot.timestampMs,
      },
      actor
    );

    if (mauriState) {
      const mauriNodeId = `mauri:${mauriState}`;
      this.upsertNode(
        {
          id: mauriNodeId,
          kind: 'MAURI_VERDICT',
          label: `Mauri ${mauriState}`,
          provenanceHash: snapshot.hash,
          confidenceWeight,
          recordedAtMs: snapshot.timestampMs,
          ttlMs: snapshot.ttlMs,
          metadata: {
            mauriState,
          },
        },
        actor
      );

      this.upsertEdge(
        {
          id: `edge:${snapshotNodeId}->${mauriNodeId}`,
          sourceId: snapshotNodeId,
          targetId: mauriNodeId,
          relation: 'REGULATED_BY_MAURI',
          provenanceHash: snapshot.hash,
          confidenceWeight,
          recordedAtMs: snapshot.timestampMs,
        },
        actor
      );
    }

    if (this.auditSink) {
      this.auditSink({
        layer: 'PRIORITY_6_KNOWLEDGE_GRAPH',
        actor,
        operation: 'INGEST_SNAPSHOT',
        entityId: snapshotNodeId,
        provenanceHash: snapshot.hash,
        chainHash: this.chainHash,
        recordedAtMs: snapshot.timestampMs,
      });
    }

    return {
      snapshotNodeId,
      chainHash: this.chainHash,
    };
  }

  public queryNeighborhood(
    rootNodeId: string,
    nowMs: number = Date.now(),
    minConfidence: number = 0
  ): KnowledgeGraphNeighborhood {
    const quarantinedNodeIds: string[] = [];
    const connectedIds = new Set<string>([rootNodeId]);
    const matchingEdges: KnowledgeGraphEdge[] = [];

    for (const edge of this.edges.values()) {
      if (edge.confidenceWeight < minConfidence) {
        continue;
      }
      if (edge.sourceId === rootNodeId || edge.targetId === rootNodeId) {
        matchingEdges.push(edge);
        connectedIds.add(edge.sourceId);
        connectedIds.add(edge.targetId);
      }
    }

    const activeNodes: KnowledgeGraphNode[] = [];
    for (const id of Array.from(connectedIds).sort()) {
      const node = this.nodes.get(id);
      if (!node) {
        continue;
      }
      if (nowMs - node.recordedAtMs > node.ttlMs) {
        quarantinedNodeIds.push(node.id);
      } else if (node.confidenceWeight >= minConfidence) {
        activeNodes.push(node);
      }
    }

    matchingEdges.sort((a, b) => a.id.localeCompare(b.id));

    return {
      rootNodeId,
      activeNodes,
      edges: matchingEdges,
      quarantinedNodeIds,
      chainHash: this.chainHash,
    };
  }

  public exportRelationalPayload(
    nowMs: number = Date.now()
  ): KnowledgeGraphExportPayload {
    const allNodes = Array.from(this.nodes.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    );
    const allEdges = Array.from(this.edges.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    );

    const activeNodes: KnowledgeGraphNode[] = [];
    const quarantinedNodeIds: string[] = [];

    for (const node of allNodes) {
      if (nowMs - node.recordedAtMs > node.ttlMs) {
        quarantinedNodeIds.push(node.id);
      } else {
        activeNodes.push(node);
      }
    }

    return {
      layer: 'PRIORITY_6_KNOWLEDGE_GRAPH',
      exportedAtMs: nowMs,
      chainHash: this.chainHash,
      nodes: activeNodes,
      edges: allEdges,
      quarantinedNodeIds,
    };
  }

  public verifyGraphChainIntegrity(): {
    readonly valid: boolean;
    readonly expectedHash: string;
    readonly actualHash: string;
  } {
    const actualHash = this.computeFullGraphHash();
    return {
      valid: actualHash === this.chainHash,
      expectedHash: this.chainHash,
      actualHash,
    };
  }

  private computeFullGraphHash(): string {
    const sortedNodes = Array.from(this.nodes.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    );
    const sortedEdges = Array.from(this.edges.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    );

    const canonical = JSON.stringify({
      nodes: sortedNodes,
      edges: sortedEdges,
    });
    return sha256Hex(canonical);
  }
}