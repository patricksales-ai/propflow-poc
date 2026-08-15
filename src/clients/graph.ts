import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { env, graphConfigured } from "../lib/env.js";
import { withRetry, RetryableError } from "../lib/retry.js";
import type { MaintenanceEmail } from "../types.js";

/** Microsoft Graph mailbox reader (app-only / client-credentials).
 *  Needs an Entra app registration with admin-consented application permission Mail.Read
 *  on the maintenance mailbox. When Graph env vars are absent, reads fixtures/. */

const fixturePath = (name: string) =>
  fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

async function readFixture<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(fixturePath(name), "utf8")) as T;
}

async function getAppToken(): Promise<string> {
  const body = new URLSearchParams({
    client_id: env.graph.clientId!,
    client_secret: env.graph.clientSecret!,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });
  return withRetry(async () => {
    const res = await fetch(`https://login.microsoftonline.com/${env.graph.tenantId}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (res.status === 429 || res.status >= 500) throw new RetryableError(`graph token ${res.status}`);
    if (!res.ok) throw new Error(`graph token failed: ${res.status} ${await res.text()}`);
    return ((await res.json()) as any).access_token as string;
  });
}

/** Fetch recent messages from the maintenance mailbox. In production this is paired with a
 *  change-notification subscription (webhook) for near-real-time delivery; this pull is the
 *  delta-sweep safety net. Returns the normalized MaintenanceEmail shape. */
export async function fetchMaintenanceEmails(top = 25): Promise<MaintenanceEmail[]> {
  if (!graphConfigured()) return readFixture<MaintenanceEmail[]>("emails.json");

  const token = await getAppToken();
  const url =
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env.graph.mailbox!)}/messages` +
    `?$top=${top}&$select=id,subject,body,from,receivedDateTime&$orderby=receivedDateTime desc`;

  const data = await withRetry(async () => {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 429) {
      const retryAfterMs = Number(res.headers.get("Retry-After")) * 1000 || undefined;
      throw new RetryableError("graph 429", retryAfterMs);
    }
    if (res.status >= 500) throw new RetryableError(`graph ${res.status}`);
    if (!res.ok) throw new Error(`graph messages -> ${res.status}`);
    return (await res.json()) as any;
  });

  return (data.value as any[]).map((m) => ({
    graphMessageId: String(m.id),
    mailbox: env.graph.mailbox!,
    receivedAt: String(m.receivedDateTime),
    from: String(m.from?.emailAddress?.address ?? ""),
    subject: String(m.subject ?? ""),
    body: String(m.body?.content ?? "").replace(/<[^>]+>/g, " ").trim(),
  }));
}
