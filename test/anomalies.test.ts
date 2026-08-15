import assert from "node:assert/strict";
import { detectAnomalies } from "../src/anomalies/detect.js";
import type { UtilityCharge } from "../src/types.js";

/** Tiny dependency-free test runner. Run: `npm test`. */
let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

const charge = (period: string, amount: number, i: number): UtilityCharge => ({
  propertyId: "P1",
  unitId: "U1",
  utilityType: "electric",
  period,
  amount,
  sourceChargeId: `C-${i}`,
});

console.log("detectAnomalies");

test("flags a large month-over-month spike as pct_change", () => {
  const series = [120, 118, 125, 119, 305].map((a, i) => charge(`2026-0${i + 1}`, a, i));
  const out = detectAnomalies(series);
  const may = out.find((a) => a.period === "2026-05");
  assert.ok(may, "May spike should be flagged");
  assert.equal(may!.method, "pct_change");
  assert.equal(may!.severity, "high");
  assert.equal(may!.baseline, 119);
  assert.equal(may!.observed, 305);
});

test("leaves a stable series unflagged", () => {
  const series = [90, 92, 91, 93, 94, 92].map((a, i) => charge(`2026-0${i + 1}`, a, i));
  assert.equal(detectAnomalies(series).length, 0);
});

test("keeps series independent by property/unit/utility", () => {
  const a = [100, 100].map((v, i) => charge(`2026-0${i + 1}`, v, i));
  const b: UtilityCharge[] = [
    { propertyId: "P2", unitId: "U9", utilityType: "water", period: "2026-01", amount: 10, sourceChargeId: "W1" },
    { propertyId: "P2", unitId: "U9", utilityType: "water", period: "2026-02", amount: 100, sourceChargeId: "W2" },
  ];
  const out = detectAnomalies([...a, ...b]);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.utilityType, "water");
});

console.log(`\n${passed} passed`);
