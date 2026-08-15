import { z } from "zod";
import type { LeaseClauses, MaintenanceEmail, Responsibility, TriageResult } from "../types.js";
import { env } from "../lib/env.js";
import { getAnthropic } from "../clients/anthropic.js";
import { withRetry, RetryableError } from "../lib/retry.js";

/** The model's output is constrained to this shape and validated. Anything off-schema is
 *  rejected rather than trusted. Note `leaseClauseRef` is required: a decision that cites
 *  no clause is treated as ungrounded and sent to review. */
const DecisionSchema = z.object({
  classification: z.enum(["tenant", "landlord", "needs_info"]),
  confidence: z.number().min(0).max(1),
  leaseClauseRef: z.string(),
  rationale: z.string(),
});
type Decision = z.infer<typeof DecisionSchema>;

const TOOL = {
  name: "record_decision",
  description: "Record the maintenance-responsibility decision for this email.",
  input_schema: {
    type: "object" as const,
    required: ["classification", "confidence", "leaseClauseRef", "rationale"],
    properties: {
      classification: { type: "string", enum: ["tenant", "landlord", "needs_info"] },
      confidence: { type: "number", minimum: 0, maximum: 1 },
      leaseClauseRef: { type: "string", description: "The clause ref you relied on, or empty if none applies." },
      rationale: { type: "string" },
    },
  },
};

function prompt(email: MaintenanceEmail, lease: LeaseClauses | undefined): string {
  const clauses = lease?.clauses.map((c) => `[${c.ref}] ${c.text}`).join("\n") ?? "(no lease clauses available)";
  return (
    "Decide whether this maintenance request is the tenant's or the landlord's responsibility, " +
    "using ONLY the lease clauses provided. Cite the clause ref you relied on. " +
    "If the clauses do not settle it, return \"needs_info\" — do not guess.\n\n" +
    `MAINTENANCE EMAIL\nSubject: ${email.subject}\n${email.body}\n\n` +
    `LEASE CLAUSES\n${clauses}`
  );
}

/** Apply the guardrail: ungrounded, low-confidence, or "needs_info" decisions never
 *  auto-approve — they go to a human queue. This is the single rule that keeps the LLM
 *  from acting on something it can't defend. */
function gate(d: Decision, threshold: number): TriageResult["status"] {
  const grounded = d.leaseClauseRef.trim().length > 0;
  const confident = d.confidence >= threshold;
  if (d.classification === "needs_info" || !grounded || !confident) return "pending_review";
  return "auto_approved";
}

/** Deterministic offline stand-in for the LLM, so the pipeline runs with no API key.
 *  Deliberately conservative: it keyword-matches the lease clauses and stays under the
 *  confidence threshold on anything ambiguous, so most items route to review. */
function mockDecision(email: MaintenanceEmail, lease: LeaseClauses | undefined): Decision {
  const words = new Set(
    `${email.subject} ${email.body}`.toLowerCase().split(/\W+/).filter((w) => w.length > 4),
  );

  // pick the clause sharing the most distinctive terms with the request
  let best: { ref: string; text: string } | undefined;
  let bestScore = 0;
  for (const c of lease?.clauses ?? []) {
    const score = c.text
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 4 && words.has(w)).length;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  if (!best || bestScore === 0) {
    return { classification: "needs_info", confidence: 0.3, leaseClauseRef: "", rationale: "mock: no clause matched the request text." };
  }
  const landlord = /landlord|owner|structural|hvac|roof|plumbing/.test(best.text.toLowerCase());
  const cls: Responsibility = landlord ? "landlord" : "tenant";
  // more shared terms -> more confidence; a single weak match stays under the gate
  const confidence = bestScore >= 2 ? 0.85 : 0.7;
  return { classification: cls, confidence, leaseClauseRef: best.ref, rationale: `mock: matched clause ${best.ref} on ${bestScore} term(s).` };
}

export async function classifyResponsibility(
  email: MaintenanceEmail,
  lease: LeaseClauses | undefined,
): Promise<TriageResult> {
  const threshold = env.triageConfidenceThreshold;
  const client = getAnthropic();

  let decision: Decision;
  let model: string;

  if (!client) {
    decision = mockDecision(email, lease);
    model = "mock-classifier";
  } else {
    model = env.anthropicModel;
    const raw = await withRetry(async () => {
      try {
        const msg = await client.messages.create({
          model,
          max_tokens: 500,
          tools: [TOOL],
          tool_choice: { type: "tool", name: "record_decision" },
          messages: [{ role: "user", content: prompt(email, lease) }],
        });
        const block = msg.content.find((b) => b.type === "tool_use");
        if (!block || block.type !== "tool_use") throw new Error("model returned no tool_use block");
        return block.input;
      } catch (err: any) {
        // surface rate limits / transient 5xx to the retry layer
        const status = err?.status ?? err?.response?.status;
        if (status === 429 || (status >= 500 && status < 600)) {
          const retryAfter = Number(err?.headers?.["retry-after"]) * 1000 || undefined;
          throw new RetryableError(`anthropic ${status}`, retryAfter);
        }
        throw err;
      }
    });

    const parsed = DecisionSchema.safeParse(raw);
    if (!parsed.success) {
      // schema violation -> do not trust the output, route to a human
      return {
        graphMessageId: email.graphMessageId,
        classification: "needs_info",
        confidence: 0,
        leaseClauseRef: null,
        rationale: `output failed schema validation: ${parsed.error.message}`,
        model,
        status: "pending_review",
      };
    }
    decision = parsed.data;
  }

  return {
    graphMessageId: email.graphMessageId,
    classification: decision.classification,
    confidence: decision.confidence,
    leaseClauseRef: decision.leaseClauseRef.trim() || null,
    rationale: decision.rationale,
    model,
    status: gate(decision, threshold),
  };
}
