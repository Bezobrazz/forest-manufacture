"use server";

import { createServerClient } from "@/lib/supabase/server";
import { getPackingBagPurchases as loadPackingBagPurchases } from "@/app/packing-bags/actions";
import type {
  Employee,
  Product,
  ProductCategory,
  Shift,
  ShiftWithDetails,
  Inventory,
  InventoryTransaction,
  Task,
  Supplier,
  SupplierDelivery,
  SupplierAdvanceTransaction,
  Warehouse,
} from "@/lib/types";
import {
  syncSupplierDeliveryExpenseDeleteToKeepin,
  syncSupplierDeliveryExpenseToKeepin,
} from "@/lib/crm/keepincrm/sync-supplier-delivery-expense";
import {
  syncVehicleRepaymentExpenseDeleteToKeepin,
  syncVehicleRepaymentExpenseToKeepin,
  type VehicleRepaymentExpenseKind,
} from "@/lib/crm/keepincrm/sync-vehicle-repayment-expense";
import type { VehicleType } from "@/lib/trips/calc";
import {
  parseOptionalAmount,
  resolveSupplierDeliveryPayableAmount,
} from "@/lib/suppliers/delivery-payable-amount";
import { mergeInventoryForDisplay } from "@/lib/inventory/inventoryView";
import { isBarkFinishedProductName } from "@/lib/production/barkFinishedProduct";
import { parseProductionFormData } from "@/lib/production/parseProductionForm";
import { getDateRangeForPeriod, dateToYYYYMMDD } from "@/lib/utils";
import {
  getKyivDateString,
  kyivWallTimeToIso,
  resolveShiftOpenedAt,
} from "@/lib/datetime/kyiv";
import { parseShiftEmployeeCount } from "@/lib/shifts/employee-count";
import {
  buildShiftHourlyWageDescription,
  isHourlyWageDescriptionForShift,
  parseShiftHourlyWageDescription,
  type HourlyWageKind,
} from "@/lib/shifts/hourly-wage-description";
import {
  DEFAULT_SHIFT_LOADING_RATES,
  parseShiftLoadingRates,
  type ShiftLoadingRates,
} from "@/lib/shifts/loading-rates";
import { revalidatePath, revalidateTag } from "next/cache";
import {
  findMatchingRawRepaymentDuplicate,
  RAW_REPAYMENT_CATEGORY_NAME,
} from "@/lib/debts/raw-delivery-debt";

// Отримання інформації про склад
export async function getInventory(): Promise<Inventory[]> {
  try {
    const supabase = await createServerClient();

    const { data: oldInventoryData, error: oldInventoryError } = await supabase
      .from("inventory")
      .select("*, product:products(*, category:product_categories(*))")
      .order("id");

    const { data: mainWarehouseData } = await supabase
      .from("warehouses")
      .select("id")
      .ilike("name", "%main%")
      .limit(1)
      .single();

    let warehouseInventoryData: any[] = [];
    if (mainWarehouseData) {
      const { data, error } = await supabase
        .from("warehouse_inventory")
        .select(
          "id, product_id, quantity, updated_at, product:products(*, category:product_categories(*))"
        )
        .eq("warehouse_id", mainWarehouseData.id)
        .order("id");

      if (!error && data) {
        warehouseInventoryData = data;
      }
    }

    const legacyRows = !oldInventoryError && oldInventoryData ? oldInventoryData : [];

    return mergeInventoryForDisplay(legacyRows, warehouseInventoryData);
  } catch (error) {
    console.error("Error in getInventory:", error);
    try {
      const supabase = await createServerClient();
      const { data, error } = await supabase
        .from("inventory")
        .select("*, product:products(*, category:product_categories(*))")
        .order("id");

      if (error) {
        console.error("Error fetching inventory:", error);
        return [];
      }

      return data as Inventory[];
    } catch (fallbackError) {
      console.error("Error in getInventory fallback:", fallbackError);
      return [];
    }
  }
}

// Отримання історії транзакцій складу
export async function getInventoryTransactions(): Promise<
  InventoryTransaction[]
> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("inventory_transactions")
      .select("*, product:products(*, category:product_categories(*))")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching inventory transactions:", error);
      return [];
    }

    console.log(
      `Loaded ${data?.length || 0} inventory transactions from database`
    );
    if (data && data.length > 0) {
      console.log("Sample transactions:", data.slice(0, 3));
      const productionTransactions = data.filter(
        (t: any) => t.transaction_type === "production"
      );
      console.log(
        `Found ${productionTransactions.length} production transactions:`,
        productionTransactions.slice(0, 5)
      );
    }

    return (data || []).filter((t) => t != null) as InventoryTransaction[];
  } catch (error) {
    console.error("Error in getInventoryTransactions:", error);
    return [];
  }
}

// Оновлення кількості продукту на складі
export async function updateInventoryQuantity(
  productId: number,
  quantity: number,
  notes = "",
  adjustmentDate?: string
) {
  console.log(
    `Початок оновлення інвентаря для продукту ${productId}, нова кількість: ${quantity}`
  );
  try {
    if (!Number.isFinite(quantity) || quantity < 0) {
      return {
        success: false,
        error: "Кількість повинна бути невід'ємним числом",
      };
    }

    const supabase = await createServerClient();

    const { data: currentInventory, error: getError } = await supabase
      .from("inventory")
      .select("quantity, id")
      .eq("product_id", productId)
      .maybeSingle();

    if (getError) {
      console.error(
        `Помилка отримання даних інвентаря для продукту ${productId}:`,
        getError
      );
      return { success: false, error: getError.message };
    }

    console.log(`Поточні дані інвентаря:`, currentInventory);

    const previousQuantity = currentInventory?.quantity ?? null;
    const adjustment =
      previousQuantity == null ? quantity : quantity - previousQuantity;

    console.log(
      previousQuantity == null
        ? `Новий продукт, початкова кількість: ${quantity}`
        : `Зміна кількості: ${adjustment} (${previousQuantity} -> ${quantity})`
    );

    if (previousQuantity != null && Math.abs(adjustment) < 1e-9) {
      console.log(`Кількість не змінилася, пропускаємо оновлення`);
      return { success: true };
    }

    console.log(`Використовуємо upsert для оновлення інвентаря`);
    const { error: updateError } = await supabase.from("inventory").upsert(
      {
        product_id: productId,
        quantity: quantity,
        updated_at: new Date().toISOString(),
      },
      {
        onConflict: "product_id",
        ignoreDuplicates: false,
      }
    );

    if (updateError) {
      console.error(`Помилка оновлення інвентаря:`, updateError);
      return { success: false, error: updateError.message };
    }

    console.log(`Інвентар успішно оновлено, додаємо запис про транзакцію`);

    const { data: mainWarehouse, error: warehouseError } = await supabase
      .from("warehouses")
      .select("id")
      .ilike("name", "%main%")
      .limit(1)
      .single();

    if (warehouseError) {
      console.error("Error fetching main warehouse:", warehouseError);
    }

    if (!mainWarehouse?.id) {
      if (previousQuantity != null) {
        await supabase
          .from("inventory")
          .update({
            quantity: previousQuantity,
            updated_at: new Date().toISOString(),
          })
          .eq("product_id", productId);
      } else {
        await supabase.from("inventory").delete().eq("product_id", productId);
      }
      return {
        success: false,
        error: "Не знайдено головний склад для запису операції",
      };
    }

    const transactionData: Record<string, unknown> = {
      product_id: productId,
      quantity: adjustment,
      transaction_type: "adjustment",
      notes: notes || "Ручне коригування кількості",
      balance_after: quantity,
      warehouse_id: mainWarehouse.id,
    };

    if (adjustmentDate && adjustmentDate.trim().length >= 10) {
      transactionData.created_at = new Date(
        `${adjustmentDate.trim().slice(0, 10)}T12:00:00.000Z`
      ).toISOString();
    }

    console.log(`Дані транзакції:`, transactionData);

    const { error: transactionError, data: transactionResult } = await supabase
      .from("inventory_transactions")
      .insert(transactionData)
      .select();

    if (transactionError) {
      console.error(
        `Помилка створення транзакції інвентаря:`,
        transactionError
      );
      if (previousQuantity != null) {
        await supabase
          .from("inventory")
          .update({
            quantity: previousQuantity,
            updated_at: new Date().toISOString(),
          })
          .eq("product_id", productId);
      } else {
        await supabase.from("inventory").delete().eq("product_id", productId);
      }
      return { success: false, error: transactionError.message };
    }

    console.log(`Транзакція успішно створена:`, transactionResult);
    return { success: true };
  } catch (error) {
    console.error(`Непередбачена помилка в updateInventoryQuantity:`, error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні кількості на складі",
    };
  }
}

// Відвантаження продукції зі складу
export async function shipInventory(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const productId = Number.parseInt(formData.get("product_id") as string);
    const quantity = Number.parseFloat(formData.get("quantity") as string);
    const notes = formData.get("notes") as string;
    const shipmentDateRaw = formData.get("shipment_date") as string | null;

    if (!productId || isNaN(quantity) || quantity <= 0) {
      return {
        success: false,
        error: "Необхідно вказати продукт та кількість більше нуля",
      };
    }

    try {
      const { data: currentInventory, error: getError } = await supabase
        .from("inventory")
        .select("quantity")
        .eq("product_id", productId)
        .single();

      if (getError) {
        console.error("Error fetching current inventory:", getError);
        return { success: false, error: getError.message };
      }

      const currentQuantity = currentInventory?.quantity || 0;

      // Перевіряємо, чи достатньо продукції на складі
      if (currentQuantity < quantity) {
        return {
          success: false,
          error: `Недостатньо продукції на складі. Доступно: ${currentQuantity}`,
        };
      }

      // Починаємо транзакцію
      // 1. Оновлюємо кількість на складі
      const { error: updateError } = await supabase
        .from("inventory")
        .update({
          quantity: currentQuantity - quantity,
          updated_at: new Date().toISOString(),
        })
        .eq("product_id", productId);

      if (updateError) {
        console.error("Error updating inventory:", updateError);
        return { success: false, error: updateError.message };
      }

      const { data: mainWarehouse, error: warehouseError } = await supabase
        .from("warehouses")
        .select("id")
        .ilike("name", "%main%")
        .limit(1)
        .single();

      if (warehouseError) {
        console.error("Error fetching main warehouse:", warehouseError);
      }

      const transactionData: any = {
        product_id: productId,
        quantity: -quantity, // Від'ємне значення, оскільки це відвантаження
        transaction_type: "shipment",
        notes: notes || "Відвантаження продукції",
      };

      if (shipmentDateRaw && shipmentDateRaw.trim().length >= 10) {
        transactionData.created_at = new Date(
          `${shipmentDateRaw.trim().slice(0, 10)}T12:00:00.000Z`
        ).toISOString();
      }

      if (mainWarehouse?.id) {
        transactionData.warehouse_id = mainWarehouse.id;
      }

      const { error: transactionError, data: transactionResult } =
        await supabase
          .from("inventory_transactions")
          .insert(transactionData)
          .select();

      if (transactionError) {
        console.error(
          "Error creating inventory transaction:",
          transactionError
        );
        return { success: false, error: transactionError.message };
      }

      console.log("Successfully created shipment transaction:", transactionResult);

      return { success: true };
    } catch (error) {
      console.error("Unexpected error in shipInventory:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при відвантаженні продукції",
      };
    }
  } catch (error) {
    console.error("Error in shipInventory:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при відвантаженні продукції",
    };
  }
}

export async function updateProduction(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const parsed = parseProductionFormData(formData);
    if (!parsed.ok) {
      return { success: false, error: parsed.error };
    }
    const { shiftId, productId, quantity } = parsed;

    try {
      const { data: existingData, error: checkError } = await supabase
        .from("production")
        .select("*")
        .eq("shift_id", shiftId)
        .eq("product_id", productId)
        .maybeSingle();

      if (checkError) {
        console.error("Error checking existing production:", checkError);
        return { success: false, error: checkError.message };
      }

      let result;

      if (existingData) {
        result = await supabase
          .from("production")
          .update({
            quantity,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingData.id)
          .select();
      } else {
        // Створюємо новий запис
        result = await supabase
          .from("production")
          .insert([
            {
              shift_id: shiftId,
              product_id: productId,
              quantity,
              reward_override: null,
            },
          ])
          .select();
      }

      if (result.error) {
        console.error("Error updating production:", result.error);
        return { success: false, error: result.error.message };
      }

      return { success: true, data: result.data };
    } catch (error) {
      console.error("Unexpected error in updateProduction:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при оновленні виробництва",
      };
    }
  } catch (error) {
    console.error("Error in updateProduction:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні виробництва",
    };
  }
}

export async function getActiveShifts(): Promise<ShiftWithDetails[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("shifts")
      .select(
        `
        *,
        employees:shift_employees(*, employee:employees(*)),
        production:production(*, product:products(*, category:product_categories(*)))
      `
      )
      .eq("status", "active")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching active shifts:", error);
      return [];
    }

    return data as ShiftWithDetails[];
  } catch (error) {
    console.error("Error in getActiveShifts:", error);
    return [];
  }
}

export async function updateShiftProductionReward(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const shiftId = Number(formData.get("shift_id"));
    const productId = Number(formData.get("product_id"));
    const rewardRaw = (formData.get("reward_override") as string | null)?.trim();

    if (!Number.isFinite(shiftId) || !Number.isFinite(productId)) {
      return { success: false, error: "Некоректні дані зміни або продукції" };
    }

    const rewardOverride =
      rewardRaw === "" || rewardRaw === null ? null : Number(rewardRaw);

    if (rewardOverride !== null && (!Number.isFinite(rewardOverride) || rewardOverride < 0)) {
      return { success: false, error: "Введіть коректну ціну за мішок" };
    }

    const { data: shift, error: shiftError } = await supabase
      .from("shifts")
      .select("id, status")
      .eq("id", shiftId)
      .maybeSingle();

    if (shiftError) {
      return { success: false, error: shiftError.message };
    }

    if (!shift) {
      return { success: false, error: "Зміну не знайдено" };
    }

    if (shift.status !== "active") {
      return { success: false, error: "Тариф можна змінювати лише для активної зміни" };
    }

    const { error } = await supabase
      .from("production")
      .update({
        reward_override: rewardOverride,
        updated_at: new Date().toISOString(),
      })
      .eq("shift_id", shiftId)
      .eq("product_id", productId);

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath(`/shifts/${shiftId}`);
    revalidatePath("/shifts");
    revalidatePath("/expenses");

    return { success: true };
  } catch (error) {
    console.error("Error in updateShiftProductionReward:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні тарифу",
    };
  }
}

export async function getShifts(): Promise<ShiftWithDetails[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("shifts")
      .select(
        `
        *,
        employees:shift_employees(*, employee:employees(*)),
        production:production(*, product:products(*, category:product_categories(*)))
      `
      )
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching shifts:", error);
      return [];
    }

    return data as ShiftWithDetails[];
  } catch (error) {
    console.error("Error in getShifts:", error);
    return [];
  }
}

export async function getEmployees(): Promise<Employee[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("employees")
      .select("*")
      .order("name");

    if (error) {
      console.error("Error fetching employees:", error);
      return [];
    }

    return data as Employee[];
  } catch (error) {
    console.error("Error in getEmployees:", error);
    return [];
  }
}

// Оновлюємо функцію getProducts для кращої обробки помилок
export async function getProducts(): Promise<Product[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("products")
      .select("*, category:product_categories(*)")
      .or("product_type.eq.finished,product_type.is.null") // Фільтруємо тільки готову продукцію
      .order("name");

    if (error) {
      console.error("Error fetching products:", error);
      return [];
    }

    return data as Product[];
  } catch (error) {
    console.error("Error in getProducts:", error);
    throw error; // Пробрасываем ошибку для обработки на клиенте
  }
}

export async function getProductsByCategoryName(
  categoryName: string
): Promise<Product[]> {
  try {
    const supabase = await createServerClient();
    const { data: categories } = await supabase
      .from("product_categories")
      .select("id")
      .eq("name", categoryName);
    const categoryIds = (categories ?? []).map((c) => c.id);
    if (categoryIds.length === 0) return [];
    const { data, error } = await supabase
      .from("products")
      .select("*, category:product_categories(*)")
      .in("category_id", categoryIds)
      .order("name");
    if (error) {
      console.error("Error fetching products by category:", error);
      return [];
    }
    return (data ?? []) as Product[];
  } catch (error) {
    console.error("Error in getProductsByCategoryName:", error);
    return [];
  }
}

// Оновлюємо функцію getProductCategories для кращої обробки помилок
export async function getProductCategories(): Promise<ProductCategory[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("product_categories")
      .select("*")
      .order("name");

    if (error) {
      console.error("Error fetching product categories:", error);
      return [];
    }

    return data as ProductCategory[];
  } catch (error) {
    console.error("Error in getProductCategories:", error);
    throw error; // Пробрасываем ошибку для обработки на клиенте
  }
}

export type StatisticsDateRange = {
  start: string;
  end: string;
};

function normalizeStatisticsRange(
  range: StatisticsDateRange
): StatisticsDateRange {
  if (range.start <= range.end) return range;
  return { start: range.end, end: range.start };
}

function resolveStatisticsRange(
  period: "year" | "month" | "week",
  year?: number,
  range?: StatisticsDateRange | null
): { startDate: Date; endDate: Date; startStr: string; endStr: string } {
  if (range?.start && range?.end) {
    const r = normalizeStatisticsRange(range);
    const [ys, ms, ds] = r.start.split("-").map((x) => Number.parseInt(x, 10));
    const [ye, me, de] = r.end.split("-").map((x) => Number.parseInt(x, 10));
    const startDate = new Date(ys, ms - 1, ds, 0, 0, 0, 0);
    const endDate = new Date(ye, me - 1, de, 23, 59, 59, 999);
    return { startDate, endDate, startStr: r.start, endStr: r.end };
  }
  const { startDate, endDate } = getDateRangeForPeriod(period, year);
  return {
    startDate,
    endDate,
    startStr: dateToYYYYMMDD(startDate),
    endStr: dateToYYYYMMDD(endDate),
  };
}

export async function getBarkShipmentsTotal(
  period: "year" | "month" | "week" = "year",
  year?: number,
  dateRange?: StatisticsDateRange | null
): Promise<{ totalShipped: number }> {
  try {
    const supabase = await createServerClient();
    const { startDate, endDate } = resolveStatisticsRange(
      period,
      year,
      dateRange ?? null
    );
    const startIso = startDate.toISOString();
    const endIso = endDate.toISOString();

    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("id, name, product_type")
      .or("product_type.eq.finished,product_type.is.null");

    if (productsError) {
      console.error("getBarkShipmentsTotal products:", productsError);
      return { totalShipped: 0 };
    }

    const barkProductIds = (products ?? [])
      .filter((p) => p.name && isBarkFinishedProductName(p.name))
      .map((p) => p.id);

    if (barkProductIds.length === 0) {
      return { totalShipped: 0 };
    }

    const { data: rows, error: txError } = await supabase
      .from("inventory_transactions")
      .select("quantity")
      .eq("transaction_type", "shipment")
      .in("product_id", barkProductIds)
      .gte("created_at", startIso)
      .lte("created_at", endIso);

    if (txError) {
      console.error("getBarkShipmentsTotal transactions:", txError);
      return { totalShipped: 0 };
    }

    const totalShipped = (rows ?? []).reduce(
      (sum, row) => sum + Math.abs(Number(row.quantity ?? 0)),
      0
    );

    return { totalShipped };
  } catch (error) {
    console.error("getBarkShipmentsTotal:", error);
    return { totalShipped: 0 };
  }
}

const BARK_BREAKDOWN_MONTH_NAMES_UK = [
  "Січень",
  "Лютий",
  "Березень",
  "Квітень",
  "Травень",
  "Червень",
  "Липень",
  "Серпень",
  "Вересень",
  "Жовтень",
  "Листопад",
  "Грудень",
] as const;

function buildBarkShipmentTimeBuckets(
  period: "year" | "month" | "week",
  startDate: Date,
  endDate: Date
): Map<string, { label: string; quantity: number }> {
  const map = new Map<string, { label: string; quantity: number }>();
  if (period === "year") {
    const y = startDate.getFullYear();
    for (let m = 0; m < 12; m++) {
      const key = `${y}-${String(m + 1).padStart(2, "0")}`;
      map.set(key, { label: BARK_BREAKDOWN_MONTH_NAMES_UK[m], quantity: 0 });
    }
  } else {
    const d = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate()
    );
    const end = new Date(
      endDate.getFullYear(),
      endDate.getMonth(),
      endDate.getDate()
    );
    while (d <= end) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const label = `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
      map.set(key, { label, quantity: 0 });
      d.setDate(d.getDate() + 1);
    }
  }
  return map;
}

function barkShipmentBucketKey(monthly: boolean, d: Date): string {
  if (monthly) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function inclusiveDaysLocalBoundary(startDate: Date, endDate: Date): number {
  const d0 = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate()
  );
  const d1 = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate()
  );
  return (
    Math.floor((d1.getTime() - d0.getTime()) / (24 * 60 * 60 * 1000)) + 1
  );
}

function buildBarkShipmentBucketsResolved(
  period: "year" | "month" | "week",
  startDate: Date,
  endDate: Date,
  explicitRange: boolean
): {
  buckets: Map<string, { label: string; quantity: number }>;
  monthlyKeys: boolean;
} {
  if (explicitRange) {
    const days = inclusiveDaysLocalBoundary(startDate, endDate);
    const monthlyKeys = days > 45;
    const map = new Map<string, { label: string; quantity: number }>();
    if (monthlyKeys) {
      let cur = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
      const last = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
      while (cur <= last) {
        const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`;
        map.set(key, {
          label: `${BARK_BREAKDOWN_MONTH_NAMES_UK[cur.getMonth()]} ${cur.getFullYear()}`,
          quantity: 0,
        });
        cur.setMonth(cur.getMonth() + 1);
      }
    } else {
      const d = new Date(
        startDate.getFullYear(),
        startDate.getMonth(),
        startDate.getDate()
      );
      const end = new Date(
        endDate.getFullYear(),
        endDate.getMonth(),
        endDate.getDate()
      );
      while (d <= end) {
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const label = `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
        map.set(key, { label, quantity: 0 });
        d.setDate(d.getDate() + 1);
      }
    }
    return { buckets: map, monthlyKeys };
  }
  return {
    buckets: buildBarkShipmentTimeBuckets(period, startDate, endDate),
    monthlyKeys: period === "year",
  };
}

function rowProductName(row: {
  product?: { name?: string | null } | { name?: string | null }[] | null;
}): string {
  const p = row.product;
  if (p && !Array.isArray(p) && typeof p === "object" && "name" in p) {
    return String((p as { name?: string | null }).name ?? "Без назви");
  }
  if (Array.isArray(p) && p[0]?.name != null) {
    return String(p[0].name);
  }
  return "Без назви";
}

export type BarkShipmentsBreakdown = {
  byProduct: { productName: string; quantity: number }[];
  timeSeries: { label: string; quantity: number }[];
  chartCaption: string;
  usesMonthlyTimeBuckets: boolean;
};

export async function getBarkShipmentsBreakdown(
  period: "year" | "month" | "week" = "year",
  year?: number,
  dateRange?: StatisticsDateRange | null
): Promise<BarkShipmentsBreakdown> {
  const empty = (): BarkShipmentsBreakdown => ({
    byProduct: [],
    timeSeries: [],
    chartCaption: "",
    usesMonthlyTimeBuckets: false,
  });

  try {
    const supabase = await createServerClient();
    const { startDate, endDate, startStr, endStr } = resolveStatisticsRange(
      period,
      year,
      dateRange ?? null
    );
    const startIso = startDate.toISOString();
    const endIso = endDate.toISOString();
    const explicitRange = Boolean(dateRange?.start && dateRange?.end);

    const chartCaption = explicitRange
      ? `Період ${startStr} — ${endStr}`
      : period === "year"
        ? `Помісячна динаміка за ${startDate.getFullYear()} рік`
        : period === "month"
          ? "Відвантаження по днях обраного місяця"
          : "Відвантаження по днях поточного тижня";

    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("id, name, product_type")
      .or("product_type.eq.finished,product_type.is.null");

    if (productsError) {
      console.error("getBarkShipmentsBreakdown products:", productsError);
      return { ...empty(), chartCaption };
    }

    const barkProductIds = (products ?? [])
      .filter((p) => p.name && isBarkFinishedProductName(p.name))
      .map((p) => p.id);

    if (barkProductIds.length === 0) {
      return { ...empty(), chartCaption };
    }

    const { data: rows, error: txError } = await supabase
      .from("inventory_transactions")
      .select("quantity, created_at, product:products(name)")
      .eq("transaction_type", "shipment")
      .in("product_id", barkProductIds)
      .gte("created_at", startIso)
      .lte("created_at", endIso);

    if (txError) {
      console.error("getBarkShipmentsBreakdown transactions:", txError);
      return { ...empty(), chartCaption };
    }

    const byProductMap = new Map<string, number>();
    const { buckets: timeBuckets, monthlyKeys } =
      buildBarkShipmentBucketsResolved(
        period,
        startDate,
        endDate,
        explicitRange
      );

    for (const row of rows ?? []) {
      const qty = Math.abs(Number(row.quantity ?? 0));
      if (qty <= 0) continue;

      const pname = rowProductName(row);
      byProductMap.set(pname, (byProductMap.get(pname) ?? 0) + qty);

      const d = new Date(row.created_at as string);
      if (Number.isNaN(d.getTime())) continue;
      const bKey = barkShipmentBucketKey(monthlyKeys, d);
      const bucket = timeBuckets.get(bKey);
      if (bucket) {
        bucket.quantity += qty;
      }
    }

    const byProduct = Array.from(byProductMap.entries())
      .map(([productName, quantity]) => ({ productName, quantity }))
      .sort((a, b) => b.quantity - a.quantity);

    const timeSeries = Array.from(timeBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => ({ label: v.label, quantity: v.quantity }));

    return {
      byProduct,
      timeSeries,
      chartCaption,
      usesMonthlyTimeBuckets: monthlyKeys,
    };
  } catch (error) {
    console.error("getBarkShipmentsBreakdown:", error);
    return {
      byProduct: [],
      timeSeries: [],
      chartCaption: "",
      usesMonthlyTimeBuckets: false,
    };
  }
}

export async function getProductionStats(
  period: "year" | "month" | "week" = "year",
  year?: number,
  dateRange?: StatisticsDateRange | null
): Promise<{
  totalProduction: number;
  productionByCategory: Record<string, number>;
}> {
  try {
    const supabase = await createServerClient();

    const { startStr, endStr } = resolveStatisticsRange(
      period,
      year,
      dateRange ?? null
    );

    try {

      const { data: shiftsData, error: shiftsError } = await supabase
        .from("shifts")
        .select("id")
        .eq("status", "completed")
        .gte("shift_date", startStr)
        .lte("shift_date", endStr);

      if (shiftsError) {
        console.error("Error fetching shifts:", shiftsError);
        return { totalProduction: 0, productionByCategory: {} };
      }

      if (!shiftsData || shiftsData.length === 0) {
        return { totalProduction: 0, productionByCategory: {} };
      }

      const shiftIds = shiftsData.map((shift) => shift.id);

      // Отримуємо production для цих shifts
      const { data: productionData, error: productionError } = await supabase
        .from("production")
        .select(
          "quantity, product:products(category_id, category:product_categories(name))"
        )
        .in("shift_id", shiftIds);

      if (productionError) {
        console.error("Error fetching production data:", productionError);
        return { totalProduction: 0, productionByCategory: {} };
      }

      let totalProduction = 0;
      const productionByCategory: Record<string, number> = {};

      if (productionData) {
        productionData.forEach((item: any) => {
          const quantity = Math.round(item.quantity || 0);
          totalProduction += quantity;

          const categoryName = item.product?.category?.name || "Без категорії";

          productionByCategory[categoryName] =
            Math.round((productionByCategory[categoryName] || 0) + quantity);
        });
      }

      // Округлюємо до цілого числа, оскільки товари не можуть бути дробовими
      return { 
        totalProduction: Math.round(totalProduction), 
        productionByCategory: Object.fromEntries(
          Object.entries(productionByCategory).map(([key, value]) => [
            key,
            Math.round(value),
          ])
        ),
      };
    } catch (error) {
      console.error("Error generating production stats:", error);
      return { totalProduction: 0, productionByCategory: {} };
    }
  } catch (error) {
    console.error("Error in getProductionStats:", error);
    return { totalProduction: 0, productionByCategory: {} };
  }
}

export async function addEmployeeToShift(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const shiftId = Number(formData.get("shift_id"));
    const employeeId = formData.get("employee_id");

    if (!shiftId || !employeeId) {
      return { success: false, error: "Необхідно вказати зміну та працівника" };
    }

    try {
      const { data, error } = await supabase
        .from("shift_employees")
        .insert([{ shift_id: shiftId, employee_id: employeeId }])
        .select();

      if (error) {
        console.error("Error adding employee to shift:", error);
        return { success: false, error: error.message };
      }

      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in addEmployeeToShift:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при додаванні працівника",
      };
    }
  } catch (error) {
    console.error("Error in addEmployeeToShift:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при додаванні працівника",
    };
  }
}

// Знайдіть функцію createProductCategory і замініть її на цю версію:

export async function createProductCategory(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const name = formData.get("name");

    if (!name) {
      return { success: false, error: "Необхідно вказати назву категорії" };
    }

    try {
      const { data, error } = await supabase
        .from("product_categories")
        .insert([{ name: name }])
        .select();

      if (error) {
        console.error("Error creating product category:", error);
        return { success: false, error: error.message };
      }

      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in createProductCategory:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при створенні категорії",
      };
    }
  } catch (error) {
    console.error("Error in createProductCategory:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні категорії",
    };
  }
}

export async function completeShift(shiftId: number) {
  try {
    console.log("Starting completeShift function with shiftId:", shiftId);
    const supabase = await createServerClient();

    if (!shiftId) {
      console.error("No shiftId provided");
      return { success: false, error: "Необхідно вказати ID зміни" };
    }

    try {
      console.log("Fetching shift data from Supabase...");
      // 1. Отримуємо інформацію про зміну
      const { data: shiftData, error: shiftError } = await supabase
        .from("shifts")
        .select("*")
        .eq("id", shiftId)
        .single();

      console.log("Supabase response:", { shiftData, shiftError });

      if (shiftError) {
        console.error("Error fetching shift data:", shiftError);
        return { success: false, error: shiftError.message };
      }

      if (!shiftData) {
        console.error("No shift data found for ID:", shiftId);
        return { success: false, error: "Зміну не знайдено" };
      }

      if (shiftData.status !== "active") {
        return { success: false, error: "Зміна вже завершена" };
      }

      const { data: rpcResult, error: rpcError } = await supabase.rpc(
        "complete_shift_apply_production",
        { p_shift_id: shiftId }
      );

      if (rpcError) {
        console.error("complete_shift_apply_production RPC error:", rpcError);
        return { success: false, error: rpcError.message };
      }

      const completion = rpcResult as
        | { success?: boolean; error?: string }
        | null;

      if (!completion?.success) {
        const msg =
          completion?.error ||
          "Не вдалося завершити зміну (атомарна операція в БД)";
        console.error("complete_shift_apply_production failed:", completion);
        return { success: false, error: msg };
      }

      const data = [{ id: shiftId, status: "completed" as const }];

      // Оновлюємо кеш для сторінки інвентаря та головної сторінки
      revalidatePath("/inventory");
      revalidateTag("shifts");
      revalidatePath("/");

      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in completeShift:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при завершенні зміни",
      };
    }
  } catch (error) {
    console.error("Error in completeShift:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при завершенні зміни",
    };
  }
}

export async function createShift(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const shift_date = formData.get("shift_date");
    const notes = formData.get("notes");
    const employeeCount = parseShiftEmployeeCount(formData.get("employee_count"));

    if (!shift_date) {
      return { success: false, error: "Необхідно вказати дату зміни" };
    }

    if (!employeeCount) {
      return { success: false, error: "Оберіть кількість працівників від 1 до 5" };
    }

    const insertData = {
      shift_date: shift_date as string,
      notes: (notes as string) || null,
      opened_at: resolveShiftOpenedAt(shift_date as string),
      employee_count: employeeCount,
    };

    try {
      const { data, error } = await supabase
        .from("shifts")
        .insert([insertData])
        .select();

      if (error) {
        console.error("Error creating shift:", error);
        return { success: false, error: error.message };
      }

      // Оновлюємо кеш для головної сторінки
      revalidateTag("shifts");
      revalidatePath("/");

      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in createShift:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при створенні зміни",
      };
    }
  } catch (error) {
    console.error("Error in createShift:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні зміни",
    };
  }
}

export async function createShiftWithEmployees(
  formData: FormData,
  employeeIds: number[]
) {
  try {
    const supabase = await createServerClient();

    const shift_date = formData.get("shift_date");
    const notes = formData.get("notes");

    if (!shift_date) {
      return { success: false, error: "Необхідно вказати дату зміни" };
    }

    if (employeeIds.length === 0) {
      return {
        success: false,
        error: "Необхідно вибрати хоча б одного працівника",
      };
    }

    try {
      const insertData = {
        shift_date: shift_date as string,
        notes: (notes as string) || null,
        opened_at: resolveShiftOpenedAt(shift_date as string),
        employee_count: parseShiftEmployeeCount(employeeIds.length) ?? 5,
      };

      // Створюємо зміну
      const { data: shiftData, error: shiftError } = await supabase
        .from("shifts")
        .insert([insertData])
        .select();

      if (shiftError) {
        console.error("Error creating shift:", shiftError);
        return { success: false, error: shiftError.message };
      }

      // Отримуємо ID створеної зміни
      const shiftId = shiftData[0].id;

      // Додаємо працівників до зміни
      const shiftEmployees = employeeIds.map((employeeId) => ({
        shift_id: shiftId,
        employee_id: employeeId,
      }));

      const { data: shiftEmployeesData, error: shiftEmployeesError } =
        await supabase.from("shift_employees").insert(shiftEmployees).select();

      if (shiftEmployeesError) {
        console.error("Error adding employees to shift:", shiftEmployeesError);
        return { success: false, error: shiftEmployeesError.message };
      }

      // Оновлюємо кеш для головної сторінки
      revalidateTag("shifts");
      revalidatePath("/");

      return { success: true, data: shiftData };
    } catch (error) {
      console.error("Unexpected error in createShiftWithEmployees:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при створенні зміни",
      };
    }
  } catch (error) {
    console.error("Error in createShiftWithEmployees:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні зміни",
    };
  }
}

export async function updateShiftOpenedAt(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const shiftId = formData.get("shift_id");
    const opened_at = formData.get("opened_at");
    const openedTime = formData.get("opened_time");

    if (!shiftId) {
      return { success: false, error: "Необхідно вказати ID зміни" };
    }

    if (!opened_at) {
      return { success: false, error: "Необхідно вказати дату відкриття" };
    }

    const dateParts = (opened_at as string).split("-");
    const year = Number.parseInt(dateParts[0], 10);
    const month = Number.parseInt(dateParts[1], 10);
    const day = Number.parseInt(dateParts[2], 10);
    const openedDateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const isToday = openedDateKey === getKyivDateString();

    let hours = 9;
    let minutes = 0;
    if (
      isToday &&
      typeof openedTime === "string" &&
      /^\d{1,2}:\d{2}$/.test(openedTime)
    ) {
      const [h, m] = openedTime.split(":").map((part) => Number.parseInt(part, 10));
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        hours = h;
        minutes = m;
      }
    }

    const openedAtIso = isToday
      ? kyivWallTimeToIso(year, month, day, hours, minutes)
      : resolveShiftOpenedAt(openedDateKey);

    try {
      const { data, error } = await supabase
        .from("shifts")
        .update({
          opened_at: openedAtIso,
          shift_date: openedDateKey,
        })
        .eq("id", Number.parseInt(shiftId as string))
        .select();

      if (error) {
        console.error("Error updating shift opened_at:", error);
        return { success: false, error: error.message };
      }

      // Оновлюємо кеш для головної сторінки
      revalidateTag("shifts");
      revalidatePath("/");

      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in updateShiftOpenedAt:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при оновленні дати відкриття",
      };
    }
  } catch (error) {
    console.error("Error in updateShiftOpenedAt:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні дати відкриття",
    };
  }
}

export async function updateShiftEmployeeCount(
  shiftId: number,
  employeeCount: number
) {
  try {
    const parsedCount = parseShiftEmployeeCount(employeeCount);
    if (!shiftId || !parsedCount) {
      return {
        success: false,
        error: "Оберіть кількість працівників від 1 до 5",
      };
    }

    const supabase = await createServerClient();
    const { data: shift, error: shiftError } = await supabase
      .from("shifts")
      .select("id, status")
      .eq("id", shiftId)
      .maybeSingle();

    if (shiftError) {
      return { success: false, error: shiftError.message };
    }
    if (!shift) {
      return { success: false, error: "Зміну не знайдено" };
    }
    if (shift.status !== "active") {
      return {
        success: false,
        error: "Кількість працівників можна змінювати лише для активної зміни",
      };
    }

    const { error } = await supabase
      .from("shifts")
      .update({ employee_count: parsedCount })
      .eq("id", shiftId);

    if (error) {
      console.error("Error updating shift employee_count:", error);
      return { success: false, error: error.message };
    }

    revalidateTag("shifts");
    revalidatePath(`/shifts/${shiftId}`);
    revalidatePath("/shifts");
    revalidatePath("/");

    return { success: true };
  } catch (error) {
    console.error("Error in updateShiftEmployeeCount:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні кількості працівників",
    };
  }
}

// Знайдіть функцію deleteProductCategory і замініть її на цю версію:

export async function deleteProductCategory(categoryId: number) {
  try {
    const supabase = await createServerClient();

    if (!categoryId) {
      return { success: false, error: "Необхідно вказати ID категорії" };
    }

    try {
      // Спочатку перевіряємо, скільки продуктів використовують цю категорію
      const { data: products, error: productsError } = await supabase
        .from("products")
        .select("*")
        .eq("category_id", categoryId);

      if (productsError) {
        console.error("Error fetching products in category:", productsError);
        return { success: false, error: productsError.message };
      }

      // Якщо є продукти в цій категорії, оновлюємо їх, встановлюючи category_id в NULL
      let updatedProducts = 0;
      if (products && products.length > 0) {
        const { error: updateError } = await supabase
          .from("products")
          .update({ category_id: null })
          .eq("category_id", categoryId);

        if (updateError) {
          console.error("Error updating products in category:", updateError);
          return { success: false, error: updateError.message };
        }
        updatedProducts = products.length;
      }

      // Потім видаляємо категорію
      const { error: deleteError } = await supabase
        .from("product_categories")
        .delete()
        .eq("id", categoryId);

      if (deleteError) {
        console.error("Error deleting product category:", deleteError);
        return { success: false, error: deleteError.message };
      }

      return { success: true, updatedProducts: updatedProducts };
    } catch (error) {
      console.error("Unexpected error in deleteProductCategory:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при видаленні категорії",
      };
    }
  } catch (error) {
    console.error("Error in deleteProductCategory:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні категорії",
    };
  }
}

// Знайдіть функцію deleteProduct і замініть її на цю версію:

export async function deleteProduct(productId: number) {
  try {
    const supabase = await createServerClient();

    if (!productId) {
      return { success: false, error: "Необхідно вказати ID продукту" };
    }

    try {
      const { error } = await supabase
        .from("products")
        .delete()
        .eq("id", productId);

      if (error) {
        console.error("Error deleting product:", error);
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      console.error("Unexpected error in deleteProduct:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при видаленні продукту",
      };
    }
  } catch (error) {
    console.error("Error in deleteProduct:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні продукту",
    };
  }
}

export async function deleteShift(shiftId: number) {
  try {
    const supabase = await createServerClient();

    if (!shiftId) {
      return { success: false, error: "Необхідно вказати ID зміни" };
    }

    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "delete_shift_atomic",
      { p_shift_id: shiftId }
    );

    if (rpcError) {
      console.error("delete_shift_atomic RPC error:", rpcError);
      return { success: false, error: rpcError.message };
    }

    const result = rpcResult as { success?: boolean; error?: string } | null;

    if (!result?.success) {
      const msg =
        result?.error ||
        "Не вдалося видалити зміну (атомарна операція в БД)";
      console.error("delete_shift_atomic failed:", result);
      return { success: false, error: msg };
    }

    revalidatePath("/inventory");
    revalidateTag("shifts");
    revalidatePath("/");

    return { success: true };
  } catch (error) {
    console.error("Error in deleteShift:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні зміни",
    };
  }
}

// Знайдіть функцію updateProduct і замініть її на цю версію:

export async function updateProduct(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const id = Number(formData.get("id"));
    const name = formData.get("name");
    const description = formData.get("description");
    const category_id =
      formData.get("category_id") === ""
        ? null
        : Number(formData.get("category_id"));
    const reward =
      formData.get("reward") === "" ? null : Number(formData.get("reward"));
    const cost =
      formData.get("cost") === "" ? null : Number(formData.get("cost"));

    // Логуємо отримані дані
    console.log("updateProduct отримав такі дані:");
    console.log("ID:", id);
    console.log("Назва:", name);
    console.log("Опис:", description);
    console.log("Категорія ID:", category_id);
    console.log("Винагорода:", reward, "Тип:", typeof reward);
    console.log("Вартість:", cost, "Тип:", typeof cost);

    if (!id || !name) {
      return {
        success: false,
        error: "Необхідно вказати ID та назву продукту",
      };
    }

    try {
      // Створюємо об'єкт для оновлення
      const updateData = {
        name: name,
        description: description,
        category_id: category_id,
        reward: reward,
        cost: cost,
      };

      console.log("Дані для оновлення:", updateData);

      const { data, error } = await supabase
        .from("products")
        .update(updateData)
        .eq("id", id)
        .select();

      if (error) {
        console.error("Error updating product:", error);
        return { success: false, error: error.message };
      }

      console.log("Результат оновлення:", data);

      // Клієнт сам оновить дані через onProductUpdated callback
      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in updateProduct:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при оновленні продукту",
      };
    }
  } catch (error) {
    console.error("Error in updateProduct:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні продукту",
    };
  }
}

export async function createEmployee(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const name = formData.get("name") as string;
    const position = formData.get("position") as string;
    const isManager = formData.get("is_manager") === "true";
    const salaryRaw = formData.get("salary") as string;
    const salary =
      salaryRaw === "" || salaryRaw == null ? null : Number(salaryRaw);

    if (!name) {
      return {
        success: false,
        error: "Ім'я працівника обов'язкове",
      };
    }

    if (isManager) {
      if (salary == null || Number.isNaN(salary) || salary < 0) {
        return {
          success: false,
          error: "Для керівника необхідно вказати оклад",
        };
      }
    }

    const { data, error } = await supabase
      .from("employees")
      .insert({
        name,
        position: position || null,
        is_manager: isManager,
        salary: isManager ? salary : null,
      })
      .select()
      .single();

    if (error) {
      console.error("Error creating employee:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (error) {
    console.error("Error in createEmployee:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні працівника",
    };
  }
}

// Знаходимо функцію createProduct і оновлюємо її для кращої обробки даних

export async function createProduct(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const name = formData.get("name") as string;
    const description = formData.get("description") as string;
    const category_id_raw = formData.get("category_id") as string;
    const reward_raw = formData.get("reward") as string;
    const cost_raw = formData.get("cost") as string;

    // Обробка значень
    const category_id = category_id_raw === "" ? null : Number(category_id_raw);
    const reward = reward_raw === "" ? null : Number(reward_raw);
    const cost = cost_raw === "" ? null : Number(cost_raw);

    // Логування для відлагодження
    console.log("createProduct отримав такі дані:");
    console.log("Назва:", name);
    console.log("Опис:", description);
    console.log("Категорія ID:", category_id);
    console.log("Винагорода:", reward, "Тип:", typeof reward);
    console.log("Вартість:", cost, "Тип:", typeof cost);

    if (!name) {
      return { success: false, error: "Необхідно вказати назву продукту" };
    }

    try {
      const { data, error } = await supabase
        .from("products")
        .insert([{ 
          name, 
          description, 
          category_id, 
          reward, 
          cost,
          product_type: "finished" // Встановлюємо тип продукту як готову продукцію
        }])
        .select();

      if (error) {
        console.error("Error creating product:", error);
        return { success: false, error: error.message };
      }

      console.log("Продукт успішно створено:", data);
      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in createProduct:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при створенні продукту",
      };
    }
  } catch (error) {
    console.error("Error in createProduct:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні продукту",
    };
  }
}

export async function removeEmployeeFromShift(
  shiftId: number,
  employeeId: number
) {
  try {
    const supabase = await createServerClient();

    if (!shiftId || !employeeId) {
      return {
        success: false,
        error: "Необхідно вказати ID зміни та працівника",
      };
    }

    try {
      const { error } = await supabase
        .from("shift_employees")
        .delete()
        .eq("shift_id", shiftId)
        .eq("employee_id", employeeId);

      if (error) {
        console.error("Error removing employee from shift:", error);
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      console.error("Unexpected error in removeEmployeeFromShift:", error);
      return {
        success: false,
        error:
          "Сталася непередбачена помилка при видаленні працівника зі зміни",
      };
    }
  } catch (error) {
    console.error("Error in removeEmployeeFromShift:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні працівника зі зміни",
    };
  }
}

export async function getShiftDetails(
  shiftId: number
): Promise<ShiftWithDetails | null> {
  try {
    const supabase = await createServerClient();

    if (!shiftId) {
      console.error("Shift ID is required");
      return null;
    }

    try {
      const { data: shift, error: shiftError } = await supabase
        .from("shifts")
        .select("*")
        .eq("id", shiftId)
        .maybeSingle();

      if (shiftError) {
        const errMsg =
          shiftError?.message ??
          (shiftError as { code?: string })?.code ??
          String(shiftError);
        console.error("Error fetching shift:", errMsg);
        return null;
      }

      if (!shift) {
        return null;
      }

      const { data: employees, error: employeesError } = await supabase
        .from("shift_employees")
        .select("*, employee:employees(*)")
        .eq("shift_id", shiftId);

      if (employeesError) {
        const errMsg =
          employeesError?.message ??
          (employeesError as { code?: string })?.code ??
          String(employeesError);
        console.error("Error fetching shift employees:", errMsg);
        return null;
      }

      const { data: production, error: productionError } = await supabase
        .from("production")
        .select("*, product:products(*, category:product_categories(*))")
        .eq("shift_id", shiftId);

      if (productionError) {
        const errMsg =
          productionError?.message ??
          (productionError as { code?: string })?.code ??
          String(productionError);
        console.error("Error fetching production:", errMsg);
        return null;
      }

      return {
        ...shift,
        employees: employees as any,
        production: production as any,
      };
    } catch (error) {
      const errMsg =
        error instanceof Error ? error.message : String(error);
      console.error("Unexpected error in getShiftDetails:", errMsg);
      return null;
    }
  } catch (error) {
    const errMsg =
      error instanceof Error ? error.message : String(error);
    console.error("Error in getShiftDetails:", errMsg);
    return null;
  }
}

export async function manuallyUpdateInventoryFromProduction() {
  try {
    const supabase = await createServerClient();

    // 1. Отримуємо всі дані про виробництво
    const { data: productionData, error: productionError } = await supabase
      .from("production")
      .select("product_id, quantity, shift_id");

    if (productionError) {
      console.error("Error fetching production data:", productionError);
      return { success: false, error: productionError.message };
    }

    console.log(`Found ${productionData.length} production items`);

    // 2. Групуємо дані за product_id для підрахунку загальної кількості
    const productTotals: Record<number, number> = {};

    for (const item of productionData) {
      if (!item.product_id) continue;

      const quantity = Number(item.quantity);
      if (isNaN(quantity)) continue;

      if (!productTotals[item.product_id]) {
        productTotals[item.product_id] = 0;
      }

      productTotals[item.product_id] += quantity;
    }

    console.log("Product totals:", productTotals);

    // 3. Оновлюємо інвентар для кожного продукту
    const results = [];

    for (const [productId, totalQuantity] of Object.entries(productTotals)) {
      const numericProductId = Number(productId);

      console.log(
        `Updating inventory for product ID ${numericProductId} to ${totalQuantity}`
      );

      // Спочатку перевіряємо, чи існує запис для цього продукту
      const { data: existingInventory, error: checkError } = await supabase
        .from("inventory")
        .select("id, quantity")
        .eq("product_id", numericProductId)
        .maybeSingle();

      if (checkError) {
        console.error(
          `Error checking inventory for product ID ${numericProductId}:`,
          checkError
        );
        results.push({
          productId: numericProductId,
          success: false,
          error: checkError.message,
        });
        continue;
      }

      let updateResult;

      if (existingInventory) {
        // Якщо запис існує, оновлюємо його
        console.log(
          `Existing inventory found for product ID ${numericProductId}, updating...`
        );
        updateResult = await supabase
          .from("inventory")
          .update({
            quantity: totalQuantity,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingInventory.id);
      } else {
        // Якщо запису немає, створюємо новий
        console.log(
          `No existing inventory for product ID ${numericProductId}, inserting...`
        );
        updateResult = await supabase.from("inventory").insert({
          product_id: numericProductId,
          quantity: totalQuantity,
          updated_at: new Date().toISOString(),
        });
      }

      if (updateResult.error) {
        console.error(
          `Error updating inventory for product ID ${numericProductId}:`,
          updateResult.error
        );
        results.push({
          productId: numericProductId,
          success: false,
          error: updateResult.error.message,
        });
      } else {
        results.push({
          productId: numericProductId,
          success: true,
          quantity: totalQuantity,
        });
      }
    }

    return { success: true, results };
  } catch (error) {
    console.error("Error in manuallyUpdateInventoryFromProduction:", error);
    return { success: false, error: "Сталася помилка при оновленні інвентарю" };
  }
}

export async function getTasks() {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from("tasks")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching tasks:", error);
      return [];
    }

    return data;
  } catch (error) {
    console.error("Error in getTasks:", error);
    return [];
  }
}

export async function createTask(
  task: Omit<Task, "id" | "created_at" | "completed_at">
) {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from("tasks")
      .insert([task])
      .select()
      .single();

    if (error) {
      console.error("Error creating task:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (error) {
    console.error("Error in createTask:", error);
    return { success: false, error: "Сталася помилка при створенні задачі" };
  }
}

export async function updateTaskStatus(taskId: number, status: Task["status"]) {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from("tasks")
      .update({
        status,
        completed_at: status === "completed" ? new Date().toISOString() : null,
      })
      .eq("id", taskId)
      .select()
      .single();

    if (error) {
      console.error("Error updating task status:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (error) {
    console.error("Error in updateTaskStatus:", error);
    return {
      success: false,
      error: "Сталася помилка при оновленні статусу задачі",
    };
  }
}

export async function deleteTask(taskId: number) {
  try {
    const supabase = await createServerClient();
    const { error } = await supabase.from("tasks").delete().eq("id", taskId);

    if (error) {
      console.error("Error deleting task:", error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (error) {
    console.error("Error in deleteTask:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні задачі",
    };
  }
}

export async function getActiveTasks() {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from("tasks")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(5);

    if (error) {
      console.error("Error fetching active tasks:", error);
      return [];
    }

    return data;
  } catch (error) {
    console.error("Error in getActiveTasks:", error);
    return [];
  }
}

export async function getExpenseCategories() {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("expense_categories")
      .select("*")
      .order("name");

    if (error) {
      console.error("Error fetching expense categories:", error);
      return [];
    }

    return data || [];
  } catch (err) {
    console.error("Failed to fetch expense categories:", err);
    throw err;
  }
}

export async function createExpenseCategory(
  name: string,
  description: string | null
) {
  try {
    const supabase = await createServerClient();
    const trimmedName = name.trim();

    const { data: existing } = await supabase
      .from("expense_categories")
      .select("*")
      .eq("name", trimmedName)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (existing) return existing;

    const { data, error } = await supabase
      .from("expense_categories")
      .insert([{ name: trimmedName, description }])
      .select()
      .single();

    if (error) {
      console.error("Error creating expense category:", error);
      throw error;
    }

    return data;
  } catch (error) {
    console.error("Error in createExpenseCategory:", error);
    throw error;
  }
}

export async function deleteExpenseCategory(id: number) {
  try {
    const supabase = await createServerClient();

    const { error } = await supabase
      .from("expense_categories")
      .delete()
      .eq("id", id);

    if (error) {
      console.error("Error deleting expense category:", error);
      throw error;
    }

    return true;
  } catch (error) {
    console.error("Error in deleteExpenseCategory:", error);
    throw error;
  }
}

export async function updateExpenseCategory(
  id: number,
  name: string,
  description: string | null
) {
  try {
    const supabase = await createServerClient();

    if (!name.trim()) {
      throw new Error("Назва категорії не може бути порожньою");
    }

    const { data, error } = await supabase
      .from("expense_categories")
      .update({ name, description })
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error("Error updating expense category:", error);
      throw error;
    }

    return data;
  } catch (error) {
    console.error("Error in updateExpenseCategory:", error);
    throw error;
  }
}

export async function getExpenses() {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("expenses")
      .select(
        `
        *,
        category:expense_categories(*)
      `
      )
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching expenses:", error);
      return [];
    }

    return data;
  } catch (error) {
    console.error("Error in getExpenses:", error);
    return [];
  }
}

export async function createExpense(
  category_id: number,
  amount: number,
  description: string,
  date?: string,
  vehicleId?: string | null
) {
  try {
    if (!category_id || amount <= 0) {
      throw new Error("Некоректні дані для створення витрати");
    }

    const supabase = await createServerClient();

    // Перевіряємо існування категорії
    const { data: category, error: categoryError } = await supabase
      .from("expense_categories")
      .select("id")
      .eq("id", category_id)
      .single();

    if (categoryError || !category) {
      throw new Error("Категорія витрат не знайдена");
    }

    const dateValue = date
      ? new Date(date).toISOString()
      : new Date().toISOString();

    const { data, error } = await supabase
      .from("expenses")
      .insert([
        {
          category_id,
          amount,
          description: description?.trim() || "",
          date: dateValue,
          ...(vehicleId ? { vehicle_id: vehicleId } : {}),
        },
      ])
      .select(
        `
        *,
        category:expense_categories(*)
      `
      )
      .single();

    if (error) {
      console.error("Error creating expense:", error);
      throw error;
    }

    return data;
  } catch (error) {
    console.error("Error in createExpense:", error);
    throw error;
  }
}

/** Евристика kind для CRM за текстом коментаря погашення. */
function inferVehicleRepaymentKindFromComment(
  comment: string | null | undefined
): VehicleRepaymentExpenseKind {
  const text = (comment ?? "").trim().toLowerCase();
  if (!text) return "maintenance";
  if (
    /(?:^|[\s,.;:()\-/])(?:д\/?п|дизел|палив|бензин|л\s*[×x*]|\d+\s*л)/i.test(
      text
    ) ||
    text.includes("д/п") ||
    text.includes("паливо") ||
    text.includes("пального")
  ) {
    return "fuel";
  }
  if (/ремонт|трубк|компресор|фар[аии]|ламп|запчаст/i.test(text)) {
    return "repair";
  }
  return "maintenance";
}

export async function createRawCostRepayment(
  date: string,
  amount: number,
  comment?: string,
  vehicleId?: string | null
): Promise<{ ok: true; crmWarning?: string } | { ok: false; error: string }> {
  try {
    if (!date || amount <= 0) {
      return { ok: false, error: "Вкажіть дату та суму більше нуля" };
    }

    const trimmedVehicleId = vehicleId?.trim() || null;
    if (!trimmedVehicleId) {
      return { ok: false, error: "Оберіть транспорт" };
    }

    const categories = await getExpenseCategories();
    const rawMatches = (categories as { id: number; name: string }[]).filter(
      (c) => c.name === RAW_REPAYMENT_CATEGORY_NAME
    );
    let category = rawMatches.length > 0
      ? rawMatches.sort((a, b) => a.id - b.id)[0]
      : null;
    if (!category) {
      const created = await createExpenseCategory(RAW_REPAYMENT_CATEGORY_NAME, null);
      category = { id: created.id, name: created.name };
    }

    const description = comment?.trim() ?? "";
    const atYmd = date.slice(0, 10);
    const supabase = await createServerClient();

    const dayStart = `${atYmd}T00:00:00.000Z`;
    const dayEnd = `${atYmd}T23:59:59.999Z`;
    const { data: existingRows } = await supabase
      .from("expenses")
      .select("id, amount, description, date, vehicle_id, keepin_payment_id")
      .eq("category_id", category.id)
      .eq("vehicle_id", trimmedVehicleId)
      .gte("date", dayStart)
      .lte("date", dayEnd)
      .limit(50);

    const duplicate = findMatchingRawRepaymentDuplicate({
      candidates: (existingRows ?? []).map((row) => ({
        id: Number(row.id),
        amount: Number(row.amount),
        description: (row.description as string | null) ?? null,
        date: String(row.date ?? ""),
        vehicle_id: (row.vehicle_id as string | null) ?? null,
        keepin_payment_id:
          row.keepin_payment_id == null ? null : Number(row.keepin_payment_id),
      })),
      vehicleId: trimmedVehicleId,
      amount,
      day: atYmd,
      description,
    });
    if (duplicate) {
      return {
        ok: false,
        error: `Схоже погашення вже є (запис #${duplicate.id}${
          duplicate.keepin_payment_id
            ? `, CRM ${duplicate.keepin_payment_id}`
            : ""
        }) на ${atYmd}. Не вносьте те саме через ERP і Mini App двічі.`,
      };
    }

    const created = await createExpense(
      category.id,
      amount,
      description,
      date,
      trimmedVehicleId
    );

    const expenseId = Number(
      (created as { id?: number | string } | null)?.id
    );
    let crmWarning: string | undefined;

    if (Number.isFinite(expenseId) && expenseId > 0) {
      const { data: vehicle } = await supabase
        .from("vehicles")
        .select("id, name, type")
        .eq("id", trimmedVehicleId)
        .maybeSingle();

      const vehicleName =
        String((vehicle as { name?: string | null } | null)?.name ?? "").trim() ||
        "—";
      const vehicleType =
        ((vehicle as { type?: string | null } | null)?.type as
          | VehicleType
          | null
          | undefined) ?? null;
      const kind = inferVehicleRepaymentKindFromComment(description);

      try {
        const paymentId = await syncVehicleRepaymentExpenseToKeepin({
          expenseId,
          amount,
          atYmd,
          vehicleName,
          vehicleType,
          kind,
          detail: description || null,
          existingKeepinPaymentId:
            (created as { keepin_payment_id?: number | null } | null)
              ?.keepin_payment_id ?? null,
        });
        if (paymentId != null) {
          const { error: linkError } = await supabase
            .from("expenses")
            .update({ keepin_payment_id: paymentId })
            .eq("id", expenseId);
          if (linkError) {
            console.error(
              "createRawCostRepayment keepin_payment_id:",
              linkError
            );
            crmWarning = `Погашення збережено (#${expenseId}), але не привʼязано до KeepinCRM`;
          }
        }
      } catch (crmError) {
        console.error("KeepinCRM createRawCostRepayment:", crmError);
        const detail =
          crmError instanceof Error ? crmError.message : "невідома помилка";
        crmWarning = `Погашення збережено (#${expenseId}), але в KeepinCRM не проведено: ${detail}`;
      }
    }

    revalidatePath("/expenses");
    revalidatePath("/trips");
    return crmWarning ? { ok: true, crmWarning } : { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Помилка при збереженні";
    return { ok: false, error: message };
  }
}

const HOURLY_WAGE_CATEGORY_NAME = "З.П. Погодинна";
const LOADING_COUNT_CATEGORY_NAME = "З/П Підрахунок завантаження";
const PRODUCT_LOADING_CATEGORY_NAME = "З/П Завантаження кори";

const SHIFT_WAGE_EXPENSE_CATEGORY_NAMES = [
  HOURLY_WAGE_CATEGORY_NAME,
  LOADING_COUNT_CATEGORY_NAME,
  PRODUCT_LOADING_CATEGORY_NAME,
] as const;

const categoryNameForHourlyWageKind = (kind?: HourlyWageKind) => {
  if (kind === "loading_count") return LOADING_COUNT_CATEGORY_NAME;
  if (kind === "loading") return PRODUCT_LOADING_CATEGORY_NAME;
  return HOURLY_WAGE_CATEGORY_NAME;
};

const pickCategoryByName = (
  categories: { id: number; name: string }[],
  name: string
) => {
  const matches = categories.filter((c) => c.name === name);
  return matches.length > 0
    ? matches.sort((a, b) => a.id - b.id)[0]
    : null;
};

const ensureExpenseCategory = async (name: string) => {
  const categories = (await getExpenseCategories()) as {
    id: number;
    name: string;
  }[];
  const existing = pickCategoryByName(categories, name);
  if (existing) return existing;
  const created = await createExpenseCategory(name, null);
  return { id: created.id, name: created.name };
};

export async function createHourlyWageExpense(
  amount: number,
  date: string,
  description: string,
  shiftId: number,
  kind?: HourlyWageKind
): Promise<
  | {
      ok: true;
      expense: { id: number; amount: number; description: string; date: string };
    }
  | { ok: false; error: string }
> {
  try {
    if (amount <= 0) {
      return { ok: false, error: "Сума має бути більше нуля" };
    }
    const category = await ensureExpenseCategory(
      categoryNameForHourlyWageKind(kind)
    );
    const created = await createExpense(category.id, amount, description, date);
    revalidatePath(`/shifts/${shiftId}`);
    revalidatePath("/shifts");
    revalidatePath("/expenses");
    return {
      ok: true,
      expense: {
        id: Number(created.id),
        amount: Number(created.amount ?? amount),
        description: created.description ?? description,
        date: created.date ?? date,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Помилка при збереженні";
    return { ok: false, error: message };
  }
}

export async function updateHourlyWageExpenseComment(
  expenseId: number,
  shiftId: number,
  comment: string,
  amount?: number
): Promise<
  | {
      ok: true;
      expense: { id: number; amount: number; description: string; date: string };
    }
  | { ok: false; error: string }
> {
  try {
    if (!expenseId || !shiftId) {
      return { ok: false, error: "Некоректні дані витрати" };
    }

    const supabase = await createServerClient();
    const categories = (await getExpenseCategories()) as {
      id: number;
      name: string;
    }[];
    const allowedCategoryIds = SHIFT_WAGE_EXPENSE_CATEGORY_NAMES.map((name) =>
      pickCategoryByName(categories, name)
    )
      .filter((c): c is { id: number; name: string } => c != null)
      .map((c) => c.id);

    if (allowedCategoryIds.length === 0) {
      return { ok: false, error: "Категорії витрат зміни не знайдено" };
    }

    const { data: existing, error: existingError } = await supabase
      .from("expenses")
      .select("id, amount, description, date, category_id")
      .eq("id", expenseId)
      .in("category_id", allowedCategoryIds)
      .maybeSingle();

    if (existingError) {
      return { ok: false, error: existingError.message };
    }
    if (!existing || !isHourlyWageDescriptionForShift(existing.description ?? "", shiftId)) {
      return { ok: false, error: "Витрату цієї зміни не знайдено" };
    }

    const parsed = parseShiftHourlyWageDescription(existing.description ?? "", shiftId);
    const description = buildShiftHourlyWageDescription(
      shiftId,
      parsed.kind,
      comment
    );
    const nextAmount =
      amount === undefined ? Number(existing.amount ?? 0) : amount;

    if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
      return { ok: false, error: "Сума має бути більше нуля" };
    }

    const { data, error } = await supabase
      .from("expenses")
      .update({ description, amount: nextAmount })
      .eq("id", expenseId)
      .select("id, amount, description, date")
      .single();

    if (error || !data) {
      console.error("Error updating hourly wage comment:", error);
      return { ok: false, error: error?.message ?? "Не вдалося оновити коментар" };
    }

    revalidatePath(`/shifts/${shiftId}`);
    revalidatePath("/shifts");
    revalidatePath("/expenses");

    return {
      ok: true,
      expense: {
        id: Number(data.id),
        amount: Number(data.amount ?? existing.amount ?? 0),
        description: data.description ?? description,
        date: data.date ?? existing.date,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Помилка при збереженні";
    return { ok: false, error: message };
  }
}

export async function getHourlyWageExpensesForShift(
  shiftId: number
): Promise<Array<{ id: number; amount: number; description: string; date: string }>> {
  try {
    const supabase = await createServerClient();
    const categories = (await getExpenseCategories()) as {
      id: number;
      name: string;
    }[];
    const categoryIds = SHIFT_WAGE_EXPENSE_CATEGORY_NAMES.map((name) =>
      pickCategoryByName(categories, name)
    )
      .filter((c): c is { id: number; name: string } => c != null)
      .map((c) => c.id);

    if (categoryIds.length === 0) return [];

    const { data, error } = await supabase
      .from("expenses")
      .select("id, amount, description, date")
      .in("category_id", categoryIds)
      .ilike("description", `%Зміна #${shiftId}%`)
      .order("date", { ascending: false });

    if (error) {
      console.error("Error fetching hourly wage expenses for shift:", error);
      return [];
    }

    return (data ?? []).map((row) => ({
      id: row.id,
      amount: Number(row.amount ?? 0),
      description: row.description ?? "",
      date: row.date,
    }));
  } catch (error) {
    console.error("Failed to fetch hourly wage expenses for shift:", error);
    return [];
  }
}

export async function getShiftLoadingRates(): Promise<ShiftLoadingRates> {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from("settings")
      .select("loading_count_rate_uah, product_loading_rate_uah")
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("Error fetching shift loading rates:", error);
      return { ...DEFAULT_SHIFT_LOADING_RATES };
    }

    return parseShiftLoadingRates(data);
  } catch (error) {
    console.error("Failed to fetch shift loading rates:", error);
    return { ...DEFAULT_SHIFT_LOADING_RATES };
  }
}

export async function updateShiftLoadingRates(
  rates: ShiftLoadingRates
): Promise<{ ok: true; rates: ShiftLoadingRates } | { ok: false; error: string }> {
  try {
    const loadingCountRateUah = Number(rates.loadingCountRateUah);
    const productLoadingRateUah = Number(rates.productLoadingRateUah);

    if (
      !Number.isFinite(loadingCountRateUah) ||
      loadingCountRateUah < 0 ||
      !Number.isFinite(productLoadingRateUah) ||
      productLoadingRateUah < 0
    ) {
      return { ok: false, error: "Ставки мають бути невід’ємними числами" };
    }

    const nextRates: ShiftLoadingRates = {
      loadingCountRateUah: Math.round(loadingCountRateUah * 100) / 100,
      productLoadingRateUah: Math.round(productLoadingRateUah * 100) / 100,
    };

    const supabase = await createServerClient();
    const { data: existing, error: existingError } = await supabase
      .from("settings")
      .select("id")
      .limit(1)
      .maybeSingle();

    if (existingError) {
      return { ok: false, error: existingError.message };
    }

    const payload = {
      loading_count_rate_uah: nextRates.loadingCountRateUah,
      product_loading_rate_uah: nextRates.productLoadingRateUah,
    };

    if (existing?.id) {
      const { error } = await supabase
        .from("settings")
        .update(payload)
        .eq("id", existing.id);
      if (error) {
        return { ok: false, error: error.message };
      }
    } else {
      const { error } = await supabase.from("settings").insert(payload);
      if (error) {
        return { ok: false, error: error.message };
      }
    }

    return { ok: true, rates: nextRates };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Помилка при збереженні ставок";
    return { ok: false, error: message };
  }
}

export type RawRepaymentItem = {
  id: number;
  date: string;
  amount: number;
  description: string;
  vehicle_id: string | null;
  vehicle_name: string | null;
};

export async function getRawRepayments(
  dateFrom?: string,
  dateTo?: string
): Promise<RawRepaymentItem[]> {
  try {
    const supabase = await createServerClient();
    const categories = await getExpenseCategories();
    const rawMatches = (categories as { id: number; name: string }[]).filter(
      (c) => c.name === RAW_REPAYMENT_CATEGORY_NAME
    );
    const category = rawMatches.length > 0
      ? rawMatches.sort((a, b) => a.id - b.id)[0]
      : null;
    if (!category) return [];

    let query = supabase
      .from("expenses")
      .select("id, date, amount, description, vehicle_id, vehicle:vehicles(name)")
      .eq("category_id", category.id)
      .order("date", { ascending: false });

    if (dateFrom) query = query.gte("date", `${dateFrom}T00:00:00.000Z`);
    if (dateTo) query = query.lte("date", `${dateTo}T23:59:59.999Z`);

    const { data, error } = await query;
    if (error) {
      console.error("Error fetching raw repayments:", error);
      return [];
    }
    return (data ?? []).map((row) => {
      const vehicleJoin = row.vehicle as
        | { name: string }
        | { name: string }[]
        | null
        | undefined;
      const vehicleName = Array.isArray(vehicleJoin)
        ? (vehicleJoin[0]?.name ?? null)
        : (vehicleJoin?.name ?? null);
      return {
        id: row.id,
        date: row.date,
        amount: Number(row.amount ?? 0),
        description: row.description ?? "",
        vehicle_id: (row.vehicle_id as string | null) ?? null,
        vehicle_name: vehicleName,
      };
    });
  } catch {
    return [];
  }
}

export async function getRawRepaymentsSum(
  dateFrom?: string,
  dateTo?: string
): Promise<number> {
  const list = await getRawRepayments(dateFrom, dateTo);
  return list.reduce((sum, row) => sum + row.amount, 0);
}

export async function updateRawRepayment(
  id: number,
  date: string,
  amount: number,
  comment?: string,
  vehicleId?: string | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (!date || amount <= 0) {
      return { ok: false, error: "Вкажіть дату та суму більше нуля" };
    }
    const supabase = await createServerClient();
    const dateValue = new Date(date).toISOString();
    const { error } = await supabase
      .from("expenses")
      .update({
        date: dateValue,
        amount,
        description: comment?.trim() ?? "",
        vehicle_id: vehicleId?.trim() || null,
      })
      .eq("id", id);
    if (error) {
      console.error("Error updating raw repayment:", error);
      throw error;
    }
    revalidatePath("/expenses");
    revalidatePath("/trips");
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Помилка при оновленні";
    return { ok: false, error: message };
  }
}

export async function deleteExpense(id: number) {
  try {
    const supabase = await createServerClient();

    const { data: existing } = await supabase
      .from("expenses")
      .select("keepin_payment_id")
      .eq("id", id)
      .maybeSingle();

    const { error } = await supabase.from("expenses").delete().eq("id", id);

    if (error) {
      console.error("Error deleting expense:", error);
      throw error;
    }

    const keepinPaymentId = (existing as { keepin_payment_id?: number | null } | null)
      ?.keepin_payment_id;
    if (keepinPaymentId != null) {
      try {
        await syncVehicleRepaymentExpenseDeleteToKeepin(keepinPaymentId);
      } catch (crmError) {
        console.error("KeepinCRM expense delete:", crmError);
      }
    }

    revalidatePath("/expenses");
    revalidatePath("/trips");
    return true;
  } catch (error) {
    console.error("Error in deleteExpense:", error);
    throw error;
  }
}

export async function updateExpense(
  id: number,
  category_id: number,
  amount: number,
  description: string
) {
  try {
    if (!id || !category_id || amount <= 0) {
      throw new Error("Некоректні дані для оновлення витрати");
    }

    const supabase = await createServerClient();

    // Перевіряємо існування категорії
    const { data: category, error: categoryError } = await supabase
      .from("expense_categories")
      .select("id")
      .eq("id", category_id)
      .single();

    if (categoryError || !category) {
      throw new Error("Категорія витрат не знайдена");
    }

    const { data, error } = await supabase
      .from("expenses")
      .update({
        category_id,
        amount,
        description: description?.trim() || "",
      })
      .eq("id", id)
      .select(
        `
        *,
        category:expense_categories(*)
      `
      )
      .single();

    if (error) {
      console.error("Error updating expense:", error);
      throw error;
    }

    return data;
  } catch (error) {
    console.error("Error in updateExpense:", error);
    throw error;
  }
}

export async function updateEmployee(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const id = Number(formData.get("id"));
    const name = formData.get("name") as string;
    const position = formData.get("position") as string;
    const isManager = formData.get("is_manager") === "true";
    const salaryRaw = formData.get("salary") as string;
    const salary =
      salaryRaw === "" || salaryRaw == null ? null : Number(salaryRaw);

    if (!id || !name) {
      return {
        success: false,
        error: "Необхідно вказати ID та ім'я працівника",
      };
    }

    if (isManager) {
      if (salary == null || Number.isNaN(salary) || salary < 0) {
        return {
          success: false,
          error: "Для керівника необхідно вказати оклад",
        };
      }
    }

    const { data, error } = await supabase
      .from("employees")
      .update({
        name,
        position: position || null,
        is_manager: isManager,
        salary: isManager ? salary : null,
      })
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error("Error updating employee:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (error) {
    console.error("Error in updateEmployee:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні працівника",
    };
  }
}

// Оновлення задачі
export async function updateTask(
  taskId: number,
  data: {
    title: string;
    description: string | null;
    priority: "low" | "medium" | "high";
    due_date: string | null;
    status: "pending" | "completed";
  }
) {
  try {
    console.log("Updating task:", { taskId, data });
    const supabase = await createServerClient();

    // Спочатку отримаємо поточну задачу
    const { data: currentTask, error: fetchError } = await supabase
      .from("tasks")
      .select("*")
      .eq("id", taskId)
      .single();

    if (fetchError) {
      console.error("Error fetching task:", fetchError);
      return { success: false, error: fetchError.message };
    }

    console.log("Current task data:", currentTask);

    const updateData = {
      title: data.title,
      description: data.description,
      priority: data.priority,
      due_date: data.due_date,
      status: data.status,
      completed_at:
        data.status === "completed" ? new Date().toISOString() : null,
    };
    console.log("Update data:", updateData);

    const { error } = await supabase
      .from("tasks")
      .update(updateData)
      .eq("id", taskId);

    if (error) {
      console.error("Error updating task:", error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (error) {
    console.error("Error in updateTask:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні задачі",
    };
  }
}

// Отримання списку постачальників
export async function getSuppliers(): Promise<Supplier[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("suppliers")
      .select("*")
      .order("name");

    if (error) {
      console.error("Error fetching suppliers:", error);
      return [];
    }

    return data as Supplier[];
  } catch (error) {
    console.error("Error in getSuppliers:", error);
    return [];
  }
}

// Створення постачальника
export async function createSupplier(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const name = formData.get("name") as string;
    const phone = formData.get("phone") as string;
    const notes = formData.get("notes") as string;

    if (!name) {
      return {
        success: false,
        error: "Назва постачальника обов'язкова",
      };
    }

    const { data, error } = await supabase
      .from("suppliers")
      .insert({
        name,
        phone: phone || null,
        notes: notes || null,
      })
      .select()
      .single();

    if (error) {
      console.error("Error creating supplier:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (error) {
    console.error("Error in createSupplier:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні постачальника",
    };
  }
}

// Оновлення постачальника
export async function updateSupplier(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const id = Number(formData.get("id"));
    const name = formData.get("name") as string;
    const phone = formData.get("phone") as string;
    const notes = formData.get("notes") as string;

    if (!id || !name) {
      return {
        success: false,
        error: "Необхідно вказати ID та назву постачальника",
      };
    }

    const { data, error } = await supabase
      .from("suppliers")
      .update({
        name,
        phone: phone || null,
        notes: notes || null,
      })
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error("Error updating supplier:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (error) {
    console.error("Error in updateSupplier:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні постачальника",
    };
  }
}

// Видалення постачальника
export async function deleteSupplier(supplierId: number) {
  try {
    const supabase = await createServerClient();

    if (!supplierId) {
      return { success: false, error: "Необхідно вказати ID постачальника" };
    }

    const { error } = await supabase
      .from("suppliers")
      .delete()
      .eq("id", supplierId);

    if (error) {
      console.error("Error deleting supplier:", error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (error) {
    console.error("Error in deleteSupplier:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні постачальника",
    };
  }
}

// Масове додавання постачальників
export async function createSuppliersBatch(
  suppliers: Array<{
    name: string;
    phone?: string | null;
    notes?: string | null;
  }>
) {
  try {
    const supabase = await createServerClient();

    if (!suppliers || suppliers.length === 0) {
      return {
        success: false,
        error: "Список постачальників не може бути порожнім",
      };
    }

    // Валідація та очищення даних
    const validSuppliers = suppliers
      .map((supplier) => ({
        name: (supplier.name || "").trim(),
        phone: supplier.phone ? supplier.phone.trim() || null : null,
        notes: supplier.notes ? supplier.notes.trim() || null : null,
      }))
      .filter((supplier) => supplier.name.length > 0);

    if (validSuppliers.length === 0) {
      return {
        success: false,
        error: "Немає валідних постачальників для додавання",
      };
    }

    const { data, error } = await supabase
      .from("suppliers")
      .insert(validSuppliers)
      .select();

    if (error) {
      console.error("Error creating suppliers batch:", error);
      return { success: false, error: error.message };
    }

    return {
      success: true,
      data,
      created: data.length,
      total: suppliers.length,
    };
  } catch (error) {
    console.error("Error in createSuppliersBatch:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при масовому додаванні постачальників",
    };
  }
}

// Отримання складів
export async function getWarehouses(): Promise<Warehouse[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("warehouses")
      .select("*")
      .order("name");

    if (error) {
      console.error("Error fetching warehouses:", error);
      return [];
    }

    return data as Warehouse[];
  } catch (error) {
    console.error("Error in getWarehouses:", error);
    return [];
  }
}

export async function getSupplierDeliveries(): Promise<SupplierDelivery[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("supplier_deliveries")
      .select(
        `
        *,
        supplier:suppliers(*),
        product:products!supplier_deliveries_product_id_fkey(*, category:product_categories(*)),
        material_product:products!supplier_deliveries_material_product_id_fkey(*, category:product_categories(*)),
        warehouse:warehouses(*),
        created_by_access:mini_app_accesses(display_name)
      `
      )
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching supplier deliveries:", error);
      return [];
    }

    return data as SupplierDelivery[];
  } catch (error) {
    console.error("Error in getSupplierDeliveries:", error);
    return [];
  }
}

export async function getPackingBagPurchases() {
  return loadPackingBagPurchases();
}

export async function getSupplierAdvanceTransactions(): Promise<SupplierAdvanceTransaction[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("supplier_advance_transactions")
      .select("*, supplier:suppliers(*)")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching supplier advance transactions:", error);
      return [];
    }

    return data as SupplierAdvanceTransaction[];
  } catch (error) {
    console.error("Error in getSupplierAdvanceTransactions:", error);
    return [];
  }
}

type SupabaseServerClient = Awaited<ReturnType<typeof createServerClient>>;

/** UTC calendar day YYYY-MM-DD (matches rows stored as …T12:00:00.000Z from the form). */
function utcCalendarDayFromIso(isoTimestamptz: string): string {
  const d = new Date(isoTimestamptz);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function endOfUtcCalendarDayIso(ymd: string): string {
  const day = ymd.trim().slice(0, 10);
  return new Date(`${day}T23:59:59.999Z`).toISOString();
}

function supplierDeliveryYmdFromFormOrRow(
  formDeliveryDate: FormDataEntryValue | null | undefined,
  rowCreatedAt: string | undefined,
): string {
  if (formDeliveryDate !== null && formDeliveryDate !== undefined) {
    const raw = String(formDeliveryDate).trim();
    if (raw.length >= 10) return raw.slice(0, 10);
  }
  if (rowCreatedAt) return utcCalendarDayFromIso(rowCreatedAt);
  return utcCalendarDayFromIso(new Date().toISOString());
}

/** Other deliveries that occur strictly before this one in (calendar day, then id) order. */
function isChronologicallyPriorSupplierDelivery(
  other: { id: number; created_at: string },
  deliveryYmd: string,
  currentDeliveryId: number,
): boolean {
  const otherYmd = utcCalendarDayFromIso(other.created_at);
  if (otherYmd < deliveryYmd) return true;
  if (otherYmd > deliveryYmd) return false;
  return Number(other.id) < Number(currentDeliveryId);
}

async function syncSupplierAdvanceFromLedger(
  supabase: SupabaseServerClient,
  supplierId: number,
) {
  const { data: txs } = await supabase
    .from("supplier_advance_transactions")
    .select("amount")
    .eq("supplier_id", supplierId);
  const advancesSum = (txs ?? []).reduce(
    (s, r) => s + Number(r.amount ?? 0),
    0,
  );
  const { data: dels } = await supabase
    .from("supplier_deliveries")
    .select("advance_used")
    .eq("supplier_id", supplierId);
  const usedSum = (dels ?? []).reduce(
    (s, r) => s + Number(r.advance_used ?? 0),
    0,
  );
  const advance = Math.max(
    0,
    Math.round((advancesSum - usedSum) * 100) / 100,
  );
  const { error } = await supabase
    .from("suppliers")
    .update({ advance })
    .eq("id", supplierId);
  if (error) {
    console.error("Error syncing supplier advance from ledger:", error);
  }
}

export async function createSupplierDelivery(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const supplierId = Number(formData.get("supplier_id"));
    const productId = Number(formData.get("product_id"));
    const warehouseId = Number(formData.get("warehouse_id"));
    const quantity = Number(formData.get("quantity"));
    const pricePerUnitRaw = formData.get("price_per_unit");
    const pricePerUnit =
      pricePerUnitRaw !== null &&
      pricePerUnitRaw !== undefined &&
      String(pricePerUnitRaw).trim() !== ""
        ? Math.round(Number(pricePerUnitRaw) * 100) / 100
        : null;
    const deliveryDate = formData.get("delivery_date") as string;
    const materialProductIdRaw = formData.get("material_product_id");
    const materialProductId =
      materialProductIdRaw !== null &&
      materialProductIdRaw !== undefined &&
      String(materialProductIdRaw).trim() !== ""
        ? Number(materialProductIdRaw)
        : null;
    const materialQuantityRaw = formData.get("material_quantity");
    const materialQuantity =
      materialQuantityRaw !== null &&
      materialQuantityRaw !== undefined &&
      String(materialQuantityRaw).trim() !== ""
        ? Number(materialQuantityRaw)
        : null;
    const actualPaid = parseOptionalAmount(formData.get("actual_paid"));

    if (!supplierId || !productId || !warehouseId || !quantity) {
      return {
        success: false,
        error: "Необхідно заповнити всі обов'язкові поля",
      };
    }

    if (quantity <= 0) {
      return {
        success: false,
        error: "Кількість повинна бути більше нуля",
      };
    }

    if (
      materialQuantity !== null &&
      (materialQuantity < 0 || (materialProductId === null || materialProductId === 0))
    ) {
      return {
        success: false,
        error: "При вказанні кількості матеріалів оберіть товар з категорії «Матеріали»",
      };
    }

    const insertPayload: Record<string, unknown> = {
      supplier_id: supplierId,
      product_id: productId,
      warehouse_id: warehouseId,
      quantity: quantity,
      price_per_unit: pricePerUnit,
      actual_paid: actualPaid,
      created_at: new Date().toISOString(),
    };
    if (deliveryDate) {
      insertPayload.created_at = new Date(
        deliveryDate + "T12:00:00.000Z"
      ).toISOString();
    }
    if (materialProductId != null && materialQuantity != null && materialQuantity > 0) {
      insertPayload.material_product_id = materialProductId;
      insertPayload.material_quantity = materialQuantity;
    }

    const { data, error } = await supabase
      .from("supplier_deliveries")
      .insert(insertPayload)
      .select(
        `
        *,
        supplier:suppliers(*),
        product:products!supplier_deliveries_product_id_fkey(*, category:product_categories(*)),
        material_product:products!supplier_deliveries_material_product_id_fkey(*, category:product_categories(*)),
        warehouse:warehouses(*)
      `
      )
      .single();

    if (error) {
      console.error("Error creating supplier delivery:", error);
      return { success: false, error: error.message };
    }

    const materialQty = Number(materialQuantity ?? 0);
    const materialPid = materialProductId ?? 0;
    if (materialQty > 0 && materialPid) {
      const { error: txError } = await supabase.from("inventory_transactions").insert({
        product_id: materialPid,
        quantity: materialQty,
        transaction_type: "shipment",
        reference_id: data?.id ?? null,
        warehouse_id: warehouseId,
        notes: `Видача матеріалів постачальнику (поставка #${data?.id ?? ""})`,
      });
      if (txError) {
        console.error("Error creating material shipment transaction:", txError);
        return {
          success: false,
          error: "Не вдалося списати матеріали зі складу. Транзакцію не створено.",
        };
      }

      const balanceDelta = materialQty - quantity;
      const { data: supplierRow } = await supabase
        .from("suppliers")
        .select("materials_balance")
        .eq("id", supplierId)
        .single();
      const currentBalance = Number(supplierRow?.materials_balance ?? 0);
      const { error: balanceError } = await supabase
        .from("suppliers")
        .update({ materials_balance: currentBalance + balanceDelta })
        .eq("id", supplierId);
      if (balanceError) {
        console.error("Error updating supplier materials balance:", balanceError);
        return {
          success: false,
          error: "Не вдалося оновити баланс матеріалів постачальника.",
        };
      }
    }

    const purchaseAmount = resolveSupplierDeliveryPayableAmount({
      quantity: Number(quantity),
      pricePerUnit,
      actualPaid,
    });
    if (purchaseAmount > 0 && data?.id) {
      const deliveryYmd = supplierDeliveryYmdFromFormOrRow(
        deliveryDate,
        (data as { created_at?: string }).created_at,
      );
      const advanceCutoffIso = endOfUtcCalendarDayIso(deliveryYmd);
      const { data: advances } = await supabase
        .from("supplier_advance_transactions")
        .select("amount")
        .eq("supplier_id", supplierId)
        .lte("created_at", advanceCutoffIso);
      const advancesSum = (advances ?? []).reduce(
        (s, r) => s + Number(r.amount ?? 0),
        0,
      );
      const { data: allDeliveriesForPool } = await supabase
        .from("supplier_deliveries")
        .select("advance_used, created_at, id")
        .eq("supplier_id", supplierId);
      const advanceUsedSum = (allDeliveriesForPool ?? [])
        .filter((d) =>
          isChronologicallyPriorSupplierDelivery(
            d,
            deliveryYmd,
            data.id as number,
          ),
        )
        .reduce((s, r) => s + Number(r.advance_used ?? 0), 0);
      const availableAdvance = Math.max(
        0,
        Math.round((advancesSum - advanceUsedSum) * 100) / 100,
      );
      const deduct = Math.min(purchaseAmount, availableAdvance);
      const deductRounded = Math.round(deduct * 100) / 100;

      await supabase
        .from("supplier_deliveries")
        .update({ advance_used: deductRounded })
        .eq("id", data.id);

      await syncSupplierAdvanceFromLedger(supabase, supplierId);
    }

    if (data?.id && purchaseAmount > 0) {
      const deliveryYmd = supplierDeliveryYmdFromFormOrRow(
        deliveryDate,
        (data as { created_at?: string }).created_at,
      );
      try {
        const paymentId = await syncSupplierDeliveryExpenseToKeepin({
          deliveryId: data.id as number,
          amount: purchaseAmount,
          atYmd: deliveryYmd,
          supplierName:
            (data as { supplier?: { name?: string } }).supplier?.name ?? "",
          productName:
            (data as { product?: { name?: string } }).product?.name ?? "",
          quantity: Number(quantity),
        });
        if (paymentId != null) {
          const { error: crmLinkError } = await supabase
            .from("supplier_deliveries")
            .update({ keepin_payment_id: paymentId })
            .eq("id", data.id);
          if (crmLinkError) {
            console.error("keepin_payment_id update:", crmLinkError);
          }
        }
      } catch (crmError) {
        console.error("KeepinCRM supplier delivery expense:", crmError);
        return {
          success: false,
          error:
            crmError instanceof Error
              ? `Транзакцію збережено (#${data.id}), але витрату в KeepinCRM не проведено: ${crmError.message}`
              : `Транзакцію збережено (#${data.id}), але витрату в KeepinCRM не проведено`,
        };
      }
    }

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true, data };
  } catch (error) {
    console.error("Error in createSupplierDelivery:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні транзакції",
    };
  }
}

export async function addSupplierAdvance(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const supplierId = Number(formData.get("supplier_id"));
    const advanceAmount = Number(formData.get("advance"));

    if (!supplierId) {
      return {
        success: false,
        error: "Оберіть постачальника",
      };
    }

    if (!advanceAmount || advanceAmount <= 0) {
      return {
        success: false,
        error: "Введіть коректну суму авансу",
      };
    }

    const deliveryDate = formData.get("delivery_date") as string;
    const createdAt = deliveryDate
      ? new Date(deliveryDate + "T12:00:00.000Z").toISOString()
      : new Date().toISOString();

    const { error: insertError } = await supabase
      .from("supplier_advance_transactions")
      .insert({
        supplier_id: supplierId,
        amount: advanceAmount,
        created_at: createdAt,
      });

    if (insertError) {
      console.error("Error inserting supplier advance transaction:", insertError);
      return { success: false, error: insertError.message };
    }

    await syncSupplierAdvanceFromLedger(supabase, supplierId);

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true };
  } catch (error) {
    console.error("Error in addSupplierAdvance:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при додаванні авансу",
    };
  }
}

export async function updateSupplierAdvanceAmount(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const supplierId = Number(formData.get("supplier_id"));
    const targetAdvance = Number(formData.get("advance"));

    if (!supplierId) {
      return {
        success: false,
        error: "Оберіть постачальника",
      };
    }
    if (!Number.isFinite(targetAdvance) || targetAdvance < 0) {
      return {
        success: false,
        error: "Введіть коректну суму авансу",
      };
    }

    const { data: supplierRow, error: supplierError } = await supabase
      .from("suppliers")
      .select("advance")
      .eq("id", supplierId)
      .single();

    if (supplierError) {
      console.error("Error fetching supplier before advance update:", supplierError);
      return { success: false, error: supplierError.message };
    }

    const currentAdvance = Number(supplierRow?.advance ?? 0);
    const normalizedTargetAdvance = Math.round(targetAdvance * 100) / 100;
    const delta = Math.round((normalizedTargetAdvance - currentAdvance) * 100) / 100;

    if (delta === 0) {
      return { success: true };
    }

    const deliveryDate = formData.get("delivery_date") as string;
    const createdAt = deliveryDate
      ? new Date(deliveryDate + "T12:00:00.000Z").toISOString()
      : new Date().toISOString();

    const { error: insertError } = await supabase
      .from("supplier_advance_transactions")
      .insert({
        supplier_id: supplierId,
        amount: delta,
        created_at: createdAt,
      });

    if (insertError) {
      console.error("Error inserting supplier advance update transaction:", insertError);
      return { success: false, error: insertError.message };
    }

    await syncSupplierAdvanceFromLedger(supabase, supplierId);

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true };
  } catch (error) {
    console.error("Error in updateSupplierAdvanceAmount:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні авансу",
    };
  }
}

export async function updateSupplierMaterialsBalanceAmount(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const supplierId = Number(formData.get("supplier_id"));
    const targetBalance = Number(formData.get("materials_balance"));

    if (!supplierId) {
      return {
        success: false,
        error: "Оберіть постачальника",
      };
    }
    if (!Number.isFinite(targetBalance)) {
      return {
        success: false,
        error: "Введіть коректний баланс матеріалів",
      };
    }

    const normalizedTargetBalance = Math.round(targetBalance * 100) / 100;

    const { error: updateError } = await supabase
      .from("suppliers")
      .update({ materials_balance: normalizedTargetBalance })
      .eq("id", supplierId);

    if (updateError) {
      console.error("Error updating supplier materials balance amount:", updateError);
      return { success: false, error: updateError.message };
    }

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true };
  } catch (error) {
    console.error("Error in updateSupplierMaterialsBalanceAmount:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні балансу матеріалів",
    };
  }
}

export async function deleteSupplierAdvanceTransaction(advanceId: number) {
  try {
    const supabase = await createServerClient();

    if (!advanceId) {
      return { success: false, error: "Необхідно вказати ID операції авансу" };
    }

    const { data: advanceRow, error: getError } = await supabase
      .from("supplier_advance_transactions")
      .select("supplier_id")
      .eq("id", advanceId)
      .single();

    if (getError || !advanceRow) {
      return { success: false, error: "Операцію авансу не знайдено" };
    }

    const supplierId = advanceRow.supplier_id;

    const { error: deleteError } = await supabase
      .from("supplier_advance_transactions")
      .delete()
      .eq("id", advanceId);

    if (deleteError) {
      console.error("Error deleting advance transaction:", deleteError);
      return { success: false, error: deleteError.message };
    }

    await syncSupplierAdvanceFromLedger(supabase, supplierId);

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true };
  } catch (error) {
    console.error("Error in deleteSupplierAdvanceTransaction:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні авансу",
    };
  }
}

export async function updateSupplierAdvanceTransaction(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const advanceId = Number(formData.get("advance_id"));
    const supplierId = Number(formData.get("supplier_id"));
    const amount = Math.round(Number(formData.get("amount")) * 100) / 100;
    const dateRaw = formData.get("date") as string;
    const createdAt =
      dateRaw && dateRaw.trim().length >= 10
        ? new Date(dateRaw.trim().slice(0, 10) + "T12:00:00.000Z").toISOString()
        : new Date().toISOString();

    if (!advanceId || !supplierId) {
      return {
        success: false,
        error: "Необхідно вказати ID та постачальника",
      };
    }

    if (!amount || amount <= 0) {
      return {
        success: false,
        error: "Введіть коректну суму авансу",
      };
    }

    const { data: currentAdvance, error: getError } = await supabase
      .from("supplier_advance_transactions")
      .select("supplier_id, amount")
      .eq("id", advanceId)
      .single();

    if (getError || !currentAdvance) {
      return { success: false, error: "Операцію авансу не знайдено" };
    }

    const oldSupplierId = currentAdvance.supplier_id;
    const oldAmount = Math.round(Number(currentAdvance.amount) * 100) / 100;

    const { error: updateError } = await supabase
      .from("supplier_advance_transactions")
      .update({
        supplier_id: supplierId,
        amount,
        created_at: createdAt,
      })
      .eq("id", advanceId);

    if (updateError) {
      console.error("Error updating advance transaction:", updateError);
      return { success: false, error: updateError.message };
    }

    if (oldSupplierId !== supplierId) {
      await syncSupplierAdvanceFromLedger(supabase, oldSupplierId);
    }
    await syncSupplierAdvanceFromLedger(supabase, supplierId);

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true };
  } catch (error) {
    console.error("Error in updateSupplierAdvanceTransaction:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні авансу",
    };
  }
}

export async function updateSupplierDelivery(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const deliveryId = Number(formData.get("delivery_id"));
    const supplierId = Number(formData.get("supplier_id"));
    const productId = Number(formData.get("product_id"));
    const warehouseId = Number(formData.get("warehouse_id"));
    const quantity = Number(formData.get("quantity"));
    const pricePerUnitRaw = formData.get("price_per_unit");
    const pricePerUnit =
      pricePerUnitRaw !== null &&
      pricePerUnitRaw !== undefined &&
      String(pricePerUnitRaw).trim() !== ""
        ? Math.round(Number(pricePerUnitRaw) * 100) / 100
        : null;
    const deliveryDateRaw = formData.get("delivery_date");
    const deliveryDate =
      typeof deliveryDateRaw === "string" && deliveryDateRaw.trim().length >= 10
        ? deliveryDateRaw.trim().slice(0, 10)
        : null;
    const materialProductIdRaw = formData.get("material_product_id");
    const materialProductId =
      materialProductIdRaw !== null &&
      materialProductIdRaw !== undefined &&
      String(materialProductIdRaw).trim() !== ""
        ? Number(materialProductIdRaw)
        : null;
    const materialQuantityRaw = formData.get("material_quantity");
    const materialQuantity =
      materialQuantityRaw !== null &&
      materialQuantityRaw !== undefined &&
      String(materialQuantityRaw).trim() !== ""
        ? Math.round(Number(materialQuantityRaw) * 100) / 100
        : null;
    const actualPaid = parseOptionalAmount(formData.get("actual_paid"));

    if (!deliveryId || !supplierId || !productId || !warehouseId || !quantity) {
      return {
        success: false,
        error: "Необхідно заповнити всі обов'язкові поля",
      };
    }

    if (quantity <= 0) {
      return {
        success: false,
        error: "Кількість повинна бути більше нуля",
      };
    }

    const { data: currentDelivery, error: getError } = await supabase
      .from("supplier_deliveries")
      .select(
        "supplier_id, quantity, product_id, warehouse_id, material_product_id, material_quantity, price_per_unit, advance_used, created_at, keepin_payment_id",
      )
      .eq("id", deliveryId)
      .single();

    if (getError || !currentDelivery) {
      return {
        success: false,
        error: "Транзакцію не знайдено",
      };
    }

    const existingKeepinPaymentId = (currentDelivery as { keepin_payment_id?: number | null })
      .keepin_payment_id;

    const rowPrice = (currentDelivery as { price_per_unit?: unknown }).price_per_unit;
    const resolvedPricePerUnit =
      pricePerUnit ??
      (rowPrice != null && String(rowPrice).trim() !== ""
        ? Math.round(Number(rowPrice) * 100) / 100
        : null);

    const createdAt = deliveryDate
      ? new Date(deliveryDate + "T12:00:00.000Z").toISOString()
      : undefined;

    const updateData: Record<string, unknown> = {
      supplier_id: supplierId,
      product_id: productId,
      warehouse_id: warehouseId,
      quantity: quantity,
      price_per_unit: resolvedPricePerUnit,
      actual_paid: actualPaid,
      material_product_id: materialProductId ?? null,
      material_quantity: materialQuantity ?? null,
    };
    if (createdAt !== undefined) {
      updateData.created_at = createdAt;
    }

    const { data, error } = await supabase
      .from("supplier_deliveries")
      .update(updateData)
      .eq("id", deliveryId)
      .select(
        `
        *,
        supplier:suppliers(*),
        product:products!supplier_deliveries_product_id_fkey(*, category:product_categories(*)),
        material_product:products!supplier_deliveries_material_product_id_fkey(*, category:product_categories(*)),
        warehouse:warehouses(*)
      `
      )
      .single();

    if (error) {
      console.error("Error updating supplier delivery:", error);
      return { success: false, error: error.message };
    }

    const { data: inventoryTransaction } = await supabase
      .from("inventory_transactions")
      .select("id")
      .eq("transaction_type", "income")
      .eq("reference_id", deliveryId)
      .single();

    if (inventoryTransaction) {
      const oldQuantity = Number(currentDelivery.quantity);
      const newQuantity = Number(quantity);
      const quantityDiff = newQuantity - oldQuantity;

      const warehouseChanged = currentDelivery.warehouse_id !== warehouseId;
      const productChanged = currentDelivery.product_id !== productId;

      if (warehouseChanged || productChanged) {
        if (currentDelivery.warehouse_id && currentDelivery.product_id) {
          const { data: oldInventory } = await supabase
            .from("warehouse_inventory")
            .select("quantity")
            .eq("warehouse_id", currentDelivery.warehouse_id)
            .eq("product_id", currentDelivery.product_id)
            .single();

          if (oldInventory) {
            const updatedOldQuantity = Math.max(0, Number(oldInventory.quantity) - oldQuantity);
            await supabase
              .from("warehouse_inventory")
              .update({
                quantity: updatedOldQuantity,
                updated_at: new Date().toISOString(),
              })
              .eq("warehouse_id", currentDelivery.warehouse_id)
              .eq("product_id", currentDelivery.product_id);
          }
        }

        const { data: newInventory } = await supabase
          .from("warehouse_inventory")
          .select("quantity")
          .eq("warehouse_id", warehouseId)
          .eq("product_id", productId)
          .single();

        if (newInventory) {
          const updatedNewQuantity = Number(newInventory.quantity) + newQuantity;
          await supabase
            .from("warehouse_inventory")
            .update({
              quantity: updatedNewQuantity,
              updated_at: new Date().toISOString(),
            })
            .eq("warehouse_id", warehouseId)
            .eq("product_id", productId);
        } else {
          await supabase
            .from("warehouse_inventory")
            .insert({
              warehouse_id: warehouseId,
              product_id: productId,
              quantity: newQuantity,
              updated_at: new Date().toISOString(),
            });
        }
        } else if (quantityDiff !== 0) {
        const { data: currentInventory } = await supabase
          .from("warehouse_inventory")
          .select("quantity")
          .eq("warehouse_id", warehouseId)
          .eq("product_id", productId)
          .single();

        if (currentInventory) {
          const updatedQuantity = Math.max(0, Number(currentInventory.quantity) + quantityDiff);
          await supabase
            .from("warehouse_inventory")
            .update({
              quantity: updatedQuantity,
              updated_at: new Date().toISOString(),
            })
            .eq("warehouse_id", warehouseId)
            .eq("product_id", productId);
        }
      }

      const { error: updateTransactionError } = await supabase
        .from("inventory_transactions")
        .update({
          product_id: productId,
          quantity: quantity,
          warehouse_id: warehouseId,
        })
        .eq("id", inventoryTransaction.id);

      if (updateTransactionError) {
        console.error("Error updating inventory transaction:", updateTransactionError);
      }
    }

    const oldRawQty = Number(currentDelivery.quantity);
    const oldMaterialQty = Number(currentDelivery.material_quantity ?? 0);
    const oldMaterialPid = currentDelivery.material_product_id ?? null;
    const newMaterialQty = Number(materialQuantity ?? 0);
    const newMaterialPid = materialProductId ?? null;

    const { data: materialShipment } = await supabase
      .from("inventory_transactions")
      .select("id, product_id, quantity, warehouse_id")
      .eq("transaction_type", "shipment")
      .eq("reference_id", deliveryId)
      .maybeSingle();

    if (oldMaterialQty > 0 && oldMaterialPid && materialShipment) {
      const { data: whInv } = await supabase
        .from("warehouse_inventory")
        .select("quantity")
        .eq("warehouse_id", materialShipment.warehouse_id ?? warehouseId)
        .eq("product_id", oldMaterialPid)
        .single();
      if (whInv) {
        await supabase
          .from("warehouse_inventory")
          .update({
            quantity: Number(whInv.quantity) + oldMaterialQty,
            updated_at: new Date().toISOString(),
          })
          .eq("warehouse_id", materialShipment.warehouse_id ?? warehouseId)
          .eq("product_id", oldMaterialPid);
      }
      await supabase
        .from("inventory_transactions")
        .delete()
        .eq("id", materialShipment.id);
      const { data: supRow } = await supabase
        .from("suppliers")
        .select("materials_balance")
        .eq("id", supplierId)
        .single();
      const curBal = Number(supRow?.materials_balance ?? 0);
      await supabase
        .from("suppliers")
        .update({
          materials_balance: curBal - (oldMaterialQty - oldRawQty),
        })
        .eq("id", supplierId);
    }

    if (newMaterialQty > 0 && newMaterialPid) {
      const { error: txErr } = await supabase.from("inventory_transactions").insert({
        product_id: newMaterialPid,
        quantity: newMaterialQty,
        transaction_type: "shipment",
        reference_id: deliveryId,
        warehouse_id: warehouseId,
        notes: `Видача матеріалів постачальнику (поставка #${deliveryId})`,
      });
      if (txErr) {
        console.error("Error creating material shipment on update:", txErr);
      } else {
        const { data: supRow2 } = await supabase
          .from("suppliers")
          .select("materials_balance")
          .eq("id", supplierId)
          .single();
        const curBal2 = Number(supRow2?.materials_balance ?? 0);
        await supabase
          .from("suppliers")
          .update({
            materials_balance: curBal2 + (newMaterialQty - quantity),
          })
          .eq("id", supplierId);
      }
    }

    const newAmount = resolveSupplierDeliveryPayableAmount({
      quantity: Number(quantity),
      pricePerUnit: resolvedPricePerUnit,
      actualPaid,
    });
    const oldAdvanceUsed = Number((currentDelivery as { advance_used?: number }).advance_used ?? 0);
    const oldSupplierIdFromRow = Number(
      (currentDelivery as { supplier_id: number }).supplier_id,
    );
    const deliveryYmd =
      typeof deliveryDateRaw === "string" && deliveryDateRaw.trim().length >= 10
        ? deliveryDateRaw.trim().slice(0, 10)
        : utcCalendarDayFromIso(
            (currentDelivery as { created_at: string }).created_at,
          );
    const advanceCutoffIso = endOfUtcCalendarDayIso(deliveryYmd);

    if (newAmount > 0) {
      const { data: advances } = await supabase
        .from("supplier_advance_transactions")
        .select("amount")
        .eq("supplier_id", supplierId)
        .lte("created_at", advanceCutoffIso);
      const advancesSum = (advances ?? []).reduce(
        (s, r) => s + Number(r.amount ?? 0),
        0,
      );
      const { data: prevDeliveries } = await supabase
        .from("supplier_deliveries")
        .select("advance_used, created_at, id")
        .eq("supplier_id", supplierId);
      const advanceUsedSum = (prevDeliveries ?? [])
        .filter(
          (d) =>
            d.id !== deliveryId &&
            isChronologicallyPriorSupplierDelivery(d, deliveryYmd, deliveryId),
        )
        .reduce((s, r) => s + Number(r.advance_used ?? 0), 0);
      const availableAdvance = Math.max(
        0,
        Math.round((advancesSum - advanceUsedSum) * 100) / 100,
      );
      const newDeduct = Math.min(newAmount, availableAdvance);
      const newDeductRounded = Math.round(newDeduct * 100) / 100;

      await supabase
        .from("supplier_deliveries")
        .update({ advance_used: newDeductRounded })
        .eq("id", deliveryId);

      await syncSupplierAdvanceFromLedger(supabase, supplierId);
      if (oldSupplierIdFromRow !== supplierId) {
        await syncSupplierAdvanceFromLedger(supabase, oldSupplierIdFromRow);
      }
    } else if (oldAdvanceUsed > 0) {
      await supabase
        .from("supplier_deliveries")
        .update({ advance_used: 0 })
        .eq("id", deliveryId);
      await syncSupplierAdvanceFromLedger(supabase, supplierId);
      if (oldSupplierIdFromRow !== supplierId) {
        await syncSupplierAdvanceFromLedger(supabase, oldSupplierIdFromRow);
      }
    }

    const newAmountForCrm = newAmount;

    if (
      data?.id &&
      newAmountForCrm > 0 &&
      (existingKeepinPaymentId == null || existingKeepinPaymentId === 0)
    ) {
      const deliveryYmdForCrm =
        deliveryDate ??
        utcCalendarDayFromIso((data as { created_at: string }).created_at);
      try {
        const paymentId = await syncSupplierDeliveryExpenseToKeepin({
          deliveryId: data.id as number,
          amount: newAmountForCrm,
          atYmd: deliveryYmdForCrm,
          supplierName:
            (data as { supplier?: { name?: string } }).supplier?.name ?? "",
          productName:
            (data as { product?: { name?: string } }).product?.name ?? "",
          quantity: Number(quantity),
        });
        if (paymentId != null) {
          const { error: crmLinkError } = await supabase
            .from("supplier_deliveries")
            .update({ keepin_payment_id: paymentId })
            .eq("id", data.id);
          if (crmLinkError) {
            console.error("keepin_payment_id update:", crmLinkError);
          }
        }
      } catch (crmError) {
        console.error("KeepinCRM supplier delivery expense:", crmError);
        return {
          success: false,
          error:
            crmError instanceof Error
              ? `Транзакцію оновлено (#${data.id}), але витрату в KeepinCRM не проведено: ${crmError.message}`
              : `Транзакцію оновлено (#${data.id}), але витрату в KeepinCRM не проведено`,
        };
      }
    }

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true, data };
  } catch (error) {
    console.error("Error in updateSupplierDelivery:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні транзакції",
    };
  }
}

export async function deleteSupplierDelivery(deliveryId: number) {
  try {
    const supabase = await createServerClient();

    if (!deliveryId) {
      return { success: false, error: "Необхідно вказати ID транзакції" };
    }

    const { data: delivery, error: getError } = await supabase
      .from("supplier_deliveries")
      .select(
        "quantity, product_id, warehouse_id, supplier_id, price_per_unit, advance_used, keepin_payment_id",
      )
      .eq("id", deliveryId)
      .single();

    if (getError || !delivery) {
      return { success: false, error: "Транзакцію не знайдено" };
    }

    const supplierIdForAdvance = delivery.supplier_id as number;
    const keepinPaymentId = (delivery as { keepin_payment_id?: number | null })
      .keepin_payment_id;

    try {
      await syncSupplierDeliveryExpenseDeleteToKeepin(keepinPaymentId);
    } catch (crmError) {
      console.error("KeepinCRM supplier delivery expense delete:", crmError);
      return {
        success: false,
        error:
          crmError instanceof Error
            ? `Не вдалося видалити витрату в KeepinCRM: ${crmError.message}`
            : "Не вдалося видалити витрату в KeepinCRM",
      };
    }

    const { data: inventoryTransaction } = await supabase
      .from("inventory_transactions")
      .select("id")
      .eq("transaction_type", "income")
      .eq("reference_id", deliveryId)
      .single();

    if (inventoryTransaction) {
      const { error: updateError } = await supabase.rpc(
        "update_warehouse_inventory_on_delete",
        {
          p_warehouse_id: delivery.warehouse_id,
          p_product_id: delivery.product_id,
          p_quantity: -delivery.quantity,
        }
      );

      if (updateError) {
        const { data: currentInventory } = await supabase
          .from("warehouse_inventory")
          .select("quantity")
          .eq("warehouse_id", delivery.warehouse_id)
          .eq("product_id", delivery.product_id)
          .single();

        if (currentInventory) {
          const newQuantity = Math.max(0, Number(currentInventory.quantity) - Number(delivery.quantity));
          const { error: manualUpdateError } = await supabase
            .from("warehouse_inventory")
            .update({
              quantity: newQuantity,
              updated_at: new Date().toISOString(),
            })
            .eq("warehouse_id", delivery.warehouse_id)
            .eq("product_id", delivery.product_id);

          if (manualUpdateError) {
            console.error("Error updating warehouse inventory:", manualUpdateError);
          }
        }
      }

      const { error: deleteTransactionError } = await supabase
        .from("inventory_transactions")
        .delete()
        .eq("id", inventoryTransaction.id);

      if (deleteTransactionError) {
        console.error("Error deleting inventory transaction:", deleteTransactionError);
      }
    }

    // Видаляємо транзакцію закупівлі
    const { error } = await supabase
      .from("supplier_deliveries")
      .delete()
      .eq("id", deliveryId);

    if (error) {
      console.error("Error deleting supplier delivery:", error);
      return { success: false, error: error.message };
    }

    if (supplierIdForAdvance) {
      await syncSupplierAdvanceFromLedger(supabase, supplierIdForAdvance);
    }

    revalidatePath("/transactions/suppliers");
    revalidatePath("/suppliers");

    return { success: true };
  } catch (error) {
    console.error("Error in deleteSupplierDelivery:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні транзакції",
    };
  }
}

// Отримання виробничих матеріалів
export async function getMaterials(): Promise<Product[]> {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("products")
      .select("*, category:product_categories(*)")
      .eq("product_type", "material")
      .order("name");

    if (error) {
      console.error("Error fetching materials:", error);
      return [];
    }

    return data as Product[];
  } catch (error) {
    console.error("Error in getMaterials:", error);
    throw error;
  }
}

// Створення виробничого матеріалу
export async function createMaterial(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const name = formData.get("name") as string;
    const description = formData.get("description") as string;
    const category_id_raw = formData.get("category_id") as string;
    const cost_raw = formData.get("cost") as string;

    // Обробка значень
    const category_id = category_id_raw === "" ? null : Number(category_id_raw);
    const cost = cost_raw === "" ? null : Number(cost_raw);

    console.log("createMaterial отримав такі дані:");
    console.log("Назва:", name);
    console.log("Опис:", description);
    console.log("Категорія ID:", category_id);
    console.log("Вартість:", cost, "Тип:", typeof cost);

    if (!name) {
      return { success: false, error: "Необхідно вказати назву матеріалу" };
    }

    try {
      const { data, error } = await supabase
        .from("products")
        .insert([{ 
          name, 
          description, 
          category_id, 
          cost,
          product_type: "material",
          reward: null // Матеріали не мають винагороди
        }])
        .select();

      if (error) {
        console.error("Error creating material:", error);
        return { success: false, error: error.message };
      }

      console.log("Матеріал успішно створено:", data);
      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in createMaterial:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при створенні матеріалу",
      };
    }
  } catch (error) {
    console.error("Error in createMaterial:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при створенні матеріалу",
    };
  }
}

// Оновлення виробничого матеріалу
export async function updateMaterial(formData: FormData) {
  try {
    const supabase = await createServerClient();

    const id = Number(formData.get("id"));
    const name = formData.get("name");
    const description = formData.get("description");
    const category_id =
      formData.get("category_id") === ""
        ? null
        : Number(formData.get("category_id"));
    const cost =
      formData.get("cost") === "" ? null : Number(formData.get("cost"));

    console.log("updateMaterial отримав такі дані:");
    console.log("ID:", id);
    console.log("Назва:", name);
    console.log("Опис:", description);
    console.log("Категорія ID:", category_id);
    console.log("Вартість:", cost, "Тип:", typeof cost);

    if (!id || !name) {
      return {
        success: false,
        error: "Необхідно вказати ID та назву матеріалу",
      };
    }

    try {
      const updateData = {
        name: name,
        description: description,
        category_id: category_id,
        cost: cost,
        reward: null, // Матеріали не мають винагороди
        // product_type залишається 'material' - не змінюємо
      };

      console.log("Дані для оновлення:", updateData);

      const { data, error } = await supabase
        .from("products")
        .update(updateData)
        .eq("id", id)
        .eq("product_type", "material") // Перевіряємо, що це матеріал
        .select();

      if (error) {
        console.error("Error updating material:", error);
        return { success: false, error: error.message };
      }

      console.log("Результат оновлення:", data);
      return { success: true, data: data };
    } catch (error) {
      console.error("Unexpected error in updateMaterial:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при оновленні матеріалу",
      };
    }
  } catch (error) {
    console.error("Error in updateMaterial:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при оновленні матеріалу",
    };
  }
}

// Видалення виробничого матеріалу
export async function deleteMaterial(materialId: number) {
  try {
    const supabase = await createServerClient();

    if (!materialId) {
      return { success: false, error: "Необхідно вказати ID матеріалу" };
    }

    try {
      const { error } = await supabase
        .from("products")
        .delete()
        .eq("id", materialId)
        .eq("product_type", "material"); // Перевіряємо, що це матеріал

      if (error) {
        console.error("Error deleting material:", error);
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      console.error("Unexpected error in deleteMaterial:", error);
      return {
        success: false,
        error: "Сталася непередбачена помилка при видаленні матеріалу",
      };
    }
  } catch (error) {
    console.error("Error in deleteMaterial:", error);
    return {
      success: false,
      error: "Сталася непередбачена помилка при видаленні матеріалу",
    };
  }
}

// Оптимізовані функції для головної сторінки з кешуванням та обмеженням даних

// Отримання останніх змін для головної сторінки (тільки для відображення)
export async function getRecentShifts(limit = 10) {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("shifts")
      .select(
        `
            *,
            employees:shift_employees(*, employee:employees(*)),
            production:production(*, product:products(*, category:product_categories(*)))
          `
      )
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("Error fetching recent shifts:", error);
      return [];
    }

    return data as ShiftWithDetails[];
  } catch (error) {
    console.error("Error in getRecentShifts:", error);
    return [];
  }
}

// Отримання кількості активних змін (тільки count, без даних)
export async function getActiveShiftsCount() {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("shifts")
      .select("id")
      .eq("status", "active");

    if (error) {
      console.error("Error fetching active shifts count:", error);
      return 0;
    }

    return data?.length || 0;
  } catch (error) {
    console.error("Error in getActiveShiftsCount:", error);
    return 0;
  }
}

// Отримання кількості працівників (тільки count)
export async function getEmployeesCount() {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase.from("employees").select("id");

    if (error) {
      console.error("Error fetching employees count:", error);
      return 0;
    }

    return data?.length || 0;
  } catch (error) {
    console.error("Error in getEmployeesCount:", error);
    return 0;
  }
}

// Отримання кількості продуктів (тільки count)
export async function getProductsCount() {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("products")
      .select("id")
      .or("product_type.eq.finished,product_type.is.null");

    if (error) {
      console.error("Error fetching products count:", error);
      return 0;
    }

    return data?.length || 0;
  } catch (error) {
    console.error("Error in getProductsCount:", error);
    return 0;
  }
}

// Отримання кількості матеріалів (тільки count)
export async function getMaterialsCount() {
  try {
    const supabase = await createServerClient();

    const { data, error } = await supabase
      .from("products")
      .select("id")
      .eq("product_type", "material");

    if (error) {
      console.error("Error fetching materials count:", error);
      return 0;
    }

    return data?.length || 0;
  } catch (error) {
    console.error("Error in getMaterialsCount:", error);
    return 0;
  }
}

// Отримання загальної кількості на складі (тільки сума)
export async function getTotalInventory() {
  try {
    const supabase = await createServerClient();

    const { data: oldInventoryData, error: oldInventoryError } = await supabase
      .from("inventory")
      .select("quantity, product:products(product_type, reward)");

    const { data: mainWarehouseData } = await supabase
      .from("warehouses")
      .select("id")
      .ilike("name", "%main%")
      .limit(1)
      .single();

    let warehouseInventoryTotal = 0;
    if (mainWarehouseData) {
      const { data: warehouseData, error: warehouseError } = await supabase
        .from("warehouse_inventory")
        .select("quantity, product:products(product_type)")
        .eq("warehouse_id", mainWarehouseData.id);

      if (!warehouseError && warehouseData) {
        const materials = warehouseData.filter(
          (item) => item.product?.product_type === "material"
        );
        warehouseInventoryTotal = materials.reduce(
          (sum, item) => sum + (Number(item.quantity) || 0),
          0
        );
      }
    }

    let oldInventoryTotal = 0;
    if (!oldInventoryError && oldInventoryData) {
      const finishedProducts = oldInventoryData.filter(
        (item) =>
          item.product?.product_type !== "material" &&
          (item.product?.product_type === "finished" ||
            (item.product?.product_type === null && item.product?.reward !== null))
      );
      oldInventoryTotal = finishedProducts.reduce(
        (sum, item) => sum + (Number(item.quantity) || 0),
        0
      );
    }

    return Math.round(oldInventoryTotal + warehouseInventoryTotal);
  } catch (error) {
    console.error("Error in getTotalInventory:", error);
    return 0;
  }
}

// Оптимізована функція для завантаження всіх даних головної сторінки
export async function getHomePageData() {
  const getCurrentWeekRange = () => {
    const now = new Date();
    const day = now.getDay();
    const saturdayOffset = day === 6 ? 0 : day === 0 ? -1 : -(day + 1);

    const startDate = new Date(now);
    startDate.setDate(now.getDate() + saturdayOffset);
    startDate.setHours(0, 0, 0, 0);

    const endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 6);
    endDate.setHours(23, 59, 59, 999);

    return { startDate, endDate };
  };

  const getCurrentWeekTotalExpenses = async () => {
    try {
      const supabase = await createServerClient();
      const { startDate, endDate } = getCurrentWeekRange();
      const startIso = startDate.toISOString();
      const endIso = endDate.toISOString();

      const [expensesResult, deliveriesResult, shiftsResult] = await Promise.all([
        supabase
          .from("expenses")
          .select("amount, date")
          .gte("date", startIso)
          .lte("date", endIso),
        supabase
          .from("supplier_deliveries")
          .select("quantity, price_per_unit, created_at")
          .gte("created_at", startIso)
          .lte("created_at", endIso),
        supabase
          .from("shifts")
          .select(
            `
            id,
            shift_date,
            created_at,
            status,
            production(
              quantity,
              reward_override,
              product:products(reward)
            )
          `
          )
          .eq("status", "completed"),
      ]);

      if (expensesResult.error) {
        console.error(
          "Error fetching weekly expense records:",
          expensesResult.error
        );
      }
      if (deliveriesResult.error) {
        console.error(
          "Error fetching weekly supplier deliveries:",
          deliveriesResult.error
        );
      }
      if (shiftsResult.error) {
        console.error("Error fetching weekly wage shifts:", shiftsResult.error);
      }

      const directExpensesTotal = (expensesResult.data ?? []).reduce(
        (sum, expense) => sum + (Number(expense.amount) || 0),
        0
      );

      const supplierPurchasesTotal = (deliveriesResult.data ?? []).reduce(
        (sum, delivery) =>
          sum +
          (Number(delivery.quantity) || 0) *
            (Number(delivery.price_per_unit) || 0),
        0
      );

      const wageTotal = (shiftsResult.data ?? [])
        .filter((shift) => {
          const shiftDate = new Date(shift.shift_date || shift.created_at);
          return shiftDate >= startDate && shiftDate <= endDate;
        })
        .reduce((sum, shift) => {
          const shiftWage =
            shift.production?.reduce(
              (shiftSum: number, item: any) =>
                shiftSum +
                (Number(item.quantity) || 0) *
                  (Number(item.reward_override ?? item.product?.reward) || 0),
              0
            ) ?? 0;
          return sum + shiftWage;
        }, 0);

      return Math.round((directExpensesTotal + supplierPurchasesTotal + wageTotal) * 100) / 100;
    } catch (error) {
      console.error("Error in getCurrentWeekTotalExpenses:", error);
      return 0;
    }
  };

  // Завантажуємо дані паралельно, але з кешуванням
  const [
    recentShifts,
    activeShiftsCount,
    employeesCount,
    productsCount,
    materialsCount,
    totalInventory,
    productionStats,
    activeTasks,
    currentWeekTotalExpenses,
  ] = await Promise.all([
    getRecentShifts(10),
    getActiveShiftsCount(),
    getEmployeesCount(),
    getProductsCount(),
    getMaterialsCount(),
    getTotalInventory(),
    getProductionStats("year"),
    getActiveTasks(),
    getCurrentWeekTotalExpenses(),
  ]);

  return {
    recentShifts,
    activeShiftsCount,
    employeesCount,
    productsCount,
    materialsCount,
    totalInventory,
    productionStats,
    activeTasks,
    currentWeekTotalExpenses,
  };
}
