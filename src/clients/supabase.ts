import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, supabaseConfigured } from "../lib/env.js";
import type { Anomaly, TriageResult } from "../types.js";

/** Optional persistence. With Supabase env vars set, triage + anomaly results upsert into
 *  the tables in db/schema.sql (idempotent on their natural keys). Without them, the POC
 *  just returns results to the caller and prints them — no datastore required to demo. */

let cached: SupabaseClient | null | undefined;

function client(): SupabaseClient | null {
  if (cached !== undefined) return cached;
  cached = supabaseConfigured()
    ? createClient(env.supabase.url!, env.supabase.serviceRoleKey!, { auth: { persistSession: false } })
    : null;
  return cached;
}

export async function persistTriage(results: TriageResult[]): Promise<number> {
  const db = client();
  if (!db || results.length === 0) return 0;
  const rows = results.map((r) => ({
    graph_message_id: r.graphMessageId,
    classification: r.classification,
    confidence: r.confidence,
    lease_clause_ref: r.leaseClauseRef,
    rationale: r.rationale,
    model: r.model,
    status: r.status,
  }));
  const { error } = await db.from("triage_results").upsert(rows, { onConflict: "graph_message_id" });
  if (error) throw new Error(`persistTriage: ${error.message}`);
  return rows.length;
}

export async function persistAnomalies(anomalies: Anomaly[]): Promise<number> {
  const db = client();
  if (!db || anomalies.length === 0) return 0;
  const rows = anomalies.map((a) => ({
    property_id: a.propertyId,
    unit_id: a.unitId,
    utility_type: a.utilityType,
    period: `${a.period}-01`,
    method: a.method,
    baseline: a.baseline,
    observed: a.observed,
    delta_pct: a.deltaPct,
    severity: a.severity,
  }));
  const { error } = await db
    .from("anomalies")
    .upsert(rows, { onConflict: "property_id,unit_id,utility_type,period" });
  if (error) throw new Error(`persistAnomalies: ${error.message}`);
  return rows.length;
}
