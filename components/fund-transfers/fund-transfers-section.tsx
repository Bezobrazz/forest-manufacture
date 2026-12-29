"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import {
  getFundTransfers,
  pullFundTransfersFromKeepin,
} from "@/app/actions/fund-transfers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getFundTransferDisplayComment,
  getFundTransferRouteLabel,
} from "@/lib/crm/keepincrm/fund-transfer-config";
import type { FundTransfer } from "@/lib/types";
import { formatDate, formatNumberWithUnit } from "@/lib/utils";
import { toast } from "sonner";

type FundTransfersSectionProps = {
  isDateInRange: (date: Date) => boolean;
};

const TRANSFERS_PER_PAGE = 5;
const SYNC_FILTER_ALL = "all";
const SYNC_FILTER_UNSYNCED = "unsynced";

type SyncFilter = typeof SYNC_FILTER_ALL | typeof SYNC_FILTER_UNSYNCED;

function parseTransferDate(value: string): Date {
  if (!value) return new Date();
  if (value.includes("T")) return new Date(value);
  return new Date(`${value}T12:00:00`);
}

export function FundTransfersSection({ isDateInRange }: FundTransfersSectionProps) {
  const routeLabel = getFundTransferRouteLabel();
  const [transfers, setTransfers] = useState<FundTransfer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [syncFilter, setSyncFilter] = useState<SyncFilter>(SYNC_FILTER_ALL);

  const loadTransfers = useCallback(async () => {
    setIsLoading(true);
    try {
      const pullResult = await pullFundTransfersFromKeepin();
      if (!pullResult.ok) {
        toast.error("Синхронізація з CRM", { description: pullResult.error });
      }

      const rows = await getFundTransfers();
      setTransfers(rows);
    } catch (error) {
      console.error("loadTransfers:", error);
      const message =
        error instanceof Error ? error.message : "Не вдалося завантажити переміщення";
      toast.error("Помилка", { description: message });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTransfers();
  }, [loadTransfers]);

  const filteredTransfers = useMemo(
    () =>
      transfers.filter((transfer) => {
        if (!isDateInRange(parseTransferDate(transfer.transferred_at))) {
          return false;
        }
        if (syncFilter === SYNC_FILTER_UNSYNCED) {
          return !transfer.keepin_payment_id;
        }
        return true;
      }),
    [transfers, isDateInRange, syncFilter]
  );

  const totalAmount = useMemo(
    () => filteredTransfers.reduce((sum, row) => sum + Number(row.amount), 0),
    [filteredTransfers]
  );

  const totalPages = Math.max(1, Math.ceil(filteredTransfers.length / TRANSFERS_PER_PAGE));
  const paginatedTransfers = filteredTransfers.slice(
    (currentPage - 1) * TRANSFERS_PER_PAGE,
    currentPage * TRANSFERS_PER_PAGE
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [filteredTransfers.length, syncFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {routeLabel} · KeepinCRM і банківські транзакції на сировину
        </p>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Select
            value={syncFilter}
            onValueChange={(value) => setSyncFilter(value as SyncFilter)}
          >
            <SelectTrigger className="h-10 w-full min-w-0 sm:w-[240px]">
              <SelectValue placeholder="Синхронізація" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SYNC_FILTER_ALL}>Усі переміщення</SelectItem>
              <SelectItem value={SYNC_FILTER_UNSYNCED}>
                Не синхронізовані з CRM
              </SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            className="h-10 w-full sm:w-auto"
            onClick={() => void loadTransfers()}
            disabled={isLoading}
            aria-busy={isLoading}
          >
            {isLoading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Оновлення…
              </>
            ) : (
              "Оновити з CRM"
            )}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-lg">Разом за період</CardTitle>
          <p className="text-sm text-muted-foreground">{routeLabel}</p>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <div className="text-2xl font-bold">
              {formatNumberWithUnit(totalAmount, "₴")}
            </div>
            <p className="text-xs text-muted-foreground">
              {filteredTransfers.length} переміщень за період
              {syncFilter === SYNC_FILTER_UNSYNCED
                ? " · не синхронізовані з CRM"
                : ""}
            </p>
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            Завантаження переміщень…
          </CardContent>
        </Card>
      ) : filteredTransfers.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            {syncFilter === SYNC_FILTER_UNSYNCED
              ? "Немає несинхронізованих переміщень за обраний період."
              : "Немає переміщень за обраний період. Створіть transfer у KeepinCRM між цими гаманцями або відправте банківську транзакцію з коментарем про сировину."}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="space-y-3">
            {paginatedTransfers.map((transfer) => {
              const displayComment =
                getFundTransferDisplayComment(transfer.comment) ??
                transfer.comment?.trim() ??
                null;
              return (
                <Card key={transfer.id}>
                  <CardContent className="py-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">
                          {formatDate(transfer.transferred_at)}
                        </span>
                        <Badge variant="secondary">
                          {transfer.bank_transaction_id ? "Банк" : "CRM"}
                        </Badge>
                        {!transfer.keepin_payment_id ? (
                          <Badge variant="outline">
                            Не синхронізовано з CRM
                          </Badge>
                        ) : null}
                      </div>
                      <div className="text-lg font-bold">
                        {formatNumberWithUnit(Number(transfer.amount), "₴")}
                      </div>
                      {displayComment ? (
                        <p className="text-sm text-muted-foreground pt-1">
                          <span className="font-medium text-foreground">Коментар: </span>
                          {displayComment}
                        </p>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between">
              <div className="text-sm text-muted-foreground">
                Показано {paginatedTransfers.length} з {filteredTransfers.length}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                  disabled={currentPage === 1}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-sm">
                  {currentPage} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                  disabled={currentPage === totalPages}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
