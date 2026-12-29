import assert from "node:assert/strict";
import test from "node:test";
import { isRawMaterialMoneyComment } from "./raw-material-fund-transfer";

test("isRawMaterialMoneyComment: тег грошей на сировину", () => {
  assert.equal(isRawMaterialMoneyComment("Гроші на сировину\n53 000 ₴"), true);
});

test("isRawMaterialMoneyComment: закупівля сировини", () => {
  assert.equal(isRawMaterialMoneyComment("Закупівля сировини"), true);
});

test("isRawMaterialMoneyComment: зарплата не є сировиною", () => {
  assert.equal(
    isRawMaterialMoneyComment("Гроші на заробітну плату\n8 600 ₴"),
    false
  );
});

test("isRawMaterialMoneyComment: порожній коментар", () => {
  assert.equal(isRawMaterialMoneyComment("   "), false);
  assert.equal(isRawMaterialMoneyComment(null), false);
});
