import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { env, rmConfigured } from "../lib/env.js";
import { withRetry, RetryableError } from "../lib/retry.js";
import type { UtilityCharge } from "../types.js";

/** Rent Manager Integration API client.
 *  Auth is a session token from POST /Authentication/AuthorizeUser, returned as a string
 *  and passed on every later call as the `X-RM12Api-ApiToken` header. When RM env vars are
 *  absent, `fetchUtilityCharges()` reads fixtures/ so the POC runs without live access. */

const fixturePath = (name: string) =>
  fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

async function readFixture<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(fixturePath(name), "utf8")) as T;
}

let tokenCache: string | undefined;

async function getApiToken(): Promise<string> {
  if (tokenCache) return tokenCache;
  const token = await withRetry(async () => {
    const res = await fetch(`${env.rm.baseUrl}/Authentication/AuthorizeUser`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        Username: env.rm.user,
        Password: env.rm.password,
        LocationID: env.rm.locationId,
      }),
    });
    if (res.status === 429 || res.status >= 500) throw new RetryableError(`RM auth ${res.status}`);
    if (!res.ok) throw new Error(`RM auth failed: ${res.status} ${await res.text()}`);
    return (await res.text()).replace(/"/g, "");
  });
  tokenCache = token;
  return token;
}

/** Rate-limit-aware GET. Honors Retry-After on 429 and retries transient 5xx. */
async function rmGet<T>(path: string): Promise<T> {
  const token = await getApiToken();
  return withRetry(async () => {
    const res = await fetch(`${env.rm.baseUrl}${path}`, {
      headers: { "X-RM12Api-ApiToken": token, Accept: "application/json" },
    });
    if (res.status === 429) {
      const retryAfterMs = Number(res.headers.get("Retry-After")) * 1000 || undefined;
      throw new RetryableError("RM 429", retryAfterMs);
    }
    if (res.status >= 500) throw new RetryableError(`RM ${res.status}`);
    if (!res.ok) throw new Error(`RM GET ${path} -> ${res.status}`);
    return (await res.json()) as T;
  });
}

/** Pull utility charges. Live shape depends on the client's GL/charge setup, so the live
 *  branch is intentionally a thin sketch to be finalized against a real account in Phase 1;
 *  the fixture branch is the runnable demo path. */
export async function fetchUtilityCharges(): Promise<UtilityCharge[]> {
  if (!rmConfigured()) return readFixture<UtilityCharge[]>("utility-charges.json");

  // Live sketch: fetch charges with paging, map to the normalized UtilityCharge shape.
  const raw = await rmGet<any[]>("/Charges?embeds=Property,Unit&pageSize=500");
  return raw.map((c) => ({
    propertyId: String(c.PropertyID),
    unitId: String(c.UnitID),
    utilityType: String(c.ChargeTypeName ?? "unknown").toLowerCase(),
    period: String(c.Date).slice(0, 7),
    amount: Number(c.Amount),
    sourceChargeId: String(c.ChargeID),
  }));
}

/** Auth-only spike used by `npm run poc` when RM creds are present, to prove connectivity. */
export async function pingAuth(): Promise<{ ok: boolean; note: string }> {
  if (!rmConfigured()) return { ok: false, note: "RM not configured — using fixtures" };
  const token = await getApiToken();
  return { ok: token.length > 0, note: `authorized, token length ${token.length}` };
}
