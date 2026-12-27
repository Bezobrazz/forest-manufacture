import {
  convertUahToDebtCurrency,
  roundMoney,
} from "@/lib/debts/currency";
import {
  buildRawDeliveryDebtSummary,
  RAW_REPAYMENT_CATEGORY_NAME,
  type RawDeliveryDebtSummary,
} from "@/lib/debts/raw-delivery-debt";
import type { Debt, DebtRepayment } from "@/lib/debts/types";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

export type ExternalDebtItem = {
  id: number;
  counterparty: string;
  direction: Debt["direction"];
  currency: Debt["currency"];
  originalAmount: number;
  amountUah: number;
  repaidAmountUah: number;
  remainingAmountUah: number;
  remainingOriginalAmount: number;
  isClosed: boolean;
  debtDate: string;
  comment: string | null;
  repaymentsCount: number;
};

export type ExternalDebtsPayload = {
  items: ExternalDebtItem[];
  totals: {
    openCount: number;
    weOweRemainingUah: number;
    owedToUsRemainingUah: number;
  };
  rawDelivery: RawDeliveryDebtSummary;
};

function mapDebtItem(debt: Debt, repayments: DebtRepayment[]): ExternalDebtItem {
  const repaidAmountUah = roundMoney(
    repayments.reduce((sum, row) => sum + Number(row.amount), 0)
  );
  const amountUah = roundMoney(Number(debt.amount));
  const remainingAmountUah = Math.max(0, roundMoney(amountUah - repaidAmountUah));
  const currency = debt.currency ?? "UAH";
  const exchangeRate = Number(debt.exchange_rate ?? 1);

  return {
    id: debt.id,
    counterparty: debt.counterparty,
    direction: debt.direction,
    currency,
    originalAmount: roundMoney(Number(debt.original_amount ?? debt.amount)),
    amountUah,
    repaidAmountUah,
    remainingAmountUah,
    remainingOriginalAmount: convertUahToDebtCurrency(
      remainingAmountUah,
      currency,
      exchangeRate
    ),
    isClosed: remainingAmountUah <= 0,
    debtDate: String(debt.debt_date).slice(0, 10),
    comment: debt.comment,
    repaymentsCount: repayments.length,
  };
}

async function loadRawDeliverySummary(): Promise<RawDeliveryDebtSummary> {
  const supabase = createServiceRoleClient();

  const [tripsResult, additionalResult, categoriesResult] = await Promise.all([
    supabase
      .from("trips")
      .select("total_costs_uah, bags_count")
      .eq("trip_type", "raw"),
    supabase.from("raw_additional_debts").select("amount"),
    supabase.from("expense_categories").select("id, name"),
  ]);

  if (tripsResult.error) {
    throw new Error(`trips: ${tripsResult.error.message}`);
  }
  if (additionalResult.error) {
    throw new Error(`raw_additional_debts: ${additionalResult.error.message}`);
  }
  if (categoriesResult.error) {
    throw new Error(`expense_categories: ${categoriesResult.error.message}`);
  }

  const rawTrips = tripsResult.data ?? [];
  const tripCostsUah = rawTrips.reduce(
    (sum, trip) => sum + Number(trip.total_costs_uah ?? 0),
    0
  );
  const bagsCount = rawTrips.reduce(
    (sum, trip) => sum + Number(trip.bags_count ?? 0),
    0
  );
  const additionalDebtsAmountUah = (additionalResult.data ?? []).reduce(
    (sum, row) => sum + Number(row.amount ?? 0),
    0
  );

  const category = (categoriesResult.data ?? [])
    .filter((row) => row.name === RAW_REPAYMENT_CATEGORY_NAME)
    .sort((a, b) => a.id - b.id)[0];

  let repaidAmountUah = 0;
  if (category) {
    const { data, error } = await supabase
      .from("expenses")
      .select("amount")
      .eq("category_id", category.id);
    if (error) {
      throw new Error(`raw repayments: ${error.message}`);
    }
    repaidAmountUah = (data ?? []).reduce(
      (sum, row) => sum + Number(row.amount ?? 0),
      0
    );
  }

  return buildRawDeliveryDebtSummary({
    totalCostsUah: tripCostsUah + additionalDebtsAmountUah,
    repaidAmountUah,
    tripsCount: rawTrips.length,
    bagsCount,
  });
}

export async function loadExternalDebts(): Promise<ExternalDebtsPayload> {
  const supabase = createServiceRoleClient();

  const { data: debts, error: debtsError } = await supabase
    .from("debts")
    .select("*")
    .order("debt_date", { ascending: false });

  if (debtsError) {
    throw new Error(`debts: ${debtsError.message}`);
  }

  const debtRows = (debts ?? []) as Debt[];
  const repaymentsByDebt = new Map<number, DebtRepayment[]>();

  if (debtRows.length > 0) {
    const { data: repayments, error: repaymentsError } = await supabase
      .from("debt_repayments")
      .select("*")
      .in(
        "debt_id",
        debtRows.map((row) => row.id)
      )
      .order("repayment_date", { ascending: false });

    if (repaymentsError) {
      throw new Error(`debt_repayments: ${repaymentsError.message}`);
    }

    for (const row of (repayments ?? []) as DebtRepayment[]) {
      const list = repaymentsByDebt.get(row.debt_id) ?? [];
      list.push(row);
      repaymentsByDebt.set(row.debt_id, list);
    }
  }

  const items = debtRows.map((debt) =>
    mapDebtItem(debt, repaymentsByDebt.get(debt.id) ?? [])
  );
  const openItems = items.filter((item) => !item.isClosed);

  return {
    items,
    totals: {
      openCount: openItems.length,
      weOweRemainingUah: roundMoney(
        openItems
          .filter((item) => item.direction === "we_owe")
          .reduce((sum, item) => sum + item.remainingAmountUah, 0)
      ),
      owedToUsRemainingUah: roundMoney(
        openItems
          .filter((item) => item.direction === "owed_to_us")
          .reduce((sum, item) => sum + item.remainingAmountUah, 0)
      ),
    },
    rawDelivery: await loadRawDeliverySummary(),
  };
}
