import type { SupabaseClient } from "@supabase/supabase-js";
import {
  resolveFundTransferPurseIds,
  tryGetFundTransferPurseIds,
} from "@/lib/crm/keepincrm/fund-transfer-config";
import type { FundTransfer } from "@/lib/crm/keepincrm/fund-transfer-types";

export function isRawMaterialMoneyComment(
  comment: string | null | undefined
): boolean {
  if (!comment?.trim()) return false;
  const normalized = comment.toLowerCase().replace(/\s+/g, " ");
  if (normalized.includes("на сировину")) return true;
  return normalized.includes("закупівл") && normalized.includes("сировин");
}

function nextYmd(ymd: string): string {
  const date = new Date(`${ymd}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function transferredAtFromYmd(ymd: string): string {
  return `${ymd}T12:00:00.000Z`;
}

function normalizeTransferComment(comment: string): string {
  return comment.trim().slice(0, 500);
}

async function resolvePursePair(): Promise<{
  fromPurseId: number;
  toPurseId: number;
}> {
  const fromEnv = tryGetFundTransferPurseIds();
  if (fromEnv) return fromEnv;
  return resolveFundTransferPurseIds();
}

async function findTransferByBankTransactionId(
  supabase: SupabaseClient,
  bankTransactionId: string
): Promise<FundTransfer | null> {
  const { data, error } = await supabase
    .from("fund_transfers")
    .select("*")
    .eq("bank_transaction_id", bankTransactionId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as FundTransfer | null) ?? null;
}

async function findUnlinkedTransferForDay(
  supabase: SupabaseClient,
  input: {
    amount: number;
    ymd: string;
    fromPurseId: number;
    toPurseId: number;
  }
): Promise<FundTransfer | null> {
  const { data, error } = await supabase
    .from("fund_transfers")
    .select("*")
    .eq("amount", input.amount)
    .eq("from_purse_id", input.fromPurseId)
    .eq("to_purse_id", input.toPurseId)
    .is("bank_transaction_id", null)
    .gte("transferred_at", `${input.ymd}T00:00:00.000Z`)
    .lt("transferred_at", `${nextYmd(input.ymd)}T00:00:00.000Z`)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as FundTransfer | null) ?? null;
}

export async function unlinkRawMaterialFundTransfer(
  supabase: SupabaseClient,
  bankTransactionId: string
): Promise<void> {
  const existing = await findTransferByBankTransactionId(
    supabase,
    bankTransactionId
  );
  if (!existing) return;

  if (existing.keepin_payment_id) {
    const { error } = await supabase
      .from("fund_transfers")
      .update({
        bank_transaction_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);

    if (error) {
      throw new Error(error.message);
    }
    return;
  }

  const { error } = await supabase
    .from("fund_transfers")
    .delete()
    .eq("id", existing.id);

  if (error) {
    throw new Error(error.message);
  }
}

export async function syncRawMaterialFundTransfer(
  supabase: SupabaseClient,
  input: {
    bankTransactionId: string;
    amount: number;
    transactionType: "C" | "D";
    transactionDate: string;
    comment: string;
  }
): Promise<FundTransfer | null> {
  const bankTransactionId = input.bankTransactionId.trim();
  if (!bankTransactionId) return null;

  const shouldTrack =
    input.transactionType === "D" && isRawMaterialMoneyComment(input.comment);

  if (!shouldTrack) {
    await unlinkRawMaterialFundTransfer(supabase, bankTransactionId);
    return null;
  }

  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Сума має бути більше нуля");
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.transactionDate)) {
    throw new Error("Некоректна дата операції");
  }

  const comment = normalizeTransferComment(input.comment);
  const { fromPurseId, toPurseId } = await resolvePursePair();
  const transferredAt = transferredAtFromYmd(input.transactionDate);
  const existing = await findTransferByBankTransactionId(
    supabase,
    bankTransactionId
  );

  if (existing) {
    if (existing.keepin_payment_id) {
      return existing;
    }

    const { data, error } = await supabase
      .from("fund_transfers")
      .update({
        amount,
        transferred_at: transferredAt,
        comment,
        from_purse_id: fromPurseId,
        to_purse_id: toPurseId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? "Не вдалося оновити переміщення");
    }

    return data as FundTransfer;
  }

  const unlinked = await findUnlinkedTransferForDay(supabase, {
    amount,
    ymd: input.transactionDate,
    fromPurseId,
    toPurseId,
  });

  if (unlinked) {
    const { data, error } = await supabase
      .from("fund_transfers")
      .update({
        bank_transaction_id: bankTransactionId,
        comment: unlinked.comment?.trim() ? unlinked.comment : comment,
        updated_at: new Date().toISOString(),
      })
      .eq("id", unlinked.id)
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? "Не вдалося звʼязати переміщення");
    }

    return data as FundTransfer;
  }

  const { data, error } = await supabase
    .from("fund_transfers")
    .insert([
      {
        amount,
        transferred_at: transferredAt,
        comment,
        from_purse_id: fromPurseId,
        to_purse_id: toPurseId,
        source: "app",
        keepin_payment_id: null,
        bank_transaction_id: bankTransactionId,
      },
    ])
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Не вдалося створити переміщення");
  }

  return data as FundTransfer;
}

export async function findUnlinkedBankTransferForKeepin(
  supabase: SupabaseClient,
  input: {
    amount: number;
    atYmd: string;
    fromPurseId: number;
    toPurseId: number;
  }
): Promise<FundTransfer | null> {
  const { data, error } = await supabase
    .from("fund_transfers")
    .select("*")
    .eq("amount", input.amount)
    .eq("from_purse_id", input.fromPurseId)
    .eq("to_purse_id", input.toPurseId)
    .is("keepin_payment_id", null)
    .not("bank_transaction_id", "is", null)
    .gte("transferred_at", `${input.atYmd}T00:00:00.000Z`)
    .lt("transferred_at", `${nextYmd(input.atYmd)}T00:00:00.000Z`)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as FundTransfer | null) ?? null;
}

export async function backfillRawMaterialFundTransfers(
  supabase: SupabaseClient
): Promise<number> {
  const { data, error } = await supabase
    .from("dubrovytsia_balance_entries")
    .select(
      "bank_transaction_id, amount, transaction_type, transaction_date, comment"
    )
    .eq("transaction_type", "D");

  if (error) {
    throw new Error(error.message);
  }

  let synced = 0;

  for (const row of data ?? []) {
    const comment = typeof row.comment === "string" ? row.comment : "";
    if (!isRawMaterialMoneyComment(comment)) continue;

    const transactionDate =
      typeof row.transaction_date === "string"
        ? row.transaction_date.slice(0, 10)
        : "";
    const bankTransactionId =
      typeof row.bank_transaction_id === "string"
        ? row.bank_transaction_id
        : "";

    if (!bankTransactionId || !transactionDate) continue;

    await syncRawMaterialFundTransfer(supabase, {
      bankTransactionId,
      amount: Number(row.amount),
      transactionType: "D",
      transactionDate,
      comment,
    });
    synced += 1;
  }

  return synced;
}
