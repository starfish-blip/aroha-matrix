import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { LivingStateEngine } from './LivingStateEngine';
import {
  LivingStateAuditRecord,
  PunaLivingStateBridge,
} from './PunaLivingStateBridge';
import {
  LivingStateMutationProposal,
  LivingStateTransitionOutcome,
} from './LivingStateTypes';
import { MauriHomeostasisEngine } from '../homeostasis/MauriHomeostasisEngine';
import {
  MauriHomeostasisAuditRecord,
  MauriHomeostasisVerdict,
} from '../homeostasis/MauriHomeostasisTypes';

export interface HttpRequestLike {
  readonly body?: unknown;
}

export interface HttpResponseLike {
  status(code: number): HttpResponseLike;
  json(payload: unknown): void;
}

export type NextFnLike = (err?: unknown) => void;

const DEFAULT_LEDGER_FILE = path.resolve(
  process.cwd(),
  'logs',
  'puna_telemetry_ledger.jsonl'
);

function appendLedgerEntry(
  channel: string,
  record: unknown,
  recordedAtMs: number,
  ledgerPath: string = DEFAULT_LEDGER_FILE
): void {
  const dir = path.dirname(ledgerPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let prevHash = '0000000000000000000000000000000000000000000000000000000000000000';
  if (fs.existsSync(ledgerPath)) {
    const raw = fs.readFileSync(ledgerPath, 'utf8').trim();
    if (raw.length > 0) {
      const lines = raw.split(/\r?\n/);
      const lastLine = lines[lines.length - 1];
      try {
        const parsed = JSON.parse(lastLine) as { hash?: string; entryHash?: string };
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

  const line = JSON.stringify({ ...unsignedEntry, hash }) + '\n';
  fs.appendFileSync(ledgerPath, line, { encoding: 'utf8' });
}

const singletonEngine = new LivingStateEngine(
  {
    baseFrequencyHz: 408.3,
    binauralOffsetHz: 7.83,
    chladniModeM: 3,
    chladniModeN: 5,
    gainNormalized: 0.35,
  },
  {
    phaseName: 'Rakaunui',
    lunarDayIndex: 15,
    illuminationRatio: 0.96,
    epochIso: '2026-12-22T00:00:00.000Z',
  },
  [
    {
      nodeId: 'aroha-matrix-local',
      transport: 'local',
      lastHeartbeatMs: Date.now(),
      latencyMs: 0,
    },
  ]
);

const singletonBridge = new PunaLivingStateBridge(
  singletonEngine,
  (record: LivingStateAuditRecord) => {
    appendLedgerEntry('PRIORITY_4_LIVING_STATE', record, record.recordedAtMs);
  }
);

const singletonHomeostasis = new MauriHomeostasisEngine(
  {},
  (record: MauriHomeostasisAuditRecord) => {
    appendLedgerEntry('PRIORITY_5_MAURI_HOMEOSTASIS', record, record.recordedAtMs);
  }
);

export function getLivingStateEngine(): LivingStateEngine {
  return singletonEngine;
}

export function getLivingStateBridge(): PunaLivingStateBridge {
  return singletonBridge;
}

export function getMauriHomeostasisEngine(): MauriHomeostasisEngine {
  return singletonHomeostasis;
}

export function handleGetLivingState(
  _req: HttpRequestLike,
  res: HttpResponseLike
): void {
  const nowMs = Date.now();
  const freshness = singletonEngine.evaluateFreshness(nowMs);
  const snapshot = singletonEngine.getCurrentSnapshot();
  const integrity = singletonEngine.verifyChainIntegrity();

  res.status(200).json({
    ok: true,
    freshness,
    integrity,
    historyLength: singletonEngine.getHistory().length,
    homeostasisState: singletonHomeostasis.getState(),
    snapshot,
  });
}

export function handlePostLivingState(
  req: HttpRequestLike,
  res: HttpResponseLike,
  next: NextFnLike
): void {
  try {
    const body = (req.body ?? {}) as Partial<LivingStateMutationProposal> & {
      telemetry?: {
        harmonicSaturationRatio?: number;
        systemLoadRatio?: number;
        meshJitterMs?: number;
      };
    };

    const nowMs =
      typeof body.proposedAtMs === 'number' && Number.isFinite(body.proposedAtMs)
        ? body.proposedAtMs
        : Date.now();

    const actor =
      typeof body.actor === 'string' && body.actor.trim().length > 0
        ? body.actor.trim()
        : 'api-client';

    const reason =
      typeof body.reason === 'string' && body.reason.trim().length > 0
        ? body.reason.trim()
        : 'runtime-state-update';

    const harmonicSaturationRatio =
      typeof body.telemetry?.harmonicSaturationRatio === 'number' &&
      Number.isFinite(body.telemetry.harmonicSaturationRatio)
        ? body.telemetry.harmonicSaturationRatio
        : 0.1;

    const systemLoadRatio =
      typeof body.telemetry?.systemLoadRatio === 'number' &&
      Number.isFinite(body.telemetry.systemLoadRatio)
        ? body.telemetry.systemLoadRatio
        : 0.25;

    const meshJitterMs =
      typeof body.telemetry?.meshJitterMs === 'number' &&
      Number.isFinite(body.telemetry.meshJitterMs)
        ? body.telemetry.meshJitterMs
        : 10;

    if (singletonHomeostasis.getState() === 'CIRCUIT_OPEN') {
      const currentSnap = singletonEngine.getCurrentSnapshot();
      const probeOutcome: LivingStateTransitionOutcome = {
        accepted: true,
        verdict: currentSnap.verdict,
        reasonCodes: ['CIRCUIT_OPEN_PROBE'],
        previousSnapshot: currentSnap,
        activeSnapshot: currentSnap,
      };
      const probeVerdict: MauriHomeostasisVerdict = singletonHomeostasis.evaluate(
        {
          observedAtMs: nowMs,
          harmonicSaturationRatio,
          systemLoadRatio,
          meshJitterMs,
          transitionOutcome: probeOutcome,
        },
        actor
      );

      if (!probeVerdict.directives.allowStateMutations) {
        res.status(423).json({
          ok: false,
          lockedByCircuitBreaker: true,
          homeostasis: probeVerdict,
        });
        return;
      }
    }

    const proposal: LivingStateMutationProposal = {
      actor,
      reason,
      proposedAtMs: nowMs,
      ttlMs: typeof body.ttlMs === 'number' ? body.ttlMs : undefined,
      acoustic: body.acoustic,
      maramataka: body.maramataka,
      meshNodes: body.meshNodes,
    };

    const outcome = singletonBridge.applyWithAccountability(proposal);
    const homeostasis = singletonHomeostasis.evaluate(
      {
        observedAtMs: nowMs,
        harmonicSaturationRatio,
        systemLoadRatio,
        meshJitterMs,
        transitionOutcome: outcome,
      },
      actor
    );

    const statusCode = outcome.accepted ? 200 : 422;
    res.status(statusCode).json({
      ok: outcome.accepted,
      outcome,
      homeostasis,
    });
  } catch (err) {
    next(err);
  }
}

export function registerLivingStateRoutes(app: {
  get: (path: string, handler: (req: HttpRequestLike, res: HttpResponseLike) => void) => void;
  post: (
    path: string,
    handler: (req: HttpRequestLike, res: HttpResponseLike, next: NextFnLike) => void
  ) => void;
}): void {
  app.get('/api/living-state', handleGetLivingState);
  app.post('/api/living-state', handlePostLivingState);
}