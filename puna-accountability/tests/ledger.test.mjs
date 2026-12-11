import test from "node:test";
import assert from "node:assert/strict";

import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  appendRecord,
  verifyLedger,
  exportCheckpoint,
  verifyLedgerWithCheckpoint
} from "../ChangeLedger.ts";

async function makeTemporaryLedger() {
  const directory = await mkdtemp(join(tmpdir(), "aroha-ledger-"));

  return {
    directory,
    path: join(directory, "change-ledger.jsonl")
  };
}

function sampleRecord(id, reason = "Test change") {
  return {
    id,
    timestamp: "2026-12-11T00:00:00.000Z",
    reason,
    status: "PROPOSED",
    previousRecordHash: null,
    recordHash: null
  };
}

test("first ledger entry is appended and verified", async () => {
  const temp = await makeTemporaryLedger();

  try {
    const record = await appendRecord(
      temp.path,
      sampleRecord("change-001")
    );

    const result = await verifyLedger(temp.path);

    assert.equal(record.previousRecordHash, null);
    assert.equal(typeof record.recordHash, "string");
    assert.equal(record.recordHash.length, 64);
    assert.equal(result.valid, true);
    assert.equal(result.entries, 1);
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("second entry links to the first entry hash", async () => {
  const temp = await makeTemporaryLedger();

  try {
    const first = await appendRecord(
      temp.path,
      sampleRecord("change-001")
    );

    const second = await appendRecord(
      temp.path,
      sampleRecord("change-002")
    );

    assert.equal(second.previousRecordHash, first.recordHash);

    const result = await verifyLedger(temp.path);

    assert.equal(result.valid, true);
    assert.equal(result.entries, 2);
    assert.equal(result.lastHash, second.recordHash);
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("duplicate change IDs are rejected", async () => {
  const temp = await makeTemporaryLedger();

  try {
    await appendRecord(temp.path, sampleRecord("change-001"));

    await assert.rejects(
      appendRecord(temp.path, sampleRecord("change-001")),
      /Duplicate change ID/
    );
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("altered historical content fails hash verification", async () => {
  const temp = await makeTemporaryLedger();

  try {
    await appendRecord(temp.path, sampleRecord("change-001"));

    const content = await readFile(temp.path, "utf8");
    const record = JSON.parse(content);

    record.reason = "Altered historical reason";

    await writeFile(
      temp.path,
      JSON.stringify(record) + "\n",
      "utf8"
    );

    const result = await verifyLedger(temp.path);

    assert.equal(result.valid, false);
    assert.ok(
      result.failures.some(message =>
        message.includes("record hash mismatch")
      )
    );
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("missing change ID is rejected", async () => {
  const temp = await makeTemporaryLedger();

  try {
    await assert.rejects(
      appendRecord(temp.path, { reason: "No ID" }),
      /valid change ID/
    );
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("corrupted ledger refuses new entries", async () => {
  const temp = await makeTemporaryLedger();

  try {
    await writeFile(temp.path, "this-is-not-valid-json\n", "utf8");

    const result = await verifyLedger(temp.path);

    assert.equal(result.valid, false);

    await assert.rejects(
      appendRecord(temp.path, sampleRecord("change-002")),
      /invalid ledger/i
    );
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("existing lock prevents a second writer", async () => {
  const temp = await makeTemporaryLedger();
  const lockPath = `${temp.path}.lock`;

  try {
    await writeFile(lockPath, "LOCKED BY TEST\n", "utf8");

    await assert.rejects(
      appendRecord(temp.path, sampleRecord("change-001")),
      error => error.code === "EEXIST"
    );
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("exported checkpoint verifies the matching ledger", async () => {
  const temp = await makeTemporaryLedger();
  const checkpointPath = join(temp.directory, "checkpoint.json");

  try {
    await appendRecord(temp.path, sampleRecord("checkpoint-001"));

    const checkpoint = await exportCheckpoint(temp.path, checkpointPath);
    const result = await verifyLedgerWithCheckpoint(
      temp.path,
      checkpointPath
    );

    assert.equal(checkpoint.entries, 1);
    assert.equal(result.valid, true);
    assert.equal(result.entries, 1);
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("checkpoint detects a mismatched final hash", async () => {
  const temp = await makeTemporaryLedger();

  try {
    await appendRecord(temp.path, sampleRecord("checkpoint-002"));

    const result = await verifyLedger(temp.path, "0".repeat(64));

    assert.equal(result.valid, false);
    assert.ok(
      result.failures.includes("Checkpoint final hash mismatch")
    );
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});

test("checkpoint detects a truncated ledger", async () => {
  const temp = await makeTemporaryLedger();
  const checkpointPath = join(temp.directory, "checkpoint.json");

  try {
    await appendRecord(temp.path, sampleRecord("checkpoint-003"));
    await appendRecord(temp.path, sampleRecord("checkpoint-004"));

    await exportCheckpoint(temp.path, checkpointPath);

    const content = await readFile(temp.path, "utf8");
    const firstRecord = content.split("\n")[0] + "\n";

    await writeFile(temp.path, firstRecord, "utf8");

    const result = await verifyLedgerWithCheckpoint(
      temp.path,
      checkpointPath
    );

    assert.equal(result.valid, false);
    assert.ok(
      result.failures.includes("Checkpoint final hash mismatch") ||
      result.failures.includes("Checkpoint entry count mismatch")
    );
  } finally {
    await rm(temp.directory, { recursive: true, force: true });
  }
});
