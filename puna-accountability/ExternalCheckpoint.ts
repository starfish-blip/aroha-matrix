import { dirname, resolve } from "node:path";

import {
  exportCheckpoint,
  verifyLedgerWithCheckpoint
} from "./ChangeLedger.ts";

function assertSeparateCheckpointDirectory(
  ledgerPath: string,
  checkpointPath: string
) {
  const ledgerDirectory = dirname(resolve(ledgerPath));
  const checkpointDirectory = dirname(resolve(checkpointPath));

  if (ledgerDirectory.toLowerCase() === checkpointDirectory.toLowerCase()) {
    throw new Error(
      "External checkpoint must be stored in a different directory from the ledger"
    );
  }
}

export async function createExternalCheckpoint(
  ledgerPath: string,
  checkpointPath: string
) {
  assertSeparateCheckpointDirectory(ledgerPath, checkpointPath);

  return await exportCheckpoint(ledgerPath, checkpointPath);
}

export async function verifyExternalCheckpoint(
  ledgerPath: string,
  checkpointPath: string
) {
  assertSeparateCheckpointDirectory(ledgerPath, checkpointPath);

  return await verifyLedgerWithCheckpoint(ledgerPath, checkpointPath);
}