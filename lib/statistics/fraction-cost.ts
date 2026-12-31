import type { StatisticsPageData } from "@/app/statistics/actions";
import { COST_SHIFT_WAGE_CATEGORY_NAMES } from "@/lib/expenses/constants";
import { PACKING_BAG_PRODUCT_NAME } from "@/lib/packing-bags/packing-bag-purchase";
import { resolveCostMetricsPeriod } from "@/lib/statistics/cost-metrics-period";
import {
  averageMonthlyProductionBags,
  monthlyOverheadPerBag,
} from "@/lib/statistics/fixed-overhead";
import {
  prorateMonthlyAmountForDateRange,
  sumManagerMonthlySalaries,
} from "@/lib/statistics/management-salary";
import {
  SUGGESTED_EUR_PER_BAG,
  SUGGESTED_PRICE_MARKUP_PERCENT,
  convertEurToUah,
  convertUahToEur,
  suggestedSellingPriceFromEurPerBag,
  suggestedSellingPriceUah,
} from "@/lib/exchange/nbu-rates";
import {
  DEFAULT_MONTHLY_ELECTRICITY_UAH,
  DEFAULT_MONTHLY_TAXES_UAH,
} from "@/lib/statistics/fixed-overhead-settings";
import { sumProductionRewardMetrics } from "@/lib/statistics/production-reward";

/** Місяців у ковзному середньому доставки сировини, без поточного місяця. */
export const RAW_TRIP_ROLLING_MONTHS = 6;

export const FINE_BARK_PRODUCT_NAME = "Кора Дрібна";
export const SCREENING_BARK_FRACTION_NAMES = [
  "Кора Відсів 1",
  "Кора Відсів 2",
] as const;
export const MAIN_BARK_FRACTION_NAMES = ["Кора Крупна", "Кора Середня"] as const;
/** Знижка відпускної ціни відсіву відносно собівартості. */
export const SCREENING_SALE_DISCOUNT_PERCENT = 17;
/** Множник відпускної ціни відсіву: собівартість × 0.83. */
export const SCREENING_SALE_PRICE_FACTOR =
  (100 - SCREENING_SALE_DISCOUNT_PERCENT) / 100;
/** Знижка експортної ціни дрібної кори від крупної і середньої. */
export const FINE_BARK_DISCOUNT_PERCENT = 15;

/** Дефолти вкладки «Собівартість» на сторінці статистики. */
export const STATISTICS_FRACTION_COST_DEFAULTS = {
  monthlyTaxesUah: DEFAULT_MONTHLY_TAXES_UAH,
  monthlyElectricityUah: DEFAULT_MONTHLY_ELECTRICITY_UAH,
  includeManagementSalaryInCost: false,
} as const;

export type StatisticsFractionCostData = {
  shifts: StatisticsPageData["shifts"];
  products: StatisticsPageData["products"];
  expenses: StatisticsPageData["expenses"];
  supplierDeliveries: StatisticsPageData["supplierDeliveries"];
  trips: Array<{
    trip_type?: string | null;
    trip_start_date?: string | null;
    trip_date?: string | null;
    bags_count?: number | null;
    total_costs_uah?: number | null;
  }>;
  employees: StatisticsPageData["employees"];
  latestPackingBagPriceUah: number;
};

export type StatisticsFractionCostInput = {
  periodStart: string;
  periodEnd: string;
  monthlyTaxesUah?: number;
  monthlyElectricityUah?: number;
  includeManagementSalaryInCost?: boolean;
  latestPackingBagPriceUah?: number;
  markupPercent?: number;
  eurAddPerBag?: number;
  eurUahRate?: number | null;
};

export type StatisticsFractionExportItem = {
  productId: number | string;
  name: string;
  rewardUah: number | null;
  costPerBagUah: number | null;
  markupPercent: number;
  domesticPriceUah: number | null;
  domesticPriceEur: number | null;
  exportPriceUah: number | null;
  exportPriceEur: number | null;
};

export type StatisticsFractionExportGroup = {
  id: "screening" | "fine" | "main";
  title: string;
  items: StatisticsFractionExportItem[];
};

export type StatisticsFractionExport = {
  title: "Експорт по фракціях";
  costPeriod: {
    start: string;
    end: string;
    usedPreviousPeriodFallback: boolean;
  };
  delivery: {
    rollingMonths: number;
    rollingStart: string;
    rollingEnd: string;
    rollingPerBagUah: number | null;
  };
  averageRewardPerBagUah: number;
  baseCostWithoutRewardUah: number | null;
  markupPercent: number;
  fineBarkMarkupPercent: number;
  eurAddPerBag: number;
  eurUahRate: number | null;
  groups: StatisticsFractionExportGroup[];
};

export type StatisticsFractionRecommendedPriceItem = {
  productId: number | string;
  name: string;
  domesticPriceUah: number | null;
  domesticPriceEur: number | null;
  exportPriceUah: number | null;
  exportPriceEur: number | null;
};

export type StatisticsFractionRecommendedPrices = {
  title: "Рекомендована ціна продажу";
  source: "statistics.cost.fractionExport";
  costPeriod: StatisticsFractionExport["costPeriod"];
  markupPercent: number;
  fineBarkMarkupPercent: number;
  eurAddPerBag: number;
  eurUahRate: number | null;
  groups: Array<{
    id: StatisticsFractionExportGroup["id"];
    title: string;
    items: StatisticsFractionRecommendedPriceItem[];
  }>;
};

const roundMoney = (value: number) => Math.round(value * 100) / 100;
const roundEur = (value: number) => Math.round(value * 100) / 100;

export function isScreeningBarkFraction(name: string): boolean {
  return (SCREENING_BARK_FRACTION_NAMES as readonly string[]).includes(name);
}

/** Відпускна ціна відсіву: собівартість × 0.83, округлення вгору до цілої гривні. */
export function screeningDomesticSalePriceUah(costPerBagUah: number): number {
  return Math.ceil(costPerBagUah * SCREENING_SALE_PRICE_FACTOR);
}

/** Експортна ціна відсіву: відпускна + 0.06 €, округлення вгору до цілої гривні. */
export function screeningExportSalePriceUah(
  domesticSalePriceUah: number,
  eurAddPerBag: number,
  eurUahRate: number
): number {
  return Math.ceil(
    domesticSalePriceUah + convertEurToUah(eurAddPerBag, eurUahRate)
  );
}

function toEurPrice(
  uah: number | null,
  eurUahRate: number | null
): number | null {
  if (uah == null || eurUahRate == null || eurUahRate <= 0) return null;
  return roundEur(convertUahToEur(uah, eurUahRate));
}

function recommendedPricesForCost(
  costPerBagUah: number | null,
  markupPercent: number,
  eurAddPerBag: number,
  eurUahRate: number | null,
  productName?: string
): Pick<
  StatisticsFractionExportItem,
  | "markupPercent"
  | "domesticPriceUah"
  | "domesticPriceEur"
  | "exportPriceUah"
  | "exportPriceEur"
> {
  const useScreeningSalePrice =
    productName != null && isScreeningBarkFraction(productName);
  const domesticPriceUah =
    costPerBagUah == null
      ? null
      : useScreeningSalePrice
        ? screeningDomesticSalePriceUah(costPerBagUah)
        : suggestedSellingPriceUah(costPerBagUah, markupPercent);
  const exportPriceUah =
    costPerBagUah == null || eurUahRate == null || domesticPriceUah == null
      ? null
      : useScreeningSalePrice
        ? screeningExportSalePriceUah(
            domesticPriceUah,
            eurAddPerBag,
            eurUahRate
          )
        : suggestedSellingPriceFromEurPerBag(
            costPerBagUah,
            eurAddPerBag,
            eurUahRate,
            markupPercent
          );

  return {
    markupPercent,
    domesticPriceUah,
    domesticPriceEur: toEurPrice(domesticPriceUah, eurUahRate),
    exportPriceUah,
    exportPriceEur: toEurPrice(exportPriceUah, eurUahRate),
  };
}

const toDayKey = (value?: string | null): string => {
  if (!value) return "";
  return String(value).slice(0, 10);
};

const isDayInRange = (day: string, startDay: string, endDay: string) =>
  Boolean(day) && day >= startDay && day <= endDay;

const pad = (value: number) => String(value).padStart(2, "0");

function previousPeriodRange(
  startYmd: string,
  endYmd: string
): { prevStart: string; prevEnd: string } {
  const [ys, ms, ds] = startYmd.split("-").map((x) => Number.parseInt(x, 10));
  const [ye, me, de] = endYmd.split("-").map((x) => Number.parseInt(x, 10));
  const start = Date.UTC(ys, ms - 1, ds, 12);
  const end = Date.UTC(ye, me - 1, de, 12);
  const rangeDays = Math.floor((end - start) / 86_400_000) + 1;
  const prevEnd = new Date(start);
  prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);
  const prevStart = new Date(prevEnd);
  prevStart.setUTCDate(prevEnd.getUTCDate() - rangeDays + 1);

  const ymd = (date: Date) =>
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

  return { prevStart: ymd(prevStart), prevEnd: ymd(prevEnd) };
}

function monthBounds(year: number, month: number): { start: string; end: string } {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: `${year}-${pad(month)}-01`,
    end: `${year}-${pad(month)}-${pad(lastDay)}`,
  };
}

function addMonths(
  year: number,
  month: number,
  delta: number
): {
  year: number;
  month: number;
} {
  const index = year * 12 + (month - 1) + delta;
  return {
    year: Math.floor(index / 12),
    month: (index % 12) + 1,
  };
}

function expenseCategoryName(
  category: StatisticsFractionCostData["expenses"][number]["category"]
): string {
  return String(category?.name ?? "").trim();
}

function averagePurchaseCostPerBag(
  data: StatisticsFractionCostData,
  from: string,
  to: string
): number | null {
  let totalCost = 0;
  let totalBags = 0;

  for (const delivery of data.supplierDeliveries) {
    const day = toDayKey(delivery.created_at);
    if (!isDayInRange(day, from, to)) continue;
    const quantity = Number(delivery.quantity ?? 0);
    const price = Number(delivery.price_per_unit ?? 0);
    if (quantity <= 0 || !Number.isFinite(price) || price <= 0) continue;
    totalCost += quantity * price;
    totalBags += quantity;
  }

  if (totalBags <= 0) return null;
  return totalCost / totalBags;
}

function averageRawTripCostPerBag(
  data: StatisticsFractionCostData,
  from: string,
  to: string
): number | null {
  let totalCost = 0;
  let totalBags = 0;

  for (const trip of data.trips) {
    if (trip.trip_type !== "raw") continue;
    const day = toDayKey(trip.trip_start_date || trip.trip_date);
    if (!isDayInRange(day, from, to)) continue;
    const bags = Number(trip.bags_count ?? 0);
    const costs = Number(trip.total_costs_uah ?? 0);
    if (bags < 1 || !Number.isFinite(costs) || costs <= 0) continue;
    totalCost += costs;
    totalBags += bags;
  }

  if (totalBags <= 0) return null;
  return totalCost / totalBags;
}

function producedQuantity(
  data: StatisticsFractionCostData,
  from: string,
  to: string
): number {
  return data.shifts.reduce((sum, shift) => {
    if (shift.status !== "completed") return sum;
    const day = toDayKey(shift.shift_date);
    if (!isDayInRange(day, from, to)) return sum;
    const producedInShift =
      shift.production?.reduce(
        (acc, item) => acc + Number(item.quantity ?? 0),
        0
      ) ?? 0;
    return sum + producedInShift;
  }, 0);
}

function hourlyWageCosts(
  data: StatisticsFractionCostData,
  from: string,
  to: string
): number {
  return data.expenses.reduce((sum, expense) => {
    const day = toDayKey(expense.date);
    if (!isDayInRange(day, from, to)) return sum;
    const name = expenseCategoryName(expense.category);
    if (!(COST_SHIFT_WAGE_CATEGORY_NAMES as readonly string[]).includes(name)) {
      return sum;
    }
    return sum + Number(expense.amount ?? 0);
  }, 0);
}

function pickNamedItems(
  items: StatisticsFractionExportItem[],
  names: readonly string[]
): StatisticsFractionExportItem[] {
  return names.flatMap((name) => {
    const row = items.find((item) => item.name === name);
    return row ? [row] : [];
  });
}

/**
 * Собівартість фракцій як у блоці «Експорт по фракціях»
 * на вкладці статистики: база без середньої винагороди
 * + ковзне середнє доставки сировини за 6 попередніх місяців
 * + винагорода конкретної фракції.
 */
export function buildStatisticsFractionExport(
  data: StatisticsFractionCostData,
  input: StatisticsFractionCostInput
): StatisticsFractionExport {
  const { prevStart, prevEnd } = previousPeriodRange(
    input.periodStart,
    input.periodEnd
  );
  const monthlyTaxesUah =
    input.monthlyTaxesUah ?? STATISTICS_FRACTION_COST_DEFAULTS.monthlyTaxesUah;
  const monthlyElectricityUah =
    input.monthlyElectricityUah ??
    STATISTICS_FRACTION_COST_DEFAULTS.monthlyElectricityUah;
  const includeManagementSalary =
    input.includeManagementSalaryInCost ??
    STATISTICS_FRACTION_COST_DEFAULTS.includeManagementSalaryInCost;
  const packingBagUah =
    input.latestPackingBagPriceUah ?? data.latestPackingBagPriceUah ?? 0;
  const markupPercent =
    input.markupPercent ?? SUGGESTED_PRICE_MARKUP_PERCENT;
  const fineBarkMarkupPercent = Math.max(
    0,
    markupPercent - FINE_BARK_DISCOUNT_PERCENT
  );
  const eurAddPerBag = input.eurAddPerBag ?? SUGGESTED_EUR_PER_BAG;
  const eurUahRate =
    input.eurUahRate != null && input.eurUahRate > 0 ? input.eurUahRate : null;

  const productRewardById = new Map(
    data.products.map((product) => [product.id, Number(product.reward ?? 0)])
  );

  const costMetricsPeriod = resolveCostMetricsPeriod({
    startDay: input.periodStart,
    endDay: input.periodEnd,
    prevStartDay: prevStart,
    prevEndDay: prevEnd,
    hasMaterialCosts: (from, to) =>
      averagePurchaseCostPerBag(data, from, to) != null &&
      averageRawTripCostPerBag(data, from, to) != null,
    hasProduction: (from, to) => producedQuantity(data, from, to) > 0,
  });

  const costStart = costMetricsPeriod.startDay;
  const costEnd = costMetricsPeriod.endDay;
  const purchaseCostPerBag = averagePurchaseCostPerBag(data, costStart, costEnd);
  const produced = producedQuantity(data, costStart, costEnd);
  const hourlyWagePerBag =
    produced > 0 ? hourlyWageCosts(data, costStart, costEnd) / produced : 0;
  const managementSalaryCosts = prorateMonthlyAmountForDateRange(
    sumManagerMonthlySalaries(data.employees),
    costStart,
    costEnd
  );
  const managementSalaryPerBag =
    produced > 0 ? managementSalaryCosts / produced : 0;
  const averageRewardPerBag = sumProductionRewardMetrics(
    data.shifts,
    costStart,
    costEnd,
    {
      toDayKey,
      isDayInRange,
      productRewardById,
    }
  ).averagePerBag;
  const avgProduction = averageMonthlyProductionBags(data.shifts, costEnd);
  const taxesPerBag = monthlyOverheadPerBag(monthlyTaxesUah, avgProduction);
  const electricityPerBag = monthlyOverheadPerBag(
    monthlyElectricityUah,
    avgProduction
  );

  const year = Number.parseInt(costEnd.slice(0, 4), 10);
  const month = Number.parseInt(costEnd.slice(5, 7), 10);
  const rollingStartMonth = addMonths(year, month, -RAW_TRIP_ROLLING_MONTHS);
  const rollingEndMonth = addMonths(year, month, -1);
  const rollingStart = monthBounds(
    rollingStartMonth.year,
    rollingStartMonth.month
  ).start;
  const rollingEnd = monthBounds(rollingEndMonth.year, rollingEndMonth.month).end;
  const rollingPerBag = averageRawTripCostPerBag(data, rollingStart, rollingEnd);

  const costPerBagWithoutTripDelivery =
    purchaseCostPerBag == null
      ? null
      : purchaseCostPerBag +
        averageRewardPerBag +
        hourlyWagePerBag +
        taxesPerBag +
        electricityPerBag +
        (includeManagementSalary ? managementSalaryPerBag : 0) +
        packingBagUah;

  const baseCostWithoutRewardUah =
    costPerBagWithoutTripDelivery != null && rollingPerBag != null
      ? costPerBagWithoutTripDelivery - averageRewardPerBag + rollingPerBag
      : null;

  const barkItems = data.products
    .filter((product) => {
      if (product.name === PACKING_BAG_PRODUCT_NAME) return false;
      if (!product.name.toLocaleLowerCase("uk-UA").includes("кора")) return false;
      return Number.isFinite(Number(product.reward));
    })
    .sort((a, b) => a.name.localeCompare(b.name, "uk"))
    .map((product) => {
      const reward = Number(product.reward);
      const costPerBagUah =
        baseCostWithoutRewardUah == null
          ? null
          : roundMoney(baseCostWithoutRewardUah + reward);
      const itemMarkupPercent =
        product.name === FINE_BARK_PRODUCT_NAME
          ? fineBarkMarkupPercent
          : markupPercent;
      return {
        productId: product.id,
        name: product.name,
        rewardUah: roundMoney(reward),
        costPerBagUah,
        ...recommendedPricesForCost(
          costPerBagUah,
          itemMarkupPercent,
          eurAddPerBag,
          eurUahRate,
          product.name
        ),
      };
    });

  const fineBarkProduct = data.products.find(
    (product) => product.name === FINE_BARK_PRODUCT_NAME
  );
  const fineBarkReward = Number(fineBarkProduct?.reward);
  const fineBarkRewardValue = Number.isFinite(fineBarkReward)
    ? fineBarkReward
    : null;
  const fineBarkCostPerBagUah =
    baseCostWithoutRewardUah == null || fineBarkRewardValue == null
      ? null
      : roundMoney(baseCostWithoutRewardUah + fineBarkRewardValue);
  const fineBarkItem: StatisticsFractionExportItem = {
    productId: fineBarkProduct?.id ?? "fine-bark",
    name: FINE_BARK_PRODUCT_NAME,
    rewardUah:
      fineBarkRewardValue == null ? null : roundMoney(fineBarkRewardValue),
    costPerBagUah: fineBarkCostPerBagUah,
    ...recommendedPricesForCost(
      fineBarkCostPerBagUah,
      fineBarkMarkupPercent,
      eurAddPerBag,
      eurUahRate
    ),
  };

  return {
    title: "Експорт по фракціях",
    costPeriod: {
      start: costStart,
      end: costEnd,
      usedPreviousPeriodFallback: costMetricsPeriod.usedPreviousPeriodFallback,
    },
    delivery: {
      rollingMonths: RAW_TRIP_ROLLING_MONTHS,
      rollingStart,
      rollingEnd,
      rollingPerBagUah: rollingPerBag == null ? null : roundMoney(rollingPerBag),
    },
    averageRewardPerBagUah: roundMoney(averageRewardPerBag),
    baseCostWithoutRewardUah:
      baseCostWithoutRewardUah == null
        ? null
        : roundMoney(baseCostWithoutRewardUah),
    markupPercent,
    fineBarkMarkupPercent,
    eurAddPerBag,
    eurUahRate,
    groups: [
      {
        id: "screening",
        title: "Відсів",
        items: pickNamedItems(barkItems, SCREENING_BARK_FRACTION_NAMES),
      },
      {
        id: "fine",
        title: "Дрібна",
        items: [fineBarkItem],
      },
      {
        id: "main",
        title: "Крупна та середня",
        items: pickNamedItems(barkItems, MAIN_BARK_FRACTION_NAMES),
      },
    ],
  };
}

export function toStatisticsFractionRecommendedPrices(
  exportBlock: StatisticsFractionExport
): StatisticsFractionRecommendedPrices {
  return {
    title: "Рекомендована ціна продажу",
    source: "statistics.cost.fractionExport",
    costPeriod: exportBlock.costPeriod,
    markupPercent: exportBlock.markupPercent,
    fineBarkMarkupPercent: exportBlock.fineBarkMarkupPercent,
    eurAddPerBag: exportBlock.eurAddPerBag,
    eurUahRate: exportBlock.eurUahRate,
    groups: exportBlock.groups.map((group) => ({
      id: group.id,
      title: group.title,
      items: group.items.map((item) => ({
        productId: item.productId,
        name: item.name,
        domesticPriceUah: item.domesticPriceUah,
        domesticPriceEur: item.domesticPriceEur,
        exportPriceUah: item.exportPriceUah,
        exportPriceEur: item.exportPriceEur,
      })),
    })),
  };
}
