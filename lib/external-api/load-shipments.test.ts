import assert from "node:assert/strict";
import test from "node:test";
import { summarizeShipmentQuantities } from "./load-shipments";

test("summarizeShipmentQuantities groups by product and category", () => {
  const summary = summarizeShipmentQuantities([
    {
      productId: 19,
      productName: "Кора Відсів 1",
      category: "Кора",
      quantity: 100,
    },
    {
      productId: 19,
      productName: "Кора Відсів 1",
      category: "Кора",
      quantity: 50,
    },
    {
      productId: 24,
      productName: "Торф Кислий",
      category: "Ґрунти",
      quantity: 20,
    },
  ]);

  assert.equal(summary.totalQuantity, 170);
  assert.deepEqual(summary.categories, [
    { category: "Ґрунти", quantity: 20 },
    { category: "Кора", quantity: 150 },
  ]);
  assert.deepEqual(
    summary.products.map((item) => ({
      productName: item.productName,
      quantity: item.quantity,
    })),
    [
      { productName: "Кора Відсів 1", quantity: 150 },
      { productName: "Торф Кислий", quantity: 20 },
    ]
  );
});
