import Anthropic from "@anthropic-ai/sdk";
import { env } from "../lib/env.js";

let cached: Anthropic | null | undefined;

/** Returns a Claude client, or null when no API key is set (the POC then uses the
 *  deterministic mock classifier so it still runs end to end offline). */
export function getAnthropic(): Anthropic | null {
  if (cached !== undefined) return cached;
  cached = env.anthropicKey ? new Anthropic({ apiKey: env.anthropicKey }) : null;
  return cached;
}
