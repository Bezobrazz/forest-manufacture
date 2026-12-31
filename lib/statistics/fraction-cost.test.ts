import assert from "node:assert/strict";
import test from "node:test";
import type { StatisticsPageData } from "@/app/statistics/actions";
import {
  buildStatisticsFractionExport,
  screeningDomesticSalePriceUah,
  screeningExportSalePriceUah,
} from "./fraction-cost";

const data: StatisticsPageData = {
  shifts: [
    {
      id: 1,
      shift_date: "2026-12-22",
      status: "completed",
      production: [
        { quantity: 80, product_id: 1, product: { reward: 7 } },
        { quantity: 20, product_id: 2, product: { reward: 5 } },
      ],
    } as StatisticsPageData["shifts"][number],
  ],
  products: [
    {
      id: 1,
      name: "Кора Крупна",
      reward: 7,
    } as StatisticsPageData["products"][number],
    {
      id: 2,
      name: "Кора Відсів 1",
      reward: 5,
    } as StatisticsPageData["products"][number],
    {
      id: 3,
      name: "Кора Відсів 2",
      reward: 7,
    } as StatisticsPageData["products"][number],
    {
      id: 4,
      name: "Кора Дрібна",
      reward: 7,
    } as StatisticsPageData["products"][number],
    {
      id: 5,
      name: "Кора Середня",
      reward: 7,
    } as StatisticsPageData["products"][number],
    {
      id: 6,
      name: "Торф Кислий",
      reward: 3,
    } as StatisticsPageData["products"][number],
  ],
  categories: [],
  expenses: [
    {
      amount: 2000,
      date: "2026-12-22",
      category: { name: "З.П. Погодинна" },
    },
  ],
  supplierDeliveries: [
    {
      quantity: 100,
      price_per_unit: 10,
      created_at: "2026-12-21T10:00:00Z",
    },
  ],
  trips: [
    {
      trip_type: "raw",
      trip_date: "2026-12-20",
      trip_start_date: "2026-12-20",
      bags_count: 100,
      total_costs_uah: 1500,
    } as StatisticsPageData["trips"][number],
    {
      trip_type: "raw",
      trip_date: "2026-08-10",
      trip_start_date: "2026-08-10",
      bags_count: 50,
      total_costs_uah: 1000,
    } as StatisticsPageData["trips"][number],
    {
      trip_type: "raw",
      trip_date: "2026-11-10",
      trip_start_date: "2026-11-10",
      bags_count: 50,
      total_costs_uah: 500,
    } as StatisticsPageData["trips"][number],
  ],
  employees: [],
  latestPackingBagPriceUah: 2,
};

test("buildStatisticsFractionExport matches statistics export groups", () => {
  const result = buildStatisticsFractionExport(data, {
    periodStart: "2026-12-19",
    periodEnd: "2026-12-25",
    monthlyTaxesUah: 0,
    monthlyElectricityUah: 0,
    includeManagementSalaryInCost: true,
    eurUahRate: 50,
  });

  // purchase 10 + average reward 6.6 + wage 20 + packing 2
  // fraction base = that − 6.6 + rolling delivery 15
  assert.equal(result.averageRewardPerBagUah, 6.6);
  assert.equal(result.delivery.rollingStart, "2026-06-01");
  assert.equal(result.delivery.rollingEnd, "2026-11-30");
  assert.equal(result.delivery.rollingPerBagUah, 15);
  assert.equal(result.baseCostWithoutRewardUah, 47);
  assert.deepEqual(
    result.groups.map((group) => ({
      title: group.title,
      items: group.items.map((item) => ({
        name: item.name,
        costPerBagUah: item.costPerBagUah,
        domesticPriceUah: item.domesticPriceUah,
        exportPriceUah: item.exportPriceUah,
      })),
    })),
    [
      {
        title: "Відсів",
        items: [
          {
            name: "Кора Відсів 1",
            costPerBagUah: 52,
            domesticPriceUah: 44,
            exportPriceUah: 47,
          },
          {
            name: "Кора Відсів 2",
            costPerBagUah: 54,
            domesticPriceUah: 45,
            exportPriceUah: 48,
          },
        ],
      },
      {
        title: "Дрібна",
        items: [
          {
            name: "Кора Дрібна",
            costPerBagUah: 54,
            domesticPriceUah: 65,
            exportPriceUah: 68,
          },
        ],
      },
      {
        title: "Крупна та середня",
        items: [
          {
            name: "Кора Крупна",
            costPerBagUah: 54,
            domesticPriceUah: 73,
            exportPriceUah: 76,
          },
          {
            name: "Кора Середня",
            costPerBagUah: 54,
            domesticPriceUah: 73,
            exportPriceUah: 76,
          },
        ],
      },
    ]
  );
});

test("screening sale prices are 17% below cost and export adds 0.06 EUR", () => {
  assert.equal(screeningDomesticSalePriceUah(105.89), 88);
  assert.equal(screeningDomesticSalePriceUah(107.89), 90);
  assert.equal(screeningExportSalePriceUah(88, 0.06, 50), 91);
  assert.equal(screeningExportSalePriceUah(90, 0.06, 50), 93);
});
