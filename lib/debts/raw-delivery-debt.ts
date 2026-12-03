export const RAW_DELIVERY_DEBT_TITLE = "Доставка сировини";

export const RAW_REPAYMENT_CATEGORY_NAME = "Погашення доставки (сировина)";

export const RAW_UNALLOCATED_VEHICLE_LABEL = "Нерозподілені";

/** Нормалізація опису погашення для пошуку дублів (ERP ↔ Mini App). */
export function normalizeRepaymentDescription(
  value: string | null | undefined
): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** Витягує літри з опису на кшталт «100 л» / «30 л × 100». */
export function extractLitersFromRepaymentDescription(
  value: string | null | undefined
): number | null {
  const text = normalizeRepaymentDescription(value);
  if (!text) return null;
  const match = text.match(/(\d+(?:[.,]\d+)?)\s*л(?:\b|[^\w]|$)/i);
  if (!match) return null;
  const liters = Number(String(match[1]).replace(",", "."));
  return Number.isFinite(liters) && liters > 0 ? liters : null;
}

export type RawRepaymentDuplicateCandidate = {
  id: number;
  amount: number;
  description: string | null;
  /** ISO або yyyy-mm-dd */
  date: string;
  vehicle_id: string | null;
  keepin_payment_id?: number | null;
};

/**
 * Чи вже є таке саме погашення (той самий день/авто/сума + той самий текст
 * або ті самі літри в описі). Блокує повтор ERP після Mini App і навпаки.
 */
export function findMatchingRawRepaymentDuplicate(params: {
  candidates: RawRepaymentDuplicateCandidate[];
  vehicleId: string;
  amount: number;
  day: string;
  description: string;
  excludeExpenseId?: number;
}): RawRepaymentDuplicateCandidate | null {
  const vehicleId = params.vehicleId.trim();
  const day = params.day.slice(0, 10);
  const amount = Math.round(params.amount * 100) / 100;
  const descNorm = normalizeRepaymentDescription(params.description);
  const liters = extractLitersFromRepaymentDescription(params.description);

  for (const row of params.candidates) {
    const id = Number(row.id);
    if (
      params.excludeExpenseId != null &&
      Number.isFinite(id) &&
      id === params.excludeExpenseId
    ) {
      continue;
    }
    if ((row.vehicle_id ?? "").trim() !== vehicleId) continue;
    if (Math.round(Number(row.amount) * 100) / 100 !== amount) continue;
    const rowDay = String(row.date ?? "").slice(0, 10);
    if (rowDay !== day) continue;

    const rowDesc = normalizeRepaymentDescription(row.description);
    // Той самий текст (подвійний submit / copy-paste).
    if (descNorm && rowDesc && descNorm === rowDesc) {
      return row;
    }

    // Крос-шлях ERP ↔ Mini App: ті самі літри + сума + авто + день.
    // Два однакові Mini App заправлення в один день (напр. 2×60 л) не блокуємо.
    const rowLiters = extractLitersFromRepaymentDescription(row.description);
    const incomingIsMini = descNorm.includes("mini app");
    const existingIsMini = rowDesc.includes("mini app");
    const isCrossPath = incomingIsMini !== existingIsMini;
    if (
      isCrossPath &&
      liters != null &&
      rowLiters != null &&
      Math.abs(liters - rowLiters) < 0.001
    ) {
      return row;
    }
  }

  return null;
}

export type RawDeliveryDebtSummary = {
  totalCostsUah: number;
  repaidAmountUah: number;
  remainingAmountUah: number;
  tripsCount: number;
  bagsCount: number;
  isClosed: boolean;
};

export type RawVehicleDebtRow = {
  vehicleId: string;
  vehicleName: string;
  totalCostsUah: number;
  repaidAmountUah: number;
  remainingAmountUah: number;
};

export type RawDeliveryDebtByVehicle = {
  vehicles: RawVehicleDebtRow[];
  unallocatedRepaidUah: number;
};

const roundMoney = (value: number) => Math.round(value * 100) / 100;

export function buildRawDeliveryDebtSummary(input: {
  totalCostsUah: number;
  repaidAmountUah: number;
  tripsCount: number;
  bagsCount: number;
}): RawDeliveryDebtSummary {
  const totalCostsUah = roundMoney(input.totalCostsUah);
  const repaidAmountUah = roundMoney(input.repaidAmountUah);
  const remainingAmountUah = Math.max(
    0,
    roundMoney(totalCostsUah - repaidAmountUah)
  );

  return {
    totalCostsUah,
    repaidAmountUah,
    remainingAmountUah,
    tripsCount: input.tripsCount,
    bagsCount: input.bagsCount,
    isClosed: remainingAmountUah <= 0 || totalCostsUah <= 0,
  };
}

export function buildRawDeliveryDebtByVehicle(input: {
  trips: Array<{
    vehicle_id: string;
    vehicle_name?: string | null;
    total_costs_uah?: number | null;
  }>;
  repayments: Array<{
    vehicle_id: string | null;
    amount: number;
  }>;
  additionalDebts?: Array<{
    vehicle_id: string;
    vehicle_name?: string | null;
    amount: number;
  }>;
  vehicleNames?: Record<string, string>;
}): RawDeliveryDebtByVehicle {
  const costsByVehicle = new Map<string, number>();
  const namesByVehicle = new Map<string, string>(
    Object.entries(input.vehicleNames ?? {})
  );

  for (const trip of input.trips) {
    const id = trip.vehicle_id;
    if (!id) continue;
    costsByVehicle.set(
      id,
      (costsByVehicle.get(id) ?? 0) + (trip.total_costs_uah ?? 0)
    );
    if (trip.vehicle_name) {
      namesByVehicle.set(id, trip.vehicle_name);
    }
  }

  for (const debt of input.additionalDebts ?? []) {
    const id = debt.vehicle_id;
    if (!id) continue;
    costsByVehicle.set(id, (costsByVehicle.get(id) ?? 0) + (debt.amount ?? 0));
    if (debt.vehicle_name) {
      namesByVehicle.set(id, debt.vehicle_name);
    }
  }

  const repaidByVehicle = new Map<string, number>();
  let unallocatedRepaidUah = 0;

  for (const repayment of input.repayments) {
    if (!repayment.vehicle_id) {
      unallocatedRepaidUah += repayment.amount;
      continue;
    }
    repaidByVehicle.set(
      repayment.vehicle_id,
      (repaidByVehicle.get(repayment.vehicle_id) ?? 0) + repayment.amount
    );
    if (!namesByVehicle.has(repayment.vehicle_id)) {
      namesByVehicle.set(repayment.vehicle_id, repayment.vehicle_id);
    }
  }

  const vehicleIds = new Set([
    ...costsByVehicle.keys(),
    ...repaidByVehicle.keys(),
  ]);

  const vehicles: RawVehicleDebtRow[] = Array.from(vehicleIds)
    .map((vehicleId) => {
      const totalCostsUah = roundMoney(costsByVehicle.get(vehicleId) ?? 0);
      const repaidAmountUah = roundMoney(repaidByVehicle.get(vehicleId) ?? 0);
      return {
        vehicleId,
        vehicleName: namesByVehicle.get(vehicleId) ?? vehicleId,
        totalCostsUah,
        repaidAmountUah,
        remainingAmountUah: roundMoney(totalCostsUah - repaidAmountUah),
      };
    })
    .sort((a, b) => a.vehicleName.localeCompare(b.vehicleName, "uk"));

  return {
    vehicles,
    unallocatedRepaidUah: roundMoney(unallocatedRepaidUah),
  };
}
