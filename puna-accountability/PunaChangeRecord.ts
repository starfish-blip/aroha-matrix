export type ChangeStatus =
  | "PROPOSED"
  | "UNDER_REVIEW"
  | "VALIDATED"
  | "AUTHORISED"
  | "COMMITTED"
  | "REJECTED"
  | "ROLLED_BACK";

export interface PunaChangeRecord {
  id: string;
  timestamp: string;
  previousStateId: string;
  proposedStateId: string;
  reason: string;
  objective: string;
  provenanceId: string;

  evidence: {
    sourceId: string;
    sourceType: string;
    supports: string;
    verified: boolean;
  }[];

  axioms: {
    unity: "PASS" | "FAIL" | "PENDING";
    clarity: "PASS" | "FAIL" | "PENDING";
    growth: "PASS" | "FAIL" | "PENDING";
  };

  tradeoffs: {
    benefits: string[];
    costs: string[];
    risks: string[];
    alternatives: string[];
  };

  mauriShift: {
    integrity: number | null;
    connectivity: number | null;
    clarity: number | null;
    capability: number | null;
    continuity: number | null;
    classification: string;
  };

  status: ChangeStatus;
  validationResults: string[];
  authorisedBy: string | null;
  previousRecordHash: string | null;
  recordHash: string | null;
}
