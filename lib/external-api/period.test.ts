import assert from "node:assert/strict";
import test from "node:test";
import { ExternalApiRequestError } from "./errors";
import {
  currentKyivMonthRange,
  currentKyivWeekRange,
  formatPeriodLabel,
  parseDatePeriod,
} from "./period";

test("currentKyivWeekRange uses Saturday-Friday week", () => {
  // 26.12.26 is Saturday in Europe/Kyiv
  const saturday = currentKyivWeekRange(new Date("2026-12-26T10:00:00+02:00"));
  assert.equal(saturday.from, "2026-12-26");
  assert.equal(saturday.to, "2027-01-01");

  // 23.12.26 is Wednesday
  const wednesday = currentKyivWeekRange(new Date("2026-12-23T10:00:00+02:00"));
  assert.equal(wednesday.from, "2026-12-19");
  assert.equal(wednesday.to, "2026-12-25");
});

test("currentKyivMonthRange uses the Kyiv calendar month", () => {
  const period = currentKyivMonthRange(new Date("2026-12-27T10:00:00+02:00"));
  assert.equal(period.from, "2026-12-01");
  assert.equal(period.to, "2026-12-31");
  assert.equal(period.label, "01.12.26–31.12.26");
});

test("parseDatePeriod defaults to current Kyiv week", () => {
  const period = parseDatePeriod(
    new URLSearchParams(),
    new Date("2026-12-23T10:00:00+02:00")
  );
  assert.equal(period.from, "2026-12-19");
  assert.equal(period.to, "2026-12-25");
  assert.equal(period.label, "19.12.26–25.12.26");
});

test("parseDatePeriod accepts explicit range", () => {
  const period = parseDatePeriod(
    new URLSearchParams({ from: "2026-12-01", to: "2026-12-10" })
  );
  assert.equal(period.from, "2026-12-01");
  assert.equal(period.to, "2026-12-10");
  assert.equal(formatPeriodLabel(period.from, period.to), "01.12.26–10.12.26");
});

test("parseDatePeriod rejects inverted and invalid dates", () => {
  assert.throws(
    () =>
      parseDatePeriod(
        new URLSearchParams({ from: "2026-12-10", to: "2026-12-01" })
      ),
    ExternalApiRequestError
  );
  assert.throws(
    () => parseDatePeriod(new URLSearchParams({ from: "23.12.26" })),
    ExternalApiRequestError
  );
});
