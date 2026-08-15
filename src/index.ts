import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fetchMaintenanceEmails } from "./clients/graph.js";
import { fetchUtilityCharges, pingAuth } from "./clients/rentManager.js";
import { classifyResponsibility } from "./triage/classify.js";
import { detectAnomalies } from "./anomalies/detect.js";
import { persistAnomalies, persistTriage } from "./clients/supabase.js";
import { idempotencyKey } from "./lib/idempotency.js";
import { env, graphConfigured, rmConfigured, supabaseConfigured } from "./lib/env.js";
import type { LeaseClauses } from "./types.js";

/** POC runner. With no credentials it runs entirely against fixtures/ and the mock
 *  classifier, so `npm run poc` produces output on a clean checkout. Add creds in .env to
 *  exercise the live Rent Manager / Microsoft Graph / Claude / Supabase paths. */

const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];

async function loadLeases(): Promise<Map<string, LeaseClauses>> {
  const path = fileURLToPath(new URL("../fixtures/leases.json", import.meta.url));
  const list = JSON.parse(await readFile(path, "utf8")) as LeaseClauses[];
  return new Map(list.map((l) => [l.leaseId, l]));
}

function banner() {
  console.log("PropFlow POC");
  console.log("  Rent Manager :", rmConfigured() ? "live" : "fixtures");
  console.log("  Microsoft Graph:", graphConfigured() ? "live" : "fixtures");
  console.log("  Claude        :", env.anthropicKey ? `live (${env.anthropicModel})` : "mock classifier");
  console.log("  Supabase      :", supabaseConfigured() ? "live (will upsert)" : "off (stdout only)");
  console.log("");
}

async function runTriage() {
  const [emails, leases] = await Promise.all([fetchMaintenanceEmails(), loadLeases()]);
  console.log(`# Email triage — ${emails.length} message(s)`);

  const results = [];
  for (const email of emails) {
    const lease = email.leaseId ? leases.get(email.leaseId) : undefined;
    const jobKey = idempotencyKey("triage", email.graphMessageId);
    const r = await classifyResponsibility(email, lease);
    results.push(r);
    const flag = r.status === "auto_approved" ? "AUTO " : "REVIEW";
    console.log(
      `  [${flag}] ${email.subject}\n` +
        `           -> ${r.classification} (conf ${r.confidence}, clause ${r.leaseClauseRef ?? "none"}) ` +
        `[${jobKey}]`,
    );
  }
  const reviewed = results.filter((r) => r.status === "pending_review").length;
  console.log(`  summary: ${results.length - reviewed} auto-approved, ${reviewed} routed to human review`);

  const persisted = await persistTriage(results);
  if (persisted) console.log(`  persisted ${persisted} triage row(s) to Supabase`);
  console.log("");
  return results;
}

async function runAnomalies() {
  const charges = await fetchUtilityCharges();
  const anomalies = detectAnomalies(charges);
  console.log(`# Utility anomalies — ${charges.length} charge(s), ${anomalies.length} flagged`);
  for (const a of anomalies) {
    console.log(
      `  [${a.severity.toUpperCase()}] ${a.propertyId}/${a.unitId} ${a.utilityType} ${a.period}: ` +
        `${a.observed} vs baseline ${a.baseline} (${(a.deltaPct * 100).toFixed(0)}%, ${a.method})`,
    );
  }
  const persisted = await persistAnomalies(anomalies);
  if (persisted) console.log(`  persisted ${persisted} anomaly row(s) to Supabase`);
  console.log("");
  return anomalies;
}

async function main() {
  banner();
  if (rmConfigured()) console.log("RM auth:", await pingAuth(), "\n");

  if (only === "triage") return void (await runTriage());
  if (only === "anomalies") return void (await runAnomalies());
  await runTriage();
  await runAnomalies();
}

main().catch((err) => {
  console.error("POC failed:", err);
  process.exit(1);
});
