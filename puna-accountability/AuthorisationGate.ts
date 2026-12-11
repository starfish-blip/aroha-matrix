import type { PunaChangeRecord } from "./PunaChangeRecord.ts";

export function checkCommitAuthorization(record: PunaChangeRecord) {
  const failures: string[] = [];

  if (record.status !== "AUTHORISED") {
    failures.push("Change has not been authorised");
  }

  if (!record.authorisedBy?.trim()) {
    failures.push("Missing authorising person");
  }

  return {
    allowed: failures.length === 0,
    failures
  };
}
