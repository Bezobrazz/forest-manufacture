import assert from "node:assert/strict";
import test from "node:test";
import { resolveCostMetricsPeriod } from "@/lib/statistics/cost-metrics-period";

test("keeps current period when material and production exist", () => {
  const period = resolveCostMetricsPeriod({
    startDay: "2026-12-01",
    endDay: "2026-12-31",
    prevStartDay: "2026-11-01",
    prevEndDay: "2026-11-30",
    hasMaterialCosts: () => true,
    hasProduction: () => true,
  });

  assert.deepEqual(period, {
    startDay: "2026-12-01",
    endDay: "2026-12-31",
    usedPreviousPeriodFallback: false,
  });
});

test("falls back when current has material but no production", () => {
  const period = resolveCostMetricsPeriod({
    startDay: "2026-12-01",
    endDay: "2026-12-31",
    prevStartDay: "2026-11-01",
    prevEndDay: "2026-11-30",
    hasMaterialCosts: (from) => from.startsWith("2026-1"),
    hasProduction: (from) => from.startsWith("2026-11"),
  });

  assert.deepEqual(period, {
    startDay: "2026-11-01",
    endDay: "2026-11-30",
    usedPreviousPeriodFallback: true,
  });
});

test("falls back when current has no material costs", () => {
  const period = resolveCostMetricsPeriod({
    startDay: "2026-12-01",
    endDay: "2026-12-31",
    prevStartDay: "2026-11-01",
    prevEndDay: "2026-11-30",
    hasMaterialCosts: (from) => from.startsWith("2026-11"),
    hasProduction: () => true,
  });

  assert.deepEqual(period, {
    startDay: "2026-11-01",
    endDay: "2026-11-30",
    usedPreviousPeriodFallback: true,
  });
});

test("stays on current when previous also lacks production", () => {
  const period = resolveCostMetricsPeriod({
    startDay: "2026-12-01",
    endDay: "2026-12-31",
    prevStartDay: "2026-11-01",
    prevEndDay: "2026-11-30",
    hasMaterialCosts: () => true,
    hasProduction: () => false,
  });

  assert.deepEqual(period, {
    startDay: "2026-12-01",
    endDay: "2026-12-31",
    usedPreviousPeriodFallback: false,
  });
});
