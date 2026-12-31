import { getKyivDateString, toKyivDateString } from "@/lib/datetime/kyiv";
import { ExternalApiRequestError } from "@/lib/external-api/errors";
import { loadExternalInventory } from "@/lib/external-api/load-inventory";
import type { DatePeriod } from "@/lib/external-api/period";
import { calculateForecast } from "@/lib/shipments/eta";
import {
  mapPlanningOrderRowToCrmShape,
  mergeShipmentQueueByGlobalRank,
  type ShipmentPlanningOrderDb,
} from "@/lib/shipments/local-shipment";
import { groupQueueShipmentTransactions } from "@/lib/shipments/shipped-cards";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { CrmOrderWithDetails, Product } from "@/lib/types";

const AVG_DAILY_PRODUCTION_DAYS = 30;
const UNMAPPED_CATEGORY = "Без категорії";
const UNMAPPED_PRODUCT = "Без мапінгу";

function firstRelation<T>(value: T | T[] | null | undefined): T | undefined {
  if (value == null) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function throwIfError(error: { message?: string } | null, context: string): void {
  if (!error) return;
  throw new Error(`${context}: ${error.message ?? "query failed"}`);
}

export type ExternalShipmentQuantityLine = {
  productId: number | null;
  productName: string;
  category: string;
  quantity: number;
};

export type ExternalShipmentCategoryQuantity = {
  category: string;
  quantity: number;
};

export type ExternalShipmentQuantitySummary = {
  totalQuantity: number;
  products: ExternalShipmentQuantityLine[];
  categories: ExternalShipmentCategoryQuantity[];
};

export type ExternalShipmentQueuePayload = ExternalShipmentQuantitySummary & {
  generatedAt: string;
};

export type ExternalShipmentHistoryDay = ExternalShipmentQuantitySummary & {
  date: string;
};

export type ExternalShipmentHistoryPayload = ExternalShipmentQuantitySummary & {
  period: DatePeriod;
  days: ExternalShipmentHistoryDay[];
};

export type ExternalShipmentCalendarDay = ExternalShipmentQuantitySummary & {
  date: string;
};

export type ExternalShipmentCalendarPayload = {
  generatedAt: string;
  nextShipmentDate: string | null;
  days: ExternalShipmentCalendarDay[];
  undated: ExternalShipmentQuantitySummary;
  estimate: {
    productId: number;
    productName: string;
    quantity: number;
    etaDate: string | null;
    isReady: boolean;
  } | null;
};

type QuantityInput = {
  productId: number | null;
  productName: string;
  category: string;
  quantity: number;
};

export function summarizeShipmentQuantities(
  lines: QuantityInput[]
): ExternalShipmentQuantitySummary {
  const products = new Map<string, ExternalShipmentQuantityLine>();
  const categories = new Map<string, number>();
  let totalQuantity = 0;

  for (const line of lines) {
    const quantity = Number(line.quantity);
    if (!Number.isFinite(quantity) || quantity === 0) continue;
    totalQuantity += quantity;

    const productKey = `${line.productId ?? "none"}:${line.productName}`;
    const existing = products.get(productKey);
    if (existing) {
      existing.quantity += quantity;
    } else {
      products.set(productKey, {
        productId: line.productId,
        productName: line.productName,
        category: line.category,
        quantity,
      });
    }

    categories.set(line.category, (categories.get(line.category) ?? 0) + quantity);
  }

  return {
    totalQuantity,
    products: [...products.values()].sort((a, b) =>
      a.productName.localeCompare(b.productName, "uk")
    ),
    categories: [...categories.entries()]
      .map(([category, quantity]) => ({ category, quantity }))
      .sort((a, b) => a.category.localeCompare(b.category, "uk")),
  };
}

function productCategoryName(product: Product | null | undefined): string {
  return product?.category?.name?.trim() || UNMAPPED_CATEGORY;
}

function productDisplayName(
  product: Product | null | undefined,
  fallback?: string | null
): string {
  return product?.name?.trim() || fallback?.trim() || UNMAPPED_PRODUCT;
}

function normalizePlanningRow(row: Record<string, unknown>): ShipmentPlanningOrderDb {
  const items = Array.isArray(row.items) ? row.items : [];
  return {
    id: Number(row.id),
    title: String(row.title ?? ""),
    queue_rank: Number(row.queue_rank ?? 0),
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
    items: items.map((item) => {
      const record = item as Record<string, unknown>;
      const product = firstRelation(
        record.product as Product | Product[] | null | undefined
      );
      const category = firstRelation(
        product?.category as Product["category"] | Product["category"][] | undefined
      );
      return {
        ...(record as ShipmentPlanningOrderDb["items"][number]),
        product: product ? { ...product, category } : null,
      };
    }),
  };
}

function normalizeCrmOrder(row: Record<string, unknown>): CrmOrderWithDetails {
  const items = Array.isArray(row.items) ? row.items : [];

  return {
    ...(row as unknown as CrmOrderWithDetails),
    customer: {
      id: 0,
      crm_id: "",
      name: "",
      phone: null,
      email: null,
      synced_at: "",
      created_at: "",
    },
    items: items.map((item) => {
      const record = item as Record<string, unknown>;
      const product = firstRelation(
        record.product as Product | Product[] | null | undefined
      );
      const category = firstRelation(
        product?.category as Product["category"] | Product["category"][] | undefined
      );
      return {
        ...(record as CrmOrderWithDetails["items"][number]),
        product: product ? { ...product, category } : null,
      };
    }),
  };
}

function queueLines(queue: CrmOrderWithDetails[]): QuantityInput[] {
  return queue.flatMap((order) =>
    order.items.map((item) => ({
      productId: item.product_id,
      productName: productDisplayName(item.product, item.crm_product_ref),
      category: productCategoryName(item.product),
      quantity: Number(item.quantity ?? 0),
    }))
  );
}

async function loadAvgDailyProductionByProduct(
  daysBack: number
): Promise<Record<number, number>> {
  const supabase = createServiceRoleClient();
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - daysBack);

  const { data: shifts, error: shiftErr } = await supabase
    .from("shifts")
    .select("id")
    .eq("status", "completed")
    .gte("shift_date", getKyivDateString(start))
    .lte("shift_date", getKyivDateString(end));

  throwIfError(shiftErr, "shifts");
  const shiftIds = (shifts ?? []).map((shift) => shift.id);
  if (shiftIds.length === 0) return {};

  const { data: rows, error: prodErr } = await supabase
    .from("production")
    .select("product_id, quantity")
    .in("shift_id", shiftIds);

  throwIfError(prodErr, "production");

  const sumByProduct: Record<number, number> = {};
  for (const row of rows ?? []) {
    const productId = Number(row.product_id);
    const quantity = Number(row.quantity);
    if (!Number.isFinite(productId) || !Number.isFinite(quantity)) continue;
    sumByProduct[productId] = (sumByProduct[productId] ?? 0) + quantity;
  }

  const divisor = Math.max(daysBack, 1);
  const avg: Record<number, number> = {};
  for (const [productId, total] of Object.entries(sumByProduct)) {
    avg[Number(productId)] = total / divisor;
  }
  return avg;
}

async function loadShipmentQueueOrders(): Promise<CrmOrderWithDetails[]> {
  const supabase = createServiceRoleClient();

  const [planningResult, crmResult] = await Promise.all([
    supabase
      .from("shipment_planning_orders")
      .select(
        `
        id,
        title,
        queue_rank,
        created_at,
        updated_at,
        items:shipment_planning_order_items(
          id,
          product_id,
          quantity,
          created_at,
          product:products(
            id,
            name,
            category:product_categories(id, name)
          )
        )
      `
      )
      .order("queue_rank", { ascending: true })
      .order("id", { ascending: true }),
    supabase
      .from("crm_orders")
      .select(
        `
        id,
        crm_id,
        crm_created_at,
        queue_rank,
        items:crm_order_items(
          id,
          product_id,
          crm_product_ref,
          quantity,
          created_at,
          product:products(
            id,
            name,
            category:product_categories(id, name)
          )
        )
      `
      )
      .order("queue_rank", { ascending: true })
      .order("crm_created_at", { ascending: true }),
  ]);

  throwIfError(planningResult.error, "shipment_planning_orders");
  throwIfError(crmResult.error, "crm_orders");

  const localOrders = (planningResult.data ?? []).map((row) =>
    mapPlanningOrderRowToCrmShape(normalizePlanningRow(row as Record<string, unknown>))
  );
  const crmOrders = (crmResult.data ?? []).map((row) =>
    normalizeCrmOrder(row as Record<string, unknown>)
  );

  return mergeShipmentQueueByGlobalRank(localOrders, crmOrders);
}

async function loadForecastContext(): Promise<{
  queue: CrmOrderWithDetails[];
  inventoryMap: Record<number, number>;
  avgDaily: Record<number, number>;
}> {
  const [queue, inventory, avgDaily] = await Promise.all([
    loadShipmentQueueOrders(),
    loadExternalInventory(),
    loadAvgDailyProductionByProduct(AVG_DAILY_PRODUCTION_DAYS),
  ]);

  const inventoryMap: Record<number, number> = {};
  for (const item of inventory.finished) {
    inventoryMap[item.productId] = item.quantity;
  }

  return { queue, inventoryMap, avgDaily };
}

export async function loadExternalShipmentQueue(): Promise<ExternalShipmentQueuePayload> {
  const queue = await loadShipmentQueueOrders();
  return {
    generatedAt: new Date().toISOString(),
    ...summarizeShipmentQuantities(queueLines(queue)),
  };
}

export async function loadExternalShipmentHistory(
  period: DatePeriod
): Promise<ExternalShipmentHistoryPayload> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from("inventory_transactions")
    .select(
      "id, notes, created_at, quantity, product_id, product:products(id, name, category:product_categories(name))"
    )
    .eq("transaction_type", "shipment")
    .ilike("notes", "Відвантаження черги:%")
    .order("created_at", { ascending: false });

  throwIfError(error, "inventory_transactions");

  const grouped = groupQueueShipmentTransactions(
    (data ?? []).map((row) => {
      const product = firstRelation(
        row.product as
          | { name?: string | null; category?: { name?: string | null } | { name?: string | null }[] | null }
          | Array<{
              name?: string | null;
              category?: { name?: string | null } | { name?: string | null }[] | null;
            }>
          | null
      );
      return {
        ...row,
        product: product
          ? {
              name: product.name,
            }
          : null,
      };
    })
  );

  const categoryByProductId = new Map<number, string>();
  for (const row of data ?? []) {
    const productId = row.product_id != null ? Number(row.product_id) : null;
    if (productId == null) continue;
    const product = firstRelation(
      row.product as
        | { category?: { name?: string | null } | { name?: string | null }[] | null }
        | Array<{ category?: { name?: string | null } | { name?: string | null }[] | null }>
        | null
    );
    const category = firstRelation(product?.category)?.name?.trim();
    if (category) categoryByProductId.set(productId, category);
  }

  const linesByDate = new Map<string, QuantityInput[]>();
  const lines: QuantityInput[] = [];

  for (const card of grouped) {
    const shippedDate = toKyivDateString(card.created_at);
    if (shippedDate < period.from || shippedDate > period.to) continue;

    const cardLines = card.lines.map((line) => ({
      productId: line.productId,
      productName: line.productName,
      category: categoryByProductId.get(line.productId) ?? UNMAPPED_CATEGORY,
      quantity: line.quantity,
    }));
    lines.push(...cardLines);
    const existing = linesByDate.get(shippedDate) ?? [];
    existing.push(...cardLines);
    linesByDate.set(shippedDate, existing);
  }

  const days = [...linesByDate.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, dayLines]) => ({
      date,
      ...summarizeShipmentQuantities(dayLines),
    }));

  return {
    period,
    days,
    ...summarizeShipmentQuantities(lines),
  };
}

function syntheticOrder(
  productId: number,
  productName: string,
  quantity: number
): CrmOrderWithDetails {
  const now = new Date().toISOString();
  return {
    id: -1,
    crm_id: "estimate",
    customer_id: -1,
    crm_status: null,
    crm_created_at: now,
    queue_rank: Number.MAX_SAFE_INTEGER,
    notes: null,
    synced_at: now,
    created_at: now,
    customer: {
      id: -1,
      crm_id: "",
      name: "",
      phone: null,
      email: null,
      synced_at: now,
      created_at: now,
    },
    items: [
      {
        id: -1,
        order_id: -1,
        product_id: productId,
        crm_product_ref: productName,
        quantity,
        created_at: now,
      },
    ],
  };
}

export async function loadExternalShipmentCalendar(input?: {
  productId?: number;
  quantity?: number;
}): Promise<ExternalShipmentCalendarPayload> {
  const { queue, inventoryMap, avgDaily } = await loadForecastContext();
  const forecasts = calculateForecast({
    queue,
    inventory: inventoryMap,
    avgDailyProduction: avgDaily,
    today: new Date(),
  });

  const daysMap = new Map<string, QuantityInput[]>();
  const undatedLines: QuantityInput[] = [];

  for (const forecast of forecasts) {
    const lines = queueLines([forecast.order]);
    if (!forecast.etaDate) {
      undatedLines.push(...lines);
      continue;
    }
    const existing = daysMap.get(forecast.etaDate) ?? [];
    existing.push(...lines);
    daysMap.set(forecast.etaDate, existing);
  }

  const days = [...daysMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, lines]) => ({
      date,
      ...summarizeShipmentQuantities(lines),
    }));

  let estimate: ExternalShipmentCalendarPayload["estimate"] = null;
  if (input?.productId != null && input.quantity != null) {
    const supabase = createServiceRoleClient();
    const { data: product, error } = await supabase
      .from("products")
      .select("id, name")
      .eq("id", input.productId)
      .maybeSingle();
    throwIfError(error, "products");
    if (!product) {
      throw new ExternalApiRequestError("Товар не знайдено");
    }

    const extraForecasts = calculateForecast({
      queue: [
        ...queue,
        syntheticOrder(input.productId, String(product.name ?? ""), input.quantity),
      ],
      inventory: inventoryMap,
      avgDailyProduction: avgDaily,
      today: new Date(),
    });
    const extra = extraForecasts[extraForecasts.length - 1];
    estimate = {
      productId: input.productId,
      productName: String(product.name ?? ""),
      quantity: input.quantity,
      etaDate: extra?.etaDate ?? null,
      isReady: extra?.isReady ?? false,
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    nextShipmentDate: days[0]?.date ?? null,
    days,
    undated: summarizeShipmentQuantities(undatedLines),
    estimate,
  };
}
