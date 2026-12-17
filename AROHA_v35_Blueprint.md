# AROHA v35 Architectural Blueprint

## 8-Layer Architecture Overview

| Layer | Name | Core Responsibility | Primary Artifacts |
| :--- | :--- | :--- | :--- |
| **1** | **Puna Accountability** | Append-only JSONL ledger, canonical change records, hash chaining, rollback metadata | `src/accountability/PunaAccountabilityLedger.ts`, `src/accountability/PunaChangeRecord.ts`, `src/accountability/PunaStateTransitionGuard.ts` |
| **2** | **Reality Calibration** | Evidence provenance authentication, freshness checks, external checkpoint gating | `src/verification/EvidenceAuthenticator.ts`, `src/verification/ExternalCheckpoint.ts` |
| **3** | **Degraded-State Governance** | Consecutive failure tracking, quarantine triggers, safe-mode enforcement | `PunaStateTransitionGuard.ts` (circuit-breaker state) |
| **4** | **Source Hygiene & CI Gates** | BOM stripping, conflict/suppression scans, local `tsc --noEmit`, tamper tests | `scripts/Sanitize-ArohaV35Sources.ps1`, `scripts/Verify-ArohaV35Chain.ps1`, `.git/hooks/pre-commit` |
| **5** | **Telemetry & Mesh Transport** | Local-first event streaming, encrypted device handoff, WebSocket relay | FastAPI SSE / Tailscale mesh nodes |
| **6** | **Reactive Workspace & UI** | Interactive verification surfaces, Maramataka/check-in interfaces | `public/checkin.html`, `vercel.json` |
| **7** | **Log & Storage Lifecycle** | Bounded disk usage, automated log pruning, cache hygiene | `scripts/Prune-ArohaLogs.ps1` |
| **8** | **Constitutional Audit** | Invariant enforcement and human-readable governance specification | `AROHA_CONSTITUTION.md` |

## Verification Pipeline
1. Run `scripts\Sanitize-ArohaV35Sources.ps1`
2. Run `.\node_modules\.bin\tsc.cmd --noEmit`
3. Run `scripts\Verify-ArohaV35Chain.ps1` (JSONL reload + tamper detection + degraded threshold)
4. Commit and push to `origin main`