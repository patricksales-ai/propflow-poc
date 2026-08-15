import type { Anomaly, UtilityCharge } from "../types.js";

/** Deterministic month-over-month utility anomaly detection. No LLM: this is arithmetic.
 *  For each (property, unit, utility) series sorted by month we flag a period when either
 *  the month-over-month change or the z-score against a trailing window crosses a threshold. */

export interface DetectOptions {
  pctThreshold?: number; // flag if |MoM change| >= this (e.g. 0.4 = 40%)
  zThreshold?: number; // flag if |z-score vs trailing window| >= this
  window?: number; // trailing months for the z-score baseline
}

const key = (c: UtilityCharge) => `${c.propertyId}|${c.unitId}|${c.utilityType}`;

function severity(deltaPct: number): Anomaly["severity"] {
  const a = Math.abs(deltaPct);
  if (a >= 1.0) return "high";
  if (a >= 0.6) return "medium";
  return "low";
}

export function detectAnomalies(charges: UtilityCharge[], opts: DetectOptions = {}): Anomaly[] {
  const pctThreshold = opts.pctThreshold ?? 0.4;
  const zThreshold = opts.zThreshold ?? 2.5;
  const window = opts.window ?? 3;

  // group into series
  const series = new Map<string, UtilityCharge[]>();
  for (const c of charges) {
    const arr = series.get(key(c)) ?? [];
    arr.push(c);
    series.set(key(c), arr);
  }

  const anomalies: Anomaly[] = [];

  for (const arr of series.values()) {
    arr.sort((a, b) => a.period.localeCompare(b.period));

    for (let i = 1; i < arr.length; i++) {
      const cur = arr[i]!;
      const prev = arr[i - 1]!;

      // month-over-month change vs the previous month
      const deltaPct = prev.amount === 0 ? 0 : (cur.amount - prev.amount) / prev.amount;

      // z-score vs the trailing window (excludes the current point)
      const trailing = arr.slice(Math.max(0, i - window), i).map((c) => c.amount);
      const mean = trailing.reduce((s, v) => s + v, 0) / trailing.length;
      const variance = trailing.reduce((s, v) => s + (v - mean) ** 2, 0) / trailing.length;
      const std = Math.sqrt(variance);
      const z = std === 0 ? 0 : (cur.amount - mean) / std;
      const cv = mean === 0 ? 0 : std / mean; // coefficient of variation

      const byPct = Math.abs(deltaPct) >= pctThreshold;
      // Only trust the z-score once we have a full trailing window AND the series has some
      // real spread (cv >= 5%). On a near-constant series a tiny bump yields a huge z, which
      // would over-flag noise; the pct test still catches genuine spikes there.
      const byZ = trailing.length >= window && cv >= 0.05 && Math.abs(z) >= zThreshold;
      if (!byPct && !byZ) continue;

      anomalies.push({
        propertyId: cur.propertyId,
        unitId: cur.unitId,
        utilityType: cur.utilityType,
        period: cur.period,
        method: byPct ? "pct_change" : "zscore",
        baseline: byPct ? prev.amount : Number(mean.toFixed(2)),
        observed: cur.amount,
        deltaPct: Number(deltaPct.toFixed(3)),
        severity: severity(deltaPct),
      });
    }
  }

  return anomalies;
}
