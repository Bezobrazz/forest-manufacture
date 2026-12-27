import type { StatisticsPageData } from "@/app/statistics/actions";
import type { TripListItem } from "@/app/trips/actions";
import {
  buildAnalyticsSnapshot,
  enforceSnapshotSize,
  type AnalyticsSnapshot,
} from "@/lib/ai/analytics-snapshot";
import type { DatePeriod } from "@/lib/external-api/period";
import { fetchNbuEurRate } from "@/lib/exchange/nbu-rates";
import {
  buildStatisticsFractionExport,
  STATISTICS_FRACTION_COST_DEFAULTS,
  toStatisticsFractionRecommendedPrices,
  type StatisticsFractionRecommendedPrices,
} from "@/lib/statistics/fraction-cost";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type {
  Employee,
  Product,
  ProductCategory,
  ShiftWithDetails,
} from "@/lib/types";

function throwIfError(error: { message?: string } | null, context: string): void {
  if (!error) return;
  throw new Error(`${context}: ${error.message ?? "query failed"}`);
}

async function loadLatestPackingBagPriceUah(): Promise<number> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from("packing_bag_purchases")
    .select("price_uah")
    .order("purchase_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  throwIfError(error, "packing_bag_purchases");
  const price = Number(data?.price_uah ?? 0);
  return Number.isFinite(price) ? price : 0;
}

async function loadAllTrips(): Promise<TripListItem[]> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from("trips")
    .select(
      "id, name, trip_date, trip_start_date, trip_end_date, trip_type, vehicle_id, distance_km, freight_uah, fuel_cost_uah, driver_cost_uah, total_costs_uah, profit_uah, profit_per_km_uah, roi_percent, bags_count, created_by_access_id, vehicle:vehicles(name), created_by_access:mini_app_accesses(display_name)"
    )
    .order("trip_start_date", { ascending: false });

  throwIfError(error, "trips");
  return (data ?? []) as unknown as TripListItem[];
}

export async function loadExternalStatisticsPageData(): Promise<StatisticsPageData> {
  const supabase = createServiceRoleClient();

  const [
    shiftsResult,
    productsResult,
    categoriesResult,
    expensesResult,
    deliveriesResult,
    employeesResult,
    latestPackingBagPriceUah,
    trips,
  ] = await Promise.all([
    supabase
      .from("shifts")
      .select(
        `
          id,
          shift_date,
          status,
          production:production(
            quantity,
            product_id,
            reward_override,
            product:products(reward)
          )
        `
      )
      .eq("status", "completed")
      .order("shift_date", { ascending: false }),
    supabase
      .from("products")
      .select("id, name, reward, category:product_categories(id, name)")
      .or("product_type.eq.finished,product_type.is.null")
      .order("name"),
    supabase.from("product_categories").select("id, name").order("name"),
    supabase
      .from("expenses")
      .select("amount, date, category:expense_categories(name)")
      .order("date", { ascending: false }),
    supabase
      .from("supplier_deliveries")
      .select("quantity, price_per_unit, created_at")
      .order("created_at", { ascending: false }),
    supabase.from("employees").select("is_manager, salary"),
    loadLatestPackingBagPriceUah(),
    loadAllTrips(),
  ]);

  throwIfError(shiftsResult.error, "shifts");
  throwIfError(productsResult.error, "products");
  throwIfError(categoriesResult.error, "product_categories");
  throwIfError(expensesResult.error, "expenses");
  throwIfError(deliveriesResult.error, "supplier_deliveries");
  throwIfError(employeesResult.error, "employees");

  return {
    shifts: (shiftsResult.data ?? []) as unknown as ShiftWithDetails[],
    products: (productsResult.data ?? []) as unknown as Product[],
    categories: (categoriesResult.data ?? []) as unknown as ProductCategory[],
    expenses: (expensesResult.data ??
      []) as unknown as StatisticsPageData["expenses"],
    supplierDeliveries: (deliveriesResult.data ??
      []) as unknown as StatisticsPageData["supplierDeliveries"],
    trips,
    employees: (employeesResult.data ?? []) as unknown as Employee[],
    latestPackingBagPriceUah,
  };
}

export type ExternalSnapshotPayload = AnalyticsSnapshot & {
  fractionRecommendedPrices: StatisticsFractionRecommendedPrices;
};

const FALLBACK_EUR_UAH_RATE = 48.43;

async function loadEurUahRate(): Promise<number> {
  try {
    const snapshot = await fetchNbuEurRate();
    return snapshot.rate;
  } catch {
    return FALLBACK_EUR_UAH_RATE;
  }
}

export async function loadExternalSnapshot(input: {
  period: DatePeriod;
  monthlyTaxesUah?: number;
  monthlyElectricityUah?: number;
  includeManagementSalaryInCost?: boolean;
  markupPercent?: number;
  eurAddPerBag?: number;
}): Promise<ExternalSnapshotPayload> {
  const [data, eurUahRate] = await Promise.all([
    loadExternalStatisticsPageData(),
    loadEurUahRate(),
  ]);
  const snapshotInput = {
    periodStart: input.period.from,
    periodEnd: input.period.to,
    periodLabel: input.period.label,
    monthlyTaxesUah:
      input.monthlyTaxesUah ?? STATISTICS_FRACTION_COST_DEFAULTS.monthlyTaxesUah,
    monthlyElectricityUah:
      input.monthlyElectricityUah ??
      STATISTICS_FRACTION_COST_DEFAULTS.monthlyElectricityUah,
    includeManagementSalaryInCost:
      input.includeManagementSalaryInCost ??
      STATISTICS_FRACTION_COST_DEFAULTS.includeManagementSalaryInCost,
  };
  const snapshot = enforceSnapshotSize(
    buildAnalyticsSnapshot(data, snapshotInput)
  );
  const fractionExport = buildStatisticsFractionExport(data, {
    ...snapshotInput,
    markupPercent: input.markupPercent,
    eurAddPerBag: input.eurAddPerBag,
    eurUahRate,
  });

  return {
    ...snapshot,
    fractionRecommendedPrices:
      toStatisticsFractionRecommendedPrices(fractionExport),
  };
}
