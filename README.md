# PropFlow POC

A proof-of-concept for the property-management automation described in my proposal: sync
**Rent Manager** + **Microsoft 365** into a local Postgres store, triage inbound maintenance
emails into **tenant vs. landlord** responsibility with LLM guardrails, and detect
**month-over-month utility cost anomalies** deterministically.

It's a skeleton, not the finished system. The point is to show the shape: where the LLM is
used (and where it isn't), how outputs are kept trustworthy, and how reliability is built in.

## Runs offline out of the box

Every credential is optional. With none set, the POC runs against `fixtures/` and a mock
classifier, so it produces output on a clean checkout:

```bash
npm install
npm run poc
```

Add real credentials in `.env` (copy `.env.example`) to exercise the live paths one at a time:
Rent Manager, Microsoft Graph, Claude, and Supabase persistence each switch from fixture to
live independently, based on which env vars are present.

```bash
npm run poc:triage      # email triage only
npm run poc:anomalies   # utility anomaly detection only
npm test                # deterministic anomaly-logic tests
npm run typecheck
```

## What it demonstrates

| Capability | Where | AI? |
|---|---|---|
| Maintenance email triage (tenant vs. landlord) | `src/triage/classify.ts` | Yes — Claude, tool-use, schema-validated, grounded on lease clauses |
| Utility anomaly detection | `src/anomalies/detect.ts` | No — deterministic month-over-month + z-score |
| Rent Manager auth + fetch | `src/clients/rentManager.ts` | No |
| Microsoft Graph mailbox read | `src/clients/graph.ts` | No |
| Idempotent persistence | `src/clients/supabase.ts`, `db/schema.sql` | No |

### The guardrail (the important part)

The LLM classifies and explains; it never acts on its own. In `classify.ts`:

- Output is constrained to a strict schema and **validated** (zod). Off-schema → routed to a human.
- The model must **cite the lease clause** it relied on. No citation → treated as ungrounded → review.
- A **confidence threshold** routes anything uncertain, or any `needs_info`, to a human queue.
- Nothing here writes back to Rent Manager. Write-backs are a later phase, behind approval.

This is the same discipline that came out of a real incident where an LLM invented a booking:
it may never assert anything a tool (or a document) hasn't confirmed.

### Reliability primitives

- `src/lib/retry.ts` — exponential backoff + full jitter, honors `Retry-After` on 429s.
- `src/lib/idempotency.ts` — stable job keys so replays upsert instead of double-acting.
- `db/schema.sql` — unique constraints on external ids and on the utility tuple, so sync and
  result writes are upserts; plus `jobs` / `dead_letter` / `sync_state` for queueing,
  dead-lettering, and silent-failure detection.

## Project structure

```
src/
  clients/     rentManager.ts  graph.ts  anthropic.ts  supabase.ts   (live path + fixture fallback)
  triage/      classify.ts     (schema + guardrails + Claude/mock)
  anomalies/   detect.ts       (deterministic detection)
  lib/         retry.ts  idempotency.ts  env.ts
  types.ts     index.ts        (runner)
fixtures/      emails.json  leases.json  utility-charges.json
db/schema.sql  test/anomalies.test.ts
```

## Not in this skeleton (would come in the phased build)

Audit invoice package generation, Graph change-notification subscriptions (this uses the
delta-sweep pull), Rent Manager write-backs, the Next.js human-review UI, and the eval
harness. Those are scoped in the proposal.
