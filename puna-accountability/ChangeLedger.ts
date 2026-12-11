import { createHash } from "node:crypto";
import { mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname } from "node:path";

function stableValue(value: any): any {
  if (Array.isArray(value)) return value.map(stableValue);

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, stableValue(value[key])])
    );
  }

  return value;
}

function hashRecord(record: any): string {
  const { recordHash, ...payload } = record;
  const canonical = JSON.stringify(stableValue(payload));
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

async function readEntries(path: string): Promise<any[]> {
  let content: string;

  try {
    content = await readFile(path, "utf8");
  } catch (error: any) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  if (!content) return [];

  if (!content.endsWith("\n")) {
    throw new Error("Ledger ends with an incomplete record");
  }

  return content.trimEnd().split("\n").map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`Invalid JSON at ledger line ${index + 1}`);
    }
  });
}

export async function verifyLedger(
  path: string,
  expectedLastHash?: string | null
) {
  const failures: string[] = [];
  let entries: any[];

  try {
    entries = await readEntries(path);
  } catch (error: any) {
    return {
      valid: false,
      entries: 0,
      lastHash: null,
      failures: [error.message]
    };
  }

  let expectedPreviousHash: string | null = null;

  for (let index = 0; index < entries.length; index++) {
    const record = entries[index];

    if (!record || typeof record !== "object" || Array.isArray(record)) {
      failures.push(`Record ${index + 1}: invalid record structure`);
      continue;
    }

    if (!record.id) {
      failures.push(`Record ${index + 1}: missing ID`);
    }

    if (record.previousRecordHash !== expectedPreviousHash) {
      failures.push(`Record ${index + 1}: previous hash mismatch`);
    }

    const calculatedHash = hashRecord(record);

    if (record.recordHash !== calculatedHash) {
      failures.push(`Record ${index + 1}: record hash mismatch`);
    }

    expectedPreviousHash = record.recordHash ?? null;
  }

  const lastHash = entries.length
    ? entries[entries.length - 1]?.recordHash ?? null
    : null;

  if (
    expectedLastHash !== undefined &&
    lastHash !== expectedLastHash
  ) {
    failures.push("Checkpoint final hash mismatch");
  }

  return {
    valid: failures.length === 0,
    entries: entries.length,
    lastHash,
    failures
  };
}

export async function appendRecord(path: string, input: any) {
  if (!input || typeof input.id !== "string" || !input.id.trim()) {
    throw new Error("A valid change ID is required");
  }

  await mkdir(dirname(path), { recursive: true });

  const lockPath = `${path}.lock`;
  let lockHandle: any;

  try {
    lockHandle = await open(lockPath, "wx");

    const existing = await verifyLedger(path);

    if (!existing.valid) {
      throw new Error(
        `Cannot append to an invalid ledger: ${existing.failures.join("; ")}`
      );
    }

    const entries = await readEntries(path);

    if (entries.some(entry => entry.id === input.id)) {
      throw new Error(`Duplicate change ID: ${input.id}`);
    }

    const record = structuredClone(input);
    record.previousRecordHash = existing.lastHash;
    delete record.recordHash;
    record.recordHash = hashRecord(record);

    const output = JSON.stringify(record) + "\n";
    const ledgerHandle = await open(path, "a");

    try {
      await ledgerHandle.writeFile(output, "utf8");
      await ledgerHandle.sync();
    } finally {
      await ledgerHandle.close();
    }

    return record;
  } finally {
    if (lockHandle) {
      await lockHandle.close();
      await rm(lockPath, { force: true });
    }
  }
}

export async function exportCheckpoint(
  ledgerPath: string,
  checkpointPath: string
) {
  const result = await verifyLedger(ledgerPath);

  if (!result.valid) {
    throw new Error(
      `Cannot checkpoint an invalid ledger: ${result.failures.join("; ")}`
    );
  }

  const checkpoint = {
    format: "AROHA_LEDGER_CHECKPOINT_V1",
    entries: result.entries,
    lastHash: result.lastHash
  };

  await mkdir(dirname(checkpointPath), { recursive: true });

  let handle: any;

  try {
    handle = await open(checkpointPath, "wx");
    await handle.writeFile(
      JSON.stringify(checkpoint, null, 2) + "\n",
      "utf8"
    );
    await handle.sync();
  } catch (error) {
    if (handle) {
      await handle.close();
      handle = null;
      await rm(checkpointPath, { force: true });
    }
    throw error;
  } finally {
    if (handle) await handle.close();
  }

  return checkpoint;
}

export async function verifyLedgerWithCheckpoint(
  ledgerPath: string,
  checkpointPath: string
) {
  let checkpoint: any;

  try {
    const content = await readFile(checkpointPath, "utf8");
    checkpoint = JSON.parse(content);
  } catch (error: any) {
    return {
      valid: false,
      entries: 0,
      lastHash: null,
      failures: [`Cannot read checkpoint: ${error.message}`]
    };
  }

  if (
    checkpoint?.format !== "AROHA_LEDGER_CHECKPOINT_V1" ||
    !Number.isInteger(checkpoint.entries) ||
    checkpoint.entries < 0 ||
    !(
      checkpoint.lastHash === null ||
      (
        typeof checkpoint.lastHash === "string" &&
        /^[a-f0-9]{64}$/.test(checkpoint.lastHash)
      )
    )
  ) {
    return {
      valid: false,
      entries: 0,
      lastHash: null,
      failures: ["Invalid checkpoint structure"]
    };
  }

  const result = await verifyLedger(ledgerPath, checkpoint.lastHash);

  if (result.entries !== checkpoint.entries) {
    result.valid = false;
    result.failures.push("Checkpoint entry count mismatch");
  }

  return result;
}
