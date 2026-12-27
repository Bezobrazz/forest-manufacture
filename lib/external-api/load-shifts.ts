import { ExternalApiRequestError } from "@/lib/external-api/errors";
import type { DatePeriod } from "@/lib/external-api/period";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

const SHIFT_STATUSES = ["active", "completed", "all"] as const;
export type ExternalShiftStatusFilter = (typeof SHIFT_STATUSES)[number];

export type ExternalShiftItem = {
  id: number;
  date: string;
  status: "active" | "completed";
  employeeCount: number | null;
  employees: string[];
  production: Array<{ product: string; quantity: number }>;
  totalBags: number;
  notes: string | null;
};

export type ExternalShiftsPayload = {
  period: DatePeriod;
  status: ExternalShiftStatusFilter;
  items: ExternalShiftItem[];
};

type ShiftRow = {
  id: number;
  shift_date: string;
  status: "active" | "completed";
  notes: string | null;
  employee_count: number | null;
  employees?: Array<{
    employee?: { name?: string | null } | { name?: string | null }[] | null;
  }> | null;
  production?: Array<{
    quantity?: number | null;
    product?: { name?: string | null } | { name?: string | null }[] | null;
  }> | null;
};

function firstName(
  value: { name?: string | null } | { name?: string | null }[] | null | undefined
): string | null {
  if (!value) return null;
  if (Array.isArray(value)) return value[0]?.name?.trim() || null;
  return value.name?.trim() || null;
}

export function parseShiftStatus(
  searchParams: URLSearchParams
): ExternalShiftStatusFilter {
  const raw = searchParams.get("status")?.trim() || "all";
  if (SHIFT_STATUSES.includes(raw as ExternalShiftStatusFilter)) {
    return raw as ExternalShiftStatusFilter;
  }
  throw new ExternalApiRequestError("status має бути active, completed або all");
}

export async function loadExternalShifts(input: {
  period: DatePeriod;
  status: ExternalShiftStatusFilter;
}): Promise<ExternalShiftsPayload> {
  const supabase = createServiceRoleClient();
  let query = supabase
    .from("shifts")
    .select(
      `
        id,
        shift_date,
        status,
        notes,
        employee_count,
        employees:shift_employees(employee:employees(name)),
        production:production(quantity, product:products(name))
      `
    )
    .gte("shift_date", input.period.from)
    .lte("shift_date", input.period.to)
    .order("shift_date", { ascending: false });

  if (input.status !== "all") {
    query = query.eq("status", input.status);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`shifts: ${error.message}`);
  }

  const items = ((data ?? []) as ShiftRow[]).map((shift) => {
    const production = (shift.production ?? []).map((row) => ({
      product: firstName(row.product) ?? "Без назви",
      quantity: Number(row.quantity ?? 0),
    }));

    return {
      id: shift.id,
      date: String(shift.shift_date).slice(0, 10),
      status: shift.status,
      employeeCount: shift.employee_count,
      employees: (shift.employees ?? [])
        .map((row) => firstName(row.employee))
        .filter((name): name is string => Boolean(name)),
      production,
      totalBags: production.reduce((sum, row) => sum + row.quantity, 0),
      notes: shift.notes,
    };
  });

  return {
    period: input.period,
    status: input.status,
    items,
  };
}
