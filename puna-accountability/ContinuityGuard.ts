export function validateContinuity(
  expectedBaseStateId: string,
  actualLiveStateId: string,
  actualPreviousRecordHash: string | null,
  expectedPreviousRecordHash: string | null
) {
  const failures: string[] = [];

  if (!expectedBaseStateId?.trim()) {
    failures.push("Missing proposal base state");
  }

  if (!actualLiveStateId?.trim()) {
    failures.push("Missing current live state");
  }

  if (
    expectedBaseStateId &&
    actualLiveStateId &&
    expectedBaseStateId !== actualLiveStateId
  ) {
    failures.push("Proposal is stale: live state has changed");
  }

  if (
    expectedPreviousRecordHash !== null &&
    actualPreviousRecordHash !== expectedPreviousRecordHash
  ) {
    failures.push("Historical record hash mismatch");
  }

  return {
    valid: failures.length === 0,
    failures
  };
}
