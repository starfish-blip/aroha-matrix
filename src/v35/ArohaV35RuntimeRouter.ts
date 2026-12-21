import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import {
  getLivingStateEngine,
  getMauriHomeostasisEngine,
  HttpRequestLike,
  HttpResponseLike,
  NextFnLike,
} from '../living_state/LivingStateRuntime';
import { KnowledgeGraphEngine } from '../knowledge_graph/KnowledgeGraphEngine';
import { KnowledgeGraphAuditRecord } from '../knowledge_graph/KnowledgeGraphTypes';
import { ResonanceLaboratoryEngine } from '../resonance_lab/ResonanceLaboratoryEngine';
import {
  ResonanceExperimentProposal,
  ResonanceLabAuditRecord,
} from '../resonance_lab/ResonanceLabTypes';
import { AiGovernanceEngine } from '../governance/AiGovernanceEngine';
import {
  GovernanceActionProposal,
  GovernanceDecisionRecord,
} from '../governance/AiGovernanceTypes';

const DEFAULT_LEDGER_FILE = path.resolve(
  process.cwd(),
  'logs',
  'puna_telemetry_ledger.jsonl'
);

function appendV35LedgerEntry(
  channel: string,
  record: unknown,
  recordedAtMs: number,
  ledgerPath: string = DEFAULT_LEDGER_FILE
): void {
  const dir = path.dirname(ledgerPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let prevHash =
    '0000000000000000000000000000000000000000000000000000000000000000';
  if (fs.existsSync(ledgerPath)) {
    const raw = fs.readFileSync(ledgerPath, 'utf8').trim();
    if (raw.length > 0) {
      const lines = raw.split(/\r?\n/);
      const lastLine = lines[lines.length - 1];
      try {
        const parsed = JSON.parse(lastLine) as {
          hash?: string;
          entryHash?: string;
        };
        prevHash = parsed.hash ?? parsed.entryHash ?? prevHash;
      } catch {
        prevHash = createHash('sha256').update(lastLine, 'utf8').digest('hex');
      }
    }
  }

  const unsignedEntry = {
    timestamp: new Date(recordedAtMs).toISOString(),
    channel,
    record,
    prevHash,
  };

  const hash = createHash('sha256')
    .update(JSON.stringify(unsignedEntry), 'utf8')
    .digest('hex');

  fs.appendFileSync(
    ledgerPath,
    JSON.stringify({ ...unsignedEntry, hash }) + '\n',
    'utf8'
  );
}

const knowledgeGraph = new KnowledgeGraphEngine(
  (record: KnowledgeGraphAuditRecord) => {
    appendV35LedgerEntry(
      'PRIORITY_6_KNOWLEDGE_GRAPH',
      record,
      record.recordedAtMs
    );
  }
);

const resonanceLab = new ResonanceLaboratoryEngine(
  knowledgeGraph,
  (record: ResonanceLabAuditRecord) => {
    appendV35LedgerEntry(
      'PRIORITY_7_RESONANCE_LAB',
      record,
      record.recordedAtMs
    );
  }
);

const aiGovernance = new AiGovernanceEngine(
  (record: GovernanceDecisionRecord) => {
    appendV35LedgerEntry(
      'PRIORITY_8_AI_GOVERNANCE',
      record,
      record.evaluatedAtMs
    );
  }
);

aiGovernance.registerAgent({
  agentId: 'aroha-matrix-operator',
  roleLabel: 'AROHA Spatial-Acoustic Runtime',
  grantedScopes: [
    'READ_TELEMETRY',
    'PROPOSE_LIVING_STATE',
    'EXECUTE_RESONANCE_LAB',
    'MUTATE_KNOWLEDGE_GRAPH',
    'DISPATCH_MESH_COMMAND',
  ],
  maxAutonomousRiskTier: 'ELEVATED',
  active: true,
});

// Seed initial LivingState snapshot into KnowledgeGraph
const initialSnap = getLivingStateEngine().getCurrentSnapshot();
knowledgeGraph.ingestLivingStateSnapshot(
  initialSnap,
  getMauriHomeostasisEngine().getState(),
  1.0,
  'v35-bootstrap'
);

export function handleGetV35Status(
  _req: HttpRequestLike,
  res: HttpResponseLike
): void {
  const nowMs = Date.now();
  const living = getLivingStateEngine();
  const mauri = getMauriHomeostasisEngine();

  res.status(200).json({
    ok: true,
    version: 'v35',
    prioritiesActive: [1, 2, 3, 4, 5, 6, 7, 8],
    livingState: {
      freshness: living.evaluateFreshness(nowMs),
      integrity: living.verifyChainIntegrity(),
      snapshot: living.getCurrentSnapshot(),
    },
    mauriHomeostasis: {
      state: mauri.getState(),
    },
    knowledgeGraph: {
      chainHash: knowledgeGraph.getChainHash(),
      integrity: knowledgeGraph.verifyGraphChainIntegrity(),
    },
    resonanceLab: {
      experimentCount: resonanceLab.getExperiments().length,
    },
    aiGovernance: {
      tailHash: aiGovernance.getTailHash(),
      decisionCount: aiGovernance.getDecisions().length,
      integrity: aiGovernance.verifyDecisionChainIntegrity(),
    },
  });
}

export function handleGetV35KnowledgeGraph(
  _req: HttpRequestLike,
  res: HttpResponseLike
): void {
  const payload = knowledgeGraph.exportRelationalPayload(Date.now());
  res.status(200).json({
    ok: true,
    graph: payload,
  });
}

export function handlePostV35ResonanceExecute(
  req: HttpRequestLike,
  res: HttpResponseLike,
  next: NextFnLike
): void {
  try {
    const body = (req.body ?? {}) as Partial<ResonanceExperimentProposal>;
    const snap = getLivingStateEngine().getCurrentSnapshot();
    const mauriState = getMauriHomeostasisEngine().getState();
    const nowMs =
      typeof body.executedAtMs === 'number' && Number.isFinite(body.executedAtMs)
        ? body.executedAtMs
        : Date.now();

    const proposal: ResonanceExperimentProposal = {
      actor:
        typeof body.actor === 'string' && body.actor.trim().length > 0
          ? body.actor.trim()
          : 'api-client',
      label:
        typeof body.label === 'string' && body.label.trim().length > 0
          ? body.label.trim()
          : 'runtime-resonance-run',
      seed:
        typeof body.seed === 'string' && body.seed.trim().length > 0
          ? body.seed.trim()
          : `seed-${nowMs}`,
      executedAtMs: nowMs,
      ttlMs:
        typeof body.ttlMs === 'number' && body.ttlMs > 0 ? body.ttlMs : 300_000,
      livingStateSnapshotHash: snap.hash,
      mauriState,
      dichotic: body.dichotic ?? {
        leftCarrierHz: 404.385,
        rightCarrierHz: 412.215,
        beatFrequencyHz: 7.83,
        gainNormalized: snap.acoustic.gainNormalized,
        morseOvertoneEnabled: true,
        morseOvertoneHz: 408.3,
      },
      chladni: body.chladni ?? {
        modeM: snap.acoustic.chladniModeM,
        modeN: snap.acoustic.chladniModeN,
        plateAspectRatio: 1.0,
      },
    };

    const record = resonanceLab.executeExperiment(proposal);
    const statusCode = record.verdict === 'VERIFIED_RESONANCE' ? 200 : 422;
    res.status(statusCode).json({
      ok: record.verdict === 'VERIFIED_RESONANCE',
      experiment: record,
    });
  } catch (err) {
    next(err);
  }
}

export function handlePostV35GovernanceEvaluate(
  req: HttpRequestLike,
  res: HttpResponseLike,
  next: NextFnLike
): void {
  try {
    const body = (req.body ?? {}) as Partial<GovernanceActionProposal>;
    const snap = getLivingStateEngine().getCurrentSnapshot();
    const mauriState = getMauriHomeostasisEngine().getState();
    const nowMs =
      typeof body.requestedAtMs === 'number' &&
      Number.isFinite(body.requestedAtMs)
        ? body.requestedAtMs
        : Date.now();

    const proposal: GovernanceActionProposal = {
      proposalId:
        typeof body.proposalId === 'string' && body.proposalId.trim().length > 0
          ? body.proposalId.trim()
          : `prop-${nowMs}`,
      agentId:
        typeof body.agentId === 'string' && body.agentId.trim().length > 0
          ? body.agentId.trim()
          : 'aroha-matrix-operator',
      requiredScope: body.requiredScope ?? 'READ_TELEMETRY',
      riskTier: body.riskTier ?? 'LOW',
      targetResource:
        typeof body.targetResource === 'string' &&
        body.targetResource.trim().length > 0
          ? body.targetResource.trim()
          : 'v35:runtime',
      payloadHash:
        typeof body.payloadHash === 'string' && body.payloadHash.length >= 16
          ? body.payloadHash
          : snap.hash,
      livingStateSnapshotHash: snap.hash,
      mauriState,
      requestedAtMs: nowMs,
      humanSignOff: body.humanSignOff,
    };

    const decision = aiGovernance.evaluateProposal(proposal);
    const statusCode = decision.verdict === 'PERMITTED' ? 200 : 403;
    res.status(statusCode).json({
      ok: decision.verdict === 'PERMITTED',
      decision,
    });
  } catch (err) {
    next(err);
  }
}

export function registerArohaV35UnifiedRoutes(app: {
  get: (
    path: string,
    handler: (req: HttpRequestLike, res: HttpResponseLike) => void
  ) => void;
  post: (
    path: string,
    handler: (
      req: HttpRequestLike,
      res: HttpResponseLike,
      next: NextFnLike
    ) => void
  ) => void;
}): void {
  app.get('/api/v35/status', handleGetV35Status);
  app.get('/api/v35/knowledge-graph', handleGetV35KnowledgeGraph);
  app.post('/api/v35/resonance-lab/execute', handlePostV35ResonanceExecute);
  app.post('/api/v35/governance/evaluate', handlePostV35GovernanceEvaluate);
}