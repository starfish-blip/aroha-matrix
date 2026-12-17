# AROHA Constitution (v35)

## Article I — Purpose and Scope
This constitution defines the non-negotiable operational invariants for the AROHA v35 architecture across verification, state transitions, and accountability logging.

## Article II — Reality Calibration and Provenance
1. **No Unverified State:** Every external input or state transition must pass `EvidenceAuthenticator` provenance checks before acceptance.
2. **Explicit Checkpoint Outcomes:** `ExternalCheckpoint` evaluations must resolve deterministically to `APPROVED`, `REJECTED`, or `QUARANTINED`.
3. **Stale Evidence Quarantine:** Evidence exceeding freshness thresholds must be quarantined rather than silently accepted.

## Article III — Puna Accountability
1. **Append-Only Ledger:** All committed, rolled-back, rejected, or quarantined transitions must be recorded in `PunaAccountabilityLedger` (JSONL).
2. **Cryptographic Chain Integrity:** Every `PunaChangeRecord` must hash its canonical payload and link to the prior record hash. Any hash mismatch invalidates the chain.
3. **Degraded-State Circuit Breaker:** Three consecutive verification or transition failures must trip the degraded-state guard and halt automated progression until cleared.

## Article IV — Source Hygiene and Verification Gates
1. All TypeScript and PowerShell source files must be UTF-8 (no BOM).
2. No merge conflict markers, TypeScript suppression directives, or stray `console.log` statements may pass pre-commit checks.
3. `scripts\Verify-ArohaV35Chain.ps1` and local `tsc --noEmit` must pass before production deployment.