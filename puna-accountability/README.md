# Living Puna Accountability Engine

Independent accountability layer for AROHA.

Modules:
- PunaChangeRecord.ts
- ChangeValidator.ts
- MauriShiftCalculator.ts
- ContinuityGuard.ts
- TradeoffEngine.ts
- ProvenanceGraph.ts

Purpose:
Preserve reasons, evidence, decisions, trade-offs,
state transitions and validation history.

This is an isolated initial implementation.
It does not modify or automatically connect to
the existing AROHA runtime.

Next phase:
- Persistent append-only ChangeLedger
- Hash-linked records
- Automated tests
- Integration adapters
- Human authorisation gate
