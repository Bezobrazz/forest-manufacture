import {
  isFinishedProductRow,
  mergeInventoryForDisplay,
  type InventorySourceRow,
} from "@/lib/inventory/inventoryView";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { Product } from "@/lib/types";

function firstRelation<T>(value: T | T[] | null | undefined): T | undefined {
  if (value == null) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function normalizeInventoryRow(row: InventorySourceRow): InventorySourceRow {
  const product = firstRelation(
    row.product as Product | Product[] | null | undefined
  );
  if (!product) return { ...row, product: undefined };

  const category = firstRelation(
    product.category as Product["category"] | Product["category"][] | undefined
  );

  return {
    ...row,
    product: {
      ...product,
      category,
    },
  };
}

export type ExternalInventoryItem = {
  productId: number;
  name: string;
  category: string | null;
  quantity: number;
  updatedAt: string;
};

export type ExternalInventoryPayload = {
  finished: ExternalInventoryItem[];
  materials: ExternalInventoryItem[];
  totals: {
    finishedQuantity: number;
    materialsQuantity: number;
  };
};

function productName(row: InventorySourceRow): string {
  return row.product?.name?.trim() || `product:${row.product_id}`;
}

function productCategory(row: InventorySourceRow): string | null {
  return row.product?.category?.name ?? null;
}

function toItem(row: InventorySourceRow): ExternalInventoryItem {
  return {
    productId: row.product_id,
    name: productName(row),
    category: productCategory(row),
    quantity: Number(row.quantity ?? 0),
    updatedAt: row.updated_at,
  };
}

export async function loadExternalInventory(): Promise<ExternalInventoryPayload> {
  const supabase = createServiceRoleClient();

  const { data: oldInventoryData, error: oldInventoryError } = await supabase
    .from("inventory")
    .select("*, product:products(*, category:product_categories(*))")
    .order("id");

  if (oldInventoryError) {
    throw new Error(`inventory: ${oldInventoryError.message}`);
  }

  const { data: mainWarehouseData, error: warehouseError } = await supabase
    .from("warehouses")
    .select("id")
    .ilike("name", "%main%")
    .limit(1)
    .maybeSingle();

  if (warehouseError) {
    throw new Error(`warehouses: ${warehouseError.message}`);
  }

  let warehouseInventoryData: InventorySourceRow[] = [];
  if (mainWarehouseData?.id != null) {
    const { data, error } = await supabase
      .from("warehouse_inventory")
      .select(
        "id, product_id, quantity, updated_at, product:products(*, category:product_categories(*))"
      )
      .eq("warehouse_id", mainWarehouseData.id)
      .order("id");

    if (error) {
      throw new Error(`warehouse_inventory: ${error.message}`);
    }
    warehouseInventoryData = (data ?? []) as unknown as InventorySourceRow[];
  }

  const merged = mergeInventoryForDisplay(
    ((oldInventoryData ?? []) as unknown as InventorySourceRow[]).map(
      normalizeInventoryRow
    ),
    warehouseInventoryData.map(normalizeInventoryRow)
  );

  const finished = merged.filter(isFinishedProductRow).map(toItem);
  const materials = merged
    .filter((item) => item.product?.product_type === "material")
    .map(toItem);

  return {
    finished,
    materials,
    totals: {
      finishedQuantity: finished.reduce((sum, item) => sum + item.quantity, 0),
      materialsQuantity: materials.reduce((sum, item) => sum + item.quantity, 0),
    },
  };
}
