/** Shared domain types. These mirror the normalized tables in db/schema.sql. */

export interface UtilityCharge {
  propertyId: string;
  unitId: string;
  utilityType: string; // electric | water | gas | ...
  period: string; // YYYY-MM (month)
  amount: number;
  sourceChargeId: string; // Rent Manager charge id -> upsert key
}

export interface MaintenanceEmail {
  graphMessageId: string; // Microsoft Graph message id -> upsert key
  mailbox: string;
  receivedAt: string; // ISO
  from: string;
  subject: string;
  body: string;
  propertyId?: string;
  unitId?: string;
  leaseId?: string;
}

export interface LeaseClauses {
  leaseId: string;
  unitId: string;
  /** Free-text clauses relevant to maintenance responsibility, as they appear in the lease. */
  clauses: { ref: string; text: string }[];
}

export type Responsibility = "tenant" | "landlord" | "needs_info";

export interface TriageResult {
  graphMessageId: string;
  classification: Responsibility;
  confidence: number; // 0..1
  leaseClauseRef: string | null;
  rationale: string;
  model: string;
  status: "auto_approved" | "pending_review";
}

export interface Anomaly {
  propertyId: string;
  unitId: string;
  utilityType: string;
  period: string;
  method: "pct_change" | "zscore";
  baseline: number;
  observed: number;
  deltaPct: number;
  severity: "low" | "medium" | "high";
}
