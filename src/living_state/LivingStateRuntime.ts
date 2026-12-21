import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { LivingStateEngine } from './LivingStateEngine';
import {
  LivingStateAuditRecord,
  PunaLivingStateBridge,
} from './PunaLivingStateBridge';
import { LivingStateMutationProposal } from './LivingStateTypes';

const DEFAULT_LEDGER_FILE = path.resolve(
  process.cwd(),
  'logs',
  'puna_telemetry_ledger.jsonl'
);

function appendLedgerAuditRecord(
  record: LivingStateAuditRecord,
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
    timestamp: new Date(record.recordedAtMs).toISOString(),
    channel: 'PRIORITY_4_LIVING_STATE',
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

const singletonBridge = new PunaLivingStateBridge(singletonEngine, (record) => {
  appendLedgerAuditRecord(record);
});

export function getLivingStateEngine(): LivingStateEngine {
  return singletonEngine;
}

export function getLivingStateBridge(): PunaLivingStateBridge {
  return singletonBridge;
}

export function handleGetLivingState(_req: Request, res: Response): void {
  const nowMs = Date.now();
  const freshness = singletonEngine.evaluateFreshness(nowMs);
  const snapshot = singletonEngine.getCurrentSnapshot();
  const integrity = singletonEngine.verifyChainIntegrity();

  res.status(200).json({
    ok: true,
    freshness,
    integrity,
    historyLength: singletonEngine.getHistory().length,
    snapshot,
  });
}

export function handlePostLivingState(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const body = (req.body ?? {}) as Partial<LivingStateMutationProposal>;
    const proposal: LivingStateMutationProposal = {
      actor: typeof body.actor === 'string' && body.actor.trim().length > 0
        ? body.actor.trim()
        : 'api-client',
      reason: typeof body.reason === 'string' && body.reason.trim().length > 0
        ? body.reason.trim()
        : 'runtime-state-update',
      proposedAtMs: typeof body.proposedAtMs === 'number' && Number.isFinite(body.proposedAtMs)
        ? body.proposedAtMs
        : Date.now(),
      ttlMs: typeof body.ttlMs === 'number' ? body.ttlMs : undefined,
      acoustic: body.acoustic,
      maramataka: body.maramataka,
      meshNodes: body.meshNodes,
    };

    const outcome = singletonBridge.applyWithAccountability(proposal);
    const statusCode = outcome.accepted ? 200 : 422;

    res.status(statusCode).json({
      ok: outcome.accepted,
      outcome,
    });
  } catch (err) {
    next(err);
  }
}

export function registerLivingStateRoutes(app: {
  get: (path: string, handler: (req: Request, res: Response) => void) => void;
  post: (path: string, handler: (req: Request, res: Response, next: NextFunction) => void) => void;
}): void {
  app.get('/api/living-state', handleGetLivingState);
  app.post('/api/living-state', handlePostLivingState);
}