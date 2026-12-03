"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useMemo, Suspense } from "react";
import {
  createRawCostRepayment,
  deleteExpense,
  getRawRepayments,
  type RawRepaymentItem,
  updateRawRepayment,
} from "@/app/actions";
import {
  deleteRawAdditionalDebt,
  getRawAdditionalDebts,
  type RawAdditionalDebtItem,
} from "@/app/actions/raw-additional-debt";
import {
  getTrips,
  getTripsForExport,
  type TripListItem,
} from "@/app/trips/actions";
import { getVehicles, type Vehicle } from "@/app/vehicles/actions";
import { RawAdditionalDebtEditDialog } from "@/components/trips/raw-additional-debt-edit-dialog";
import { RawAdditionalDebtForm } from "@/components/trips/raw-additional-debt-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  ArrowLeft,
  Download,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import type { TripType } from "@/lib/trips/calc";
import {
  buildTripsCsv,
  buildTripsExportFilename,
  downloadCsvFile,
  filterTripsForExport,
} from "@/lib/trips/export";
import {
  buildRawDeliveryDebtByVehicle,
  RAW_UNALLOCATED_VEHICLE_LABEL,
} from "@/lib/debts/raw-delivery-debt";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { formatUah, formatKm, formatPercent } from "@/lib/format";
import { cn, dateToYYYYMMDD, getDateRangeForPeriod } from "@/lib/utils";
import { QuickActionsButton } from "@/components/quick-actions-button";
import { DeleteTripButton } from "@/components/delete-trip-button";
import { PreviousPageButton } from "@/components/previous-page-button";
import { useQueryTab } from "@/hooks/use-query-tab";

type StatusFilter = "" | "profit" | "breakeven" | "loss";
type PeriodFilter = "all" | "year" | "month" | "week";
type RepaymentPeriodFilter = "all" | "year";

const TRIPS_PAGE_TABS = ["commerce", "raw"] as const;
const DEFAULT_PERIOD_BY_TAB: Record<
  (typeof TRIPS_PAGE_TABS)[number],
  PeriodFilter
> = {
  commerce: "year",
  raw: "month",
};

function formatDate(s: string) {
  const d = new Date(s + "Z");
  return d.toLocaleDateString("uk-UA", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatTripDateRange(
  start: string | null | undefined,
  end: string | null | undefined,
  fallback: string | null,
): string {
  if (start && end && start !== end) {
    return `${formatDate(start)} — ${formatDate(end)}`;
  }
  if (start) return formatDate(start);
  if (fallback) return formatDate(fallback);
  return "—";
}

const tripTypeLabels: Record<string, string> = {
  raw: "Сировина",
  commerce: "Комерція",
};

function formatTripsCountLabel(shown: number, total: number): string {
  const word =
    shown === 1 ? "рейс" : shown > 1 && shown < 5 ? "рейси" : "рейсів";
  if (shown === total) {
    return `Показано ${total} ${word}.`;
  }
  return `Показано ${shown} з ${total} рейсів.`;
}

function tripStatus(profit: number | null): { icon: string; label: string } {
  if (profit == null) return { icon: "—", label: "—" };
  if (profit > 0) return { icon: "✅", label: "Прибуток" };
  if (profit === 0) return { icon: "⚠️", label: "Нуль" };
  return { icon: "❌", label: "Збиток" };
}

export default function TripsPage() {
  return (
    <Suspense
      fallback={
        <div className="container py-6 space-y-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <TripsPageContent />
    </Suspense>
  );
}

function TripsPageContent() {
  const router = useRouter();
  const [trips, setTrips] = useState<TripListItem[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [tripsTab, setTripsTab] = useQueryTab(TRIPS_PAGE_TABS, "commerce");
  const [periodByTab, setPeriodByTab] = useState<
    Record<(typeof TRIPS_PAGE_TABS)[number], PeriodFilter>
  >(DEFAULT_PERIOD_BY_TAB);
  const period = periodByTab[tripsTab];
  const setPeriod = (value: PeriodFilter) => {
    setPeriodByTab((prev) => ({ ...prev, [tripsTab]: value }));
  };
  const [selectedYear, setSelectedYear] = useState<number>(
    new Date().getFullYear(),
  );
  const [vehicleFilter, setVehicleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("");
  const [repaymentDate, setRepaymentDate] = useState("");
  const [repaymentAmount, setRepaymentAmount] = useState("");
  const [repaymentComment, setRepaymentComment] = useState("");
  const [repaymentVehicleId, setRepaymentVehicleId] = useState("");
  const [repaymentPeriodFilter, setRepaymentPeriodFilter] =
    useState<RepaymentPeriodFilter>("all");
  const [repaymentYear, setRepaymentYear] = useState<number>(
    new Date().getFullYear(),
  );
  const [repaymentSubmitting, setRepaymentSubmitting] = useState(false);
  const [repaymentsList, setRepaymentsList] = useState<RawRepaymentItem[]>([]);
  const [additionalDebtsList, setAdditionalDebtsList] = useState<
    RawAdditionalDebtItem[]
  >([]);
  const [editingAdditionalDebt, setEditingAdditionalDebt] =
    useState<RawAdditionalDebtItem | null>(null);
  const [deleteAdditionalDebtId, setDeleteAdditionalDebtId] = useState<
    number | null
  >(null);
  const [deleteAdditionalDebtSubmitting, setDeleteAdditionalDebtSubmitting] =
    useState(false);
  const [editingRepayment, setEditingRepayment] =
    useState<RawRepaymentItem | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editComment, setEditComment] = useState("");
  const [editVehicleId, setEditVehicleId] = useState("");
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [deleteRepaymentId, setDeleteRepaymentId] = useState<number | null>(
    null,
  );
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [repaymentPageSize, setRepaymentPageSize] = useState(5);
  const [repaymentPage, setRepaymentPage] = useState(1);
  const [exportingType, setExportingType] = useState<TripType | null>(null);

  const repaymentsSum = useMemo(
    () => repaymentsList.reduce((s, r) => s + r.amount, 0),
    [repaymentsList],
  );

  const additionalDebtsSum = useMemo(
    () => additionalDebtsList.reduce((s, r) => s + r.amount, 0),
    [additionalDebtsList],
  );

  const repaymentTotalPages = Math.max(
    1,
    Math.ceil(repaymentsList.length / repaymentPageSize),
  );
  const paginatedRepayments = useMemo(
    () =>
      repaymentsList.slice(
        (repaymentPage - 1) * repaymentPageSize,
        repaymentPage * repaymentPageSize,
      ),
    [repaymentsList, repaymentPage, repaymentPageSize],
  );

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    trips.forEach((trip) => {
      const rawDate = trip.trip_start_date ?? trip.trip_date;
      if (!rawDate) return;
      const year = new Date(rawDate).getFullYear();
      if (Number.isFinite(year)) years.add(year);
    });
    const currentYear = new Date().getFullYear();
    if (!years.has(currentYear)) years.add(currentYear);
    return Array.from(years).sort((a, b) => b - a);
  }, [trips]);

  const repaymentAvailableYears = useMemo(() => {
    const years = new Set<number>();
    trips.forEach((trip) => {
      if (trip.trip_type !== "raw") return;
      const rawDate = trip.trip_start_date ?? trip.trip_date;
      if (!rawDate) return;
      const year = new Date(rawDate).getFullYear();
      if (Number.isFinite(year)) years.add(year);
    });
    const currentYear = new Date().getFullYear();
    if (!years.has(currentYear)) years.add(currentYear);
    return Array.from(years).sort((a, b) => b - a);
  }, [trips]);

  const dateFrom = useMemo(
    () =>
      period === "all"
        ? undefined
        : dateToYYYYMMDD(
            getDateRangeForPeriod(period, selectedYear).startDate,
          ),
    [period, selectedYear],
  );
  const dateTo = useMemo(
    () =>
      period === "all"
        ? undefined
        : dateToYYYYMMDD(getDateRangeForPeriod(period, selectedYear).endDate),
    [period, selectedYear],
  );

  const repaymentYearRange = useMemo(
    () => getDateRangeForPeriod("year", repaymentYear),
    [repaymentYear],
  );
  const repaymentDateFrom = useMemo(
    () =>
      repaymentPeriodFilter === "year"
        ? dateToYYYYMMDD(repaymentYearRange.startDate)
        : undefined,
    [repaymentPeriodFilter, repaymentYearRange],
  );
  const repaymentDateTo = useMemo(
    () =>
      repaymentPeriodFilter === "year"
        ? dateToYYYYMMDD(repaymentYearRange.endDate)
        : undefined,
    [repaymentPeriodFilter, repaymentYearRange],
  );

  useEffect(() => {
    Promise.all([getTrips(), getVehicles()]).then(
      ([tripsData, vehiclesData]) => {
        setTrips(tripsData);
        setVehicles(vehiclesData ?? []);
        setIsLoading(false);
      },
    );
  }, []);

  const refetchRepayments = () =>
    getRawRepayments(repaymentDateFrom, repaymentDateTo).then(
      setRepaymentsList,
    );

  const refetchAdditionalDebts = () =>
    getRawAdditionalDebts(repaymentDateFrom, repaymentDateTo).then(
      setAdditionalDebtsList,
    );

  useEffect(() => {
    refetchRepayments();
    refetchAdditionalDebts();
  }, [repaymentDateFrom, repaymentDateTo]);

  useEffect(() => {
    if (repaymentPage > repaymentTotalPages) {
      setRepaymentPage(repaymentTotalPages);
    }
  }, [repaymentPage, repaymentTotalPages]);

  useEffect(() => {
    if (!editingRepayment) return;
    setEditDate(editingRepayment.date.slice(0, 10));
    setEditAmount(String(editingRepayment.amount));
    setEditComment(editingRepayment.description ?? "");
    setEditVehicleId(editingRepayment.vehicle_id ?? "");
  }, [editingRepayment]);

  const filteredTrips = useMemo(() => {
    return trips.filter((t) => {
      if (dateFrom && t.trip_date < dateFrom) return false;
      if (dateTo && t.trip_date > dateTo) return false;
      if (vehicleFilter && t.vehicle_id !== vehicleFilter) return false;
      if (statusFilter) {
        const p = t.profit_uah ?? 0;
        if (statusFilter === "profit" && p <= 0) return false;
        if (statusFilter === "breakeven" && p !== 0) return false;
        if (statusFilter === "loss" && p >= 0) return false;
      }
      return true;
    });
  }, [trips, dateFrom, dateTo, vehicleFilter, statusFilter]);

  const commerceTrips = useMemo(
    () => filteredTrips.filter((t) => t.trip_type === "commerce"),
    [filteredTrips],
  );
  const rawTrips = useMemo(
    () => filteredTrips.filter((t) => t.trip_type === "raw"),
    [filteredTrips],
  );
  const commerceTripsAll = useMemo(
    () => trips.filter((t) => t.trip_type === "commerce"),
    [trips],
  );
  const rawTripsAll = useMemo(
    () => trips.filter((t) => t.trip_type === "raw"),
    [trips],
  );

  const tripsListDescription = useMemo(() => {
    if (tripsTab === "commerce") {
      return formatTripsCountLabel(
        commerceTrips.length,
        commerceTripsAll.length,
      );
    }
    return formatTripsCountLabel(rawTrips.length, rawTripsAll.length);
  }, [
    tripsTab,
    commerceTrips.length,
    commerceTripsAll.length,
    rawTrips.length,
    rawTripsAll.length,
  ]);

  const commerceTotals = useMemo(() => {
    if (commerceTrips.length === 0) return null;
    let sumFreightUah = 0;
    let sumFuelCostUah = 0;
    let sumDriverCostUah = 0;
    let sumTotalCostsUah = 0;
    let sumProfitUah = 0;
    let sumProfitPerKmUah = 0;
    let sumRoiPercent = 0;
    let countRoi = 0;
    let countProfitPerKm = 0;
    for (const t of commerceTrips) {
      sumFreightUah += t.freight_uah ?? 0;
      sumFuelCostUah += t.fuel_cost_uah ?? 0;
      sumDriverCostUah += t.driver_cost_uah ?? 0;
      sumTotalCostsUah += t.total_costs_uah ?? 0;
      sumProfitUah += t.profit_uah ?? 0;
      if (t.profit_per_km_uah != null) {
        sumProfitPerKmUah += t.profit_per_km_uah;
        countProfitPerKm += 1;
      }
      if (t.roi_percent != null) {
        sumRoiPercent += t.roi_percent;
        countRoi += 1;
      }
    }
    return {
      sumFreightUah,
      sumFuelCostUah,
      sumDriverCostUah,
      sumTotalCostsUah,
      sumProfitUah,
      avgProfitPerKmUah:
        countProfitPerKm > 0 ? sumProfitPerKmUah / countProfitPerKm : null,
      avgRoiPercent: countRoi > 0 ? sumRoiPercent / countRoi : null,
    };
  }, [commerceTrips]);

  const rawTotals = useMemo(() => {
    if (rawTrips.length === 0) return null;
    let sumTotalCostsUah = 0;
    let sumBags = 0;
    for (const t of rawTrips) {
      sumTotalCostsUah += t.total_costs_uah ?? 0;
      sumBags += t.bags_count ?? 0;
    }
    const avgCostPerBagUah = sumBags > 0 ? sumTotalCostsUah / sumBags : null;
    return { sumTotalCostsUah, sumBags, avgCostPerBagUah };
  }, [rawTrips]);

  const rawTripsForRepaymentBlock = useMemo(() => {
    if (repaymentPeriodFilter === "all") return rawTripsAll;
    return rawTripsAll.filter((trip) => {
      const tripDay = trip.trip_start_date ?? trip.trip_date;
      const y = new Date(tripDay).getFullYear();
      return y === repaymentYear;
    });
  }, [rawTripsAll, repaymentPeriodFilter, repaymentYear]);

  const rawRepaymentTotals = useMemo(() => {
    const hasTrips = rawTripsForRepaymentBlock.length > 0;
    const hasAdditional = additionalDebtsSum > 0;
    if (!hasTrips && !hasAdditional) return null;
    let sumTripCostsUah = 0;
    let sumBags = 0;
    for (const t of rawTripsForRepaymentBlock) {
      sumTripCostsUah += t.total_costs_uah ?? 0;
      sumBags += t.bags_count ?? 0;
    }
    const sumTotalCostsUah = sumTripCostsUah + additionalDebtsSum;
    const avgCostPerBagUah = sumBags > 0 ? sumTripCostsUah / sumBags : null;
    return {
      sumTripCostsUah,
      sumTotalCostsUah,
      sumBags,
      avgCostPerBagUah,
    };
  }, [rawTripsForRepaymentBlock, additionalDebtsSum]);

  const vehicleNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const v of vehicles) {
      map[v.id] = v.name;
    }
    return map;
  }, [vehicles]);

  const rawDebtByVehicle = useMemo(() => {
    if (!rawRepaymentTotals) return null;
    return buildRawDeliveryDebtByVehicle({
      trips: rawTripsForRepaymentBlock.map((t) => ({
        vehicle_id: t.vehicle_id,
        vehicle_name: t.vehicle?.name ?? vehicleNamesById[t.vehicle_id] ?? null,
        total_costs_uah: t.total_costs_uah,
      })),
      repayments: repaymentsList,
      additionalDebts: additionalDebtsList.map((d) => ({
        vehicle_id: d.vehicle_id,
        vehicle_name: d.vehicle_name,
        amount: d.amount,
      })),
      vehicleNames: vehicleNamesById,
    });
  }, [
    rawRepaymentTotals,
    rawTripsForRepaymentBlock,
    repaymentsList,
    additionalDebtsList,
    vehicleNamesById,
  ]);

  const remainingRepaymentUah = rawRepaymentTotals
    ? rawRepaymentTotals.sumTotalCostsUah - repaymentsSum
    : 0;

  const handleExportTrips = async (tripType: TripType) => {
    const count =
      tripType === "commerce" ? commerceTrips.length : rawTrips.length;
    if (count === 0) {
      toast.error(
        tripType === "commerce"
          ? "Немає комерційних рейсів за обраними фільтрами"
          : "Немає рейсів сировини за обраними фільтрами",
      );
      return;
    }

    setExportingType(tripType);
    try {
      const allTrips = await getTripsForExport();
      const filtered = filterTripsForExport(allTrips, {
        dateFrom,
        dateTo,
        vehicleId: vehicleFilter || undefined,
        statusFilter,
        tripType,
      });
      if (filtered.length === 0) {
        toast.error("Немає рейсів для експорту");
        return;
      }
      const csv = buildTripsCsv(filtered);
      downloadCsvFile(
        buildTripsExportFilename(tripType, period, selectedYear),
        csv,
      );
      toast.success(
        `Експортовано ${filtered.length} ${filtered.length === 1 ? "рейс" : filtered.length < 5 ? "рейси" : "рейсів"}`,
      );
    } catch {
      toast.error("Не вдалося експортувати рейси");
    } finally {
      setExportingType(null);
    }
  };

  return (
    <div className="container py-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex-1">
          <div className="mb-4 flex items-center justify-between gap-4">
            <PreviousPageButton fallbackHref="/" />
            <QuickActionsButton />
          </div>
          <div className="flex items-center gap-2">
            <MapPin className="h-6 w-6" />
            <h1 className="text-2xl font-bold">Поїздки</h1>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            Список поїздок та прибутковість
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild>
            <Link href="/trips/new" className="gap-2">
              <Plus className="h-4 w-4" />
              Нова поїздка
            </Link>
          </Button>
        </div>
      </div>

      {isLoading ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Фільтри</CardTitle>
              <CardDescription>
                Обмежити список за датою, транспортом або статусом
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-end gap-4">
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-10 w-[140px]" />
                </div>
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-14" />
                  <Skeleton className="h-10 w-[140px]" />
                </div>
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-10 w-[160px]" />
                </div>
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-14" />
                  <Skeleton className="h-10 w-[140px]" />
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <Skeleton className="h-6 w-24" />
              <Skeleton className="h-4 w-80 mt-2" />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="inline-flex h-10 rounded-md bg-muted p-1 gap-1">
                <Skeleton className="h-8 w-[120px]" />
                <Skeleton className="h-8 w-[100px]" />
              </div>
              <div className="rounded-md border">
                <div className="flex border-b bg-muted/50">
                  <Skeleton className="h-10 flex-1 min-w-[80px]" />
                  <Skeleton className="h-10 flex-1 min-w-[100px]" />
                  <Skeleton className="h-10 flex-1 min-w-[90px]" />
                  <Skeleton className="h-10 flex-1 min-w-[80px]" />
                  <Skeleton className="h-10 flex-1 min-w-[70px]" />
                  <Skeleton className="h-10 flex-1 min-w-[80px]" />
                </div>
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="flex border-b last:border-0">
                    <Skeleton className="h-12 flex-1 min-w-[80px] rounded-none" />
                    <Skeleton className="h-12 flex-1 min-w-[100px] rounded-none" />
                    <Skeleton className="h-12 flex-1 min-w-[90px] rounded-none" />
                    <Skeleton className="h-12 flex-1 min-w-[80px] rounded-none" />
                    <Skeleton className="h-12 flex-1 min-w-[70px] rounded-none" />
                    <Skeleton className="h-12 flex-1 min-w-[80px] rounded-none" />
                  </div>
                ))}
              </div>
              <div className="rounded-lg border p-4 space-y-3">
                <Skeleton className="h-4 w-32" />
                <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-full" />
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      ) : trips.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <p className="mb-4">Немає поїздок</p>
            <Button asChild>
              <Link href="/trips/new" className="gap-2">
                <Plus className="h-4 w-4" />
                Додати поїздку
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Фільтри</CardTitle>
              <CardDescription>
                Обмежити список за періодом, транспортом або статусом
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-end gap-4">
                <div className="space-y-1.5 min-w-[120px]">
                  <Label className="text-xs text-muted-foreground">Рік</Label>
                  <Select
                    value={selectedYear.toString()}
                    disabled={period === "all"}
                    onValueChange={(value) =>
                      setSelectedYear(parseInt(value, 10))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Рік" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableYears.map((year) => (
                        <SelectItem key={year} value={year.toString()}>
                          {year}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">
                    Період
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant={period === "all" ? "default" : "outline"}
                      size="sm"
                      onClick={() => setPeriod("all")}
                    >
                      Увесь
                    </Button>
                    <Button
                      type="button"
                      variant={period === "year" ? "default" : "outline"}
                      size="sm"
                      onClick={() => setPeriod("year")}
                    >
                      Рік
                    </Button>
                    <Button
                      type="button"
                      variant={period === "month" ? "default" : "outline"}
                      size="sm"
                      onClick={() => setPeriod("month")}
                    >
                      Місяць
                    </Button>
                    <Button
                      type="button"
                      variant={period === "week" ? "default" : "outline"}
                      size="sm"
                      onClick={() => setPeriod("week")}
                    >
                      Тиждень
                    </Button>
                  </div>
                </div>
                <div className="space-y-1.5 min-w-[160px]">
                  <Label className="text-xs text-muted-foreground">
                    Транспорт
                  </Label>
                  <Select
                    value={vehicleFilter || "__all__"}
                    onValueChange={(v) =>
                      setVehicleFilter(v === "__all__" ? "" : v)
                    }
                  >
                    <SelectTrigger id="vehicle-filter">
                      <SelectValue placeholder="Усі" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all__">Усі</SelectItem>
                      {vehicles.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5 min-w-[140px]">
                  <Label className="text-xs text-muted-foreground">
                    Статус
                  </Label>
                  <Select
                    value={statusFilter || "__all__"}
                    onValueChange={(v) =>
                      setStatusFilter(
                        (v === "__all__" ? "" : v) as StatusFilter,
                      )
                    }
                  >
                    <SelectTrigger id="status-filter">
                      <SelectValue placeholder="Усі" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all__">Усі</SelectItem>
                      <SelectItem value="profit">✅ Прибуток</SelectItem>
                      <SelectItem value="breakeven">⚠️ Нуль</SelectItem>
                      <SelectItem value="loss">❌ Збиток</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {(vehicleFilter || statusFilter) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setVehicleFilter("");
                      setStatusFilter("");
                    }}
                  >
                    Скинути
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1.5">
                <CardTitle>Рейси</CardTitle>
                <CardDescription>
                  {tripsListDescription} Клік по рядку — деталі та
                  редагування.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  exportingType !== null ||
                  (tripsTab === "commerce"
                    ? commerceTrips.length === 0
                    : rawTrips.length === 0)
                }
                aria-busy={exportingType === tripsTab}
                onClick={() => handleExportTrips(tripsTab)}
                className="gap-2 shrink-0"
              >
                {exportingType === tripsTab ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Експорт…
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    Експорт
                  </>
                )}
              </Button>
            </CardHeader>
            <CardContent>
              <Tabs
                value={tripsTab}
                onValueChange={(v) =>
                  v && setTripsTab(v as (typeof TRIPS_PAGE_TABS)[number])
                }
                className="w-full"
              >
                <TabsList className="grid w-full max-w-[280px] grid-cols-2">
                  <TabsTrigger value="commerce">
                    {tripTypeLabels.commerce} ({commerceTrips.length})
                  </TabsTrigger>
                  <TabsTrigger value="raw">
                    {tripTypeLabels.raw} ({rawTrips.length})
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="commerce" className="mt-4 space-y-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Дата</TableHead>
                        <TableHead>Назва</TableHead>
                        <TableHead>Транспорт</TableHead>
                        <TableHead className="text-right">Відстань</TableHead>
                        <TableHead className="text-right">Фрахт</TableHead>
                        <TableHead className="text-right">Витрати</TableHead>
                        <TableHead className="text-right">Прибуток</TableHead>
                        <TableHead className="text-right">ROI</TableHead>
                        <TableHead>Статус</TableHead>
                        <TableHead className="w-12">
                          <span className="sr-only">Дії</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {commerceTrips.map((t) => {
                        const status = tripStatus(t.profit_uah);
                        return (
                          <TableRow
                            key={t.id}
                            className="cursor-pointer"
                            onClick={() => router.push(`/trips/${t.id}`)}
                          >
                            <TableCell className="font-medium">
                              {formatTripDateRange(
                                t.trip_start_date,
                                t.trip_end_date,
                                t.trip_date,
                              )}
                            </TableCell>
                            <TableCell>{t.name?.trim() ?? "—"}</TableCell>
                            <TableCell>{t.vehicle?.name ?? "—"}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatKm(t.distance_km)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatUah(t.freight_uah)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatUah(t.total_costs_uah)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatUah(t.profit_uah)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatPercent(t.roi_percent)}
                            </TableCell>
                            <TableCell>
                              <span title={status.label}>{status.icon}</span>
                            </TableCell>
                            <TableCell
                              className="text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <DeleteTripButton
                                tripId={t.id}
                                tripName={t.name}
                                tripType={t.trip_type}
                                onDeleted={() =>
                                  setTrips((prev) =>
                                    prev.filter((trip) => trip.id !== t.id),
                                  )
                                }
                              />
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  {commerceTrips.length === 0 && (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      Немає комерційних рейсів за обраними фільтрами
                    </p>
                  )}
                  {commerceTotals && (
                    <div className="rounded-lg border p-4">
                      <h3 className="text-sm font-medium mb-3">
                        Підсумки (Комерція)
                      </h3>
                      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                        <div className="flex justify-between gap-2 py-2 border-b">
                          <span className="text-muted-foreground">
                            Фрахт (дохід)
                          </span>
                          <span className="tabular-nums font-medium">
                            {formatUah(commerceTotals.sumFreightUah)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2 py-2 border-b">
                          <span className="text-muted-foreground">Паливо</span>
                          <span className="tabular-nums">
                            {formatUah(commerceTotals.sumFuelCostUah)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2 py-2 border-b">
                          <span className="text-muted-foreground">Водій</span>
                          <span className="tabular-nums">
                            {formatUah(commerceTotals.sumDriverCostUah)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2 py-2 border-b">
                          <span className="text-muted-foreground">
                            Всього витрат
                          </span>
                          <span className="tabular-nums font-medium">
                            {formatUah(commerceTotals.sumTotalCostsUah)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2 py-2 border-b">
                          <span className="text-muted-foreground">
                            Прибуток
                          </span>
                          <span className="tabular-nums font-medium">
                            {formatUah(commerceTotals.sumProfitUah)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2 py-2 border-b">
                          <span className="text-muted-foreground">
                            Середній прибуток/км
                          </span>
                          <span className="tabular-nums">
                            {formatUah(commerceTotals.avgProfitPerKmUah)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2 py-2 border-b">
                          <span className="text-muted-foreground">
                            Середній ROI
                          </span>
                          <span className="tabular-nums">
                            {formatPercent(commerceTotals.avgRoiPercent)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </TabsContent>
                <TabsContent value="raw" className="mt-4 space-y-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Дата</TableHead>
                        <TableHead>Транспорт</TableHead>
                        <TableHead>Хто вніс</TableHead>
                        <TableHead className="text-right">Відстань</TableHead>
                        <TableHead className="text-right">Витрати</TableHead>
                        <TableHead className="text-right">Мішки</TableHead>
                        <TableHead className="text-right">Ціна мішка</TableHead>
                        <TableHead className="w-12">
                          <span className="sr-only">Дії</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rawTrips.map((t) => {
                        const costPerBag =
                          t.bags_count != null &&
                          t.bags_count >= 1 &&
                          t.total_costs_uah != null
                            ? t.total_costs_uah / t.bags_count
                            : null;
                        return (
                          <TableRow
                            key={t.id}
                            className="cursor-pointer"
                            onClick={() => router.push(`/trips/${t.id}`)}
                          >
                            <TableCell className="font-medium">
                              {formatTripDateRange(
                                t.trip_start_date,
                                t.trip_end_date,
                                t.trip_date,
                              )}
                            </TableCell>
                            <TableCell>{t.vehicle?.name ?? "—"}</TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {t.created_by_access?.display_name ?? "—"}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatKm(t.distance_km)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatUah(t.total_costs_uah)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {t.bags_count != null ? t.bags_count : "—"}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatUah(costPerBag)}
                            </TableCell>
                            <TableCell
                              className="text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <DeleteTripButton
                                tripId={t.id}
                                tripName={t.name}
                                tripType={t.trip_type}
                                onDeleted={() =>
                                  setTrips((prev) =>
                                    prev.filter((trip) => trip.id !== t.id),
                                  )
                                }
                              />
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  {rawTrips.length === 0 && (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      Немає рейсів «Сировина» за обраними фільтрами
                    </p>
                  )}
                  {rawTotals && (
                    <div className="rounded-lg border p-4">
                      <h3 className="text-sm font-medium mb-3">
                        Підсумки (Сировина)
                      </h3>
                      <div className="grid gap-4 sm:grid-cols-3">
                        <div className="rounded-lg border bg-muted/40 p-4">
                          <p className="text-xs text-muted-foreground mb-1">
                            Середня вартість доставки мішка
                          </p>
                          <p className="text-xl font-semibold tabular-nums">
                            {rawTotals.avgCostPerBagUah != null
                              ? formatUah(rawTotals.avgCostPerBagUah)
                              : "—"}
                          </p>
                        </div>
                        <div className="rounded-lg border bg-muted/40 p-4">
                          <p className="text-xs text-muted-foreground mb-1">
                            Всього мішків
                          </p>
                          <p className="text-xl font-semibold tabular-nums">
                            {rawTotals.sumBags}
                          </p>
                        </div>
                        <div className="rounded-lg border bg-muted/40 p-4">
                          <p className="text-xs text-muted-foreground mb-1">
                            Всього витрат на доставку
                          </p>
                          <p className="text-xl font-semibold tabular-nums">
                            {formatUah(rawTotals.sumTotalCostsUah)}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                  <Accordion
                    type="single"
                    collapsible
                    className="mt-4 w-full"
                  >
                    <AccordionItem
                      value="additional-debt"
                      className="rounded-lg border px-4"
                    >
                      <AccordionTrigger className="hover:no-underline">
                        Додатковий борг доставки
                        {additionalDebtsList.length > 0 &&
                          ` (${additionalDebtsList.length})`}
                      </AccordionTrigger>
                      <AccordionContent className="space-y-4">
                        <RawAdditionalDebtForm
                          vehicles={vehicles}
                          onCreated={() => {
                            refetchAdditionalDebts();
                          }}
                        />
                        {additionalDebtsList.length > 0 && (
                          <div className="overflow-x-auto -mx-1 px-1">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="whitespace-nowrap">
                                    Дата
                                  </TableHead>
                                  <TableHead className="whitespace-nowrap">
                                    Транспорт
                                  </TableHead>
                                  <TableHead className="text-right whitespace-nowrap">
                                    Сума
                                  </TableHead>
                                  <TableHead>Коментар</TableHead>
                                  <TableHead className="w-[60px] text-right">
                                    Дії
                                  </TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {additionalDebtsList.map((item) => (
                                  <TableRow key={item.id}>
                                    <TableCell className="tabular-nums whitespace-nowrap">
                                      {item.date_from === item.date_to
                                        ? formatDate(item.date_from)
                                        : `${formatDate(item.date_from)} — ${formatDate(item.date_to)}`}
                                    </TableCell>
                                    <TableCell className="max-w-[140px] truncate">
                                      {item.vehicle_name?.trim() || "—"}
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums font-medium whitespace-nowrap">
                                      {formatUah(item.amount)}
                                    </TableCell>
                                    <TableCell className="max-w-[180px] truncate text-muted-foreground">
                                      {item.comment?.trim() || "—"}
                                    </TableCell>
                                    <TableCell className="text-right">
                                      <div className="flex justify-end gap-1">
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          className="h-8 w-8"
                                          onClick={() =>
                                            setEditingAdditionalDebt(item)
                                          }
                                          aria-label="Редагувати додатковий борг доставки"
                                        >
                                          <Pencil className="h-4 w-4" />
                                        </Button>
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          className="h-8 w-8 text-destructive hover:text-destructive"
                                          onClick={() =>
                                            setDeleteAdditionalDebtId(item.id)
                                          }
                                          aria-label="Видалити додатковий борг доставки"
                                        >
                                          <Trash2 className="h-4 w-4" />
                                        </Button>
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        )}
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                  {rawRepaymentTotals && (
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      <div className="rounded-lg border bg-muted/40 p-4">
                        <div className="mb-3 flex flex-wrap items-end gap-3">
                          <div className="space-y-1.5">
                            <Label className="text-xs text-muted-foreground">
                              Період блоку
                            </Label>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  repaymentPeriodFilter === "all"
                                    ? "default"
                                    : "outline"
                                }
                                onClick={() => setRepaymentPeriodFilter("all")}
                              >
                                Весь період
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  repaymentPeriodFilter === "year"
                                    ? "default"
                                    : "outline"
                                }
                                onClick={() => setRepaymentPeriodFilter("year")}
                              >
                                Рік
                              </Button>
                            </div>
                          </div>
                          {repaymentPeriodFilter === "year" && (
                            <div className="space-y-1.5 min-w-[120px]">
                              <Label className="text-xs text-muted-foreground">
                                Обраний рік
                              </Label>
                              <Select
                                value={String(repaymentYear)}
                                onValueChange={(v) =>
                                  setRepaymentYear(parseInt(v, 10))
                                }
                              >
                                <SelectTrigger className="h-9">
                                  <SelectValue placeholder="Рік" />
                                </SelectTrigger>
                                <SelectContent>
                                  {repaymentAvailableYears.map((year) => (
                                    <SelectItem key={year} value={String(year)}>
                                      {year}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          )}
                        </div>
                        <h3 className="text-sm font-medium mb-3">
                          Залишилось погасити
                        </h3>
                        <div className="space-y-2 text-sm">
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground">
                              Витрати на рейси
                            </span>
                            <span className="tabular-nums font-medium">
                              {formatUah(rawRepaymentTotals.sumTripCostsUah)}
                            </span>
                          </div>
                          {additionalDebtsSum > 0 && (
                            <div className="flex justify-between gap-2">
                              <span className="text-muted-foreground">
                                Додаткові борги доставки
                              </span>
                              <span className="tabular-nums font-medium">
                                {formatUah(additionalDebtsSum)}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground">
                              Всього витрат
                            </span>
                            <span className="tabular-nums font-medium">
                              {formatUah(rawRepaymentTotals.sumTotalCostsUah)}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground">
                              Погашено
                            </span>
                            <span className="tabular-nums font-medium">
                              {formatUah(repaymentsSum)}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2 border-t pt-2">
                            <span className="font-medium">
                              Залишилось погасити
                            </span>
                            <span
                              className={cn(
                                "tabular-nums font-semibold",
                                remainingRepaymentUah < 0 && "text-destructive",
                              )}
                            >
                              {formatUah(remainingRepaymentUah)}
                            </span>
                          </div>
                          {rawDebtByVehicle &&
                            (rawDebtByVehicle.vehicles.length > 0 ||
                              rawDebtByVehicle.unallocatedRepaidUah > 0) && (
                              <div className="space-y-1.5 border-t pt-2">
                                <span className="text-xs text-muted-foreground">
                                  По авто
                                </span>
                                {rawDebtByVehicle.vehicles.map((row) => (
                                  <div
                                    key={row.vehicleId}
                                    className="flex justify-between gap-2"
                                  >
                                    <span className="text-muted-foreground truncate">
                                      {row.vehicleName}
                                    </span>
                                    <span
                                      className={cn(
                                        "tabular-nums font-medium shrink-0",
                                        row.remainingAmountUah < 0 &&
                                          "text-destructive",
                                      )}
                                    >
                                      {formatUah(row.remainingAmountUah)}
                                    </span>
                                  </div>
                                ))}
                                {rawDebtByVehicle.unallocatedRepaidUah > 0 && (
                                  <div className="flex justify-between gap-2">
                                    <span className="text-muted-foreground truncate">
                                      {RAW_UNALLOCATED_VEHICLE_LABEL}
                                    </span>
                                    <span className="tabular-nums font-medium shrink-0 text-muted-foreground">
                                      погашено{" "}
                                      {formatUah(
                                        rawDebtByVehicle.unallocatedRepaidUah,
                                      )}
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}
                        </div>
                      </div>
                      <div className="rounded-lg border p-4">
                        <h3 className="text-sm font-medium mb-3">
                          Погасити доставку
                        </h3>
                        <form
                          className="space-y-4"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const amount = Number(repaymentAmount);
                            if (!repaymentDate.trim()) {
                              toast.error("Оберіть дату");
                              return;
                            }
                            if (!repaymentVehicleId.trim()) {
                              toast.error("Оберіть транспорт");
                              return;
                            }
                            if (!(amount > 0)) {
                              toast.error("Вкажіть суму більше нуля");
                              return;
                            }
                            setRepaymentSubmitting(true);
                            const result = await createRawCostRepayment(
                              repaymentDate,
                              amount,
                              repaymentComment,
                              repaymentVehicleId,
                            );
                            setRepaymentSubmitting(false);
                            if (result.ok) {
                              if (result.crmWarning) {
                                toast.warning(result.crmWarning);
                              } else {
                                toast.success("Погашення збережено і проведено в CRM");
                              }
                              setRepaymentDate("");
                              setRepaymentAmount("");
                              setRepaymentComment("");
                              setRepaymentVehicleId("");
                              refetchRepayments();
                            } else {
                              toast.error(result.error);
                            }
                          }}
                        >
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-1.5 min-w-0">
                              <Label
                                htmlFor="repayment-vehicle"
                                className="text-xs text-muted-foreground"
                              >
                                Транспорт
                              </Label>
                              <Select
                                value={repaymentVehicleId || undefined}
                                onValueChange={setRepaymentVehicleId}
                                disabled={repaymentSubmitting}
                              >
                                <SelectTrigger
                                  id="repayment-vehicle"
                                  className="h-10 w-full"
                                >
                                  <SelectValue placeholder="Оберіть авто" />
                                </SelectTrigger>
                                <SelectContent>
                                  {vehicles.map((v) => (
                                    <SelectItem key={v.id} value={v.id}>
                                      {v.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1.5 min-w-0">
                              <Label
                                htmlFor="repayment-date"
                                className="text-xs text-muted-foreground"
                              >
                                Дата
                              </Label>
                              <Input
                                id="repayment-date"
                                type="date"
                                value={repaymentDate}
                                onChange={(e) =>
                                  setRepaymentDate(e.target.value)
                                }
                                disabled={repaymentSubmitting}
                                className="h-10 w-full"
                              />
                            </div>
                            <div className="space-y-1.5 min-w-0">
                              <Label
                                htmlFor="repayment-amount"
                                className="text-xs text-muted-foreground"
                              >
                                Сума погашення (грн)
                              </Label>
                              <Input
                                id="repayment-amount"
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step={0.01}
                                placeholder="0.00"
                                value={repaymentAmount}
                                onChange={(e) =>
                                  setRepaymentAmount(e.target.value)
                                }
                                disabled={repaymentSubmitting}
                                className="h-10 w-full"
                              />
                            </div>
                            <div className="space-y-1.5 min-w-0">
                              <Label
                                htmlFor="repayment-comment"
                                className="text-xs text-muted-foreground"
                              >
                                Коментар
                              </Label>
                              <Input
                                id="repayment-comment"
                                value={repaymentComment}
                                onChange={(e) =>
                                  setRepaymentComment(e.target.value)
                                }
                                placeholder="Необов'язково"
                                disabled={repaymentSubmitting}
                                className="h-10 w-full"
                              />
                            </div>
                          </div>
                          <div className="flex justify-stretch sm:justify-end">
                            <Button
                              type="submit"
                              disabled={repaymentSubmitting}
                              aria-busy={repaymentSubmitting}
                              className="h-10 w-full sm:w-auto"
                            >
                              {repaymentSubmitting ? (
                                <>
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  Збереження…
                                </>
                              ) : (
                                "Погасити"
                              )}
                            </Button>
                          </div>
                        </form>
                      </div>
                    </div>
                  )}
                  {rawRepaymentTotals && (
                    <Accordion
                      type="single"
                      collapsible
                      className="mt-4 w-full"
                    >
                      <AccordionItem
                        value="repayments"
                        className="rounded-lg border px-4"
                      >
                        <AccordionTrigger className="hover:no-underline">
                          Погашення
                          {repaymentsList.length > 0 &&
                            ` (${repaymentsList.length})`}
                        </AccordionTrigger>
                        <AccordionContent>
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
                            <span className="text-sm text-muted-foreground">
                              Погашення за обраний період
                            </span>
                            <Select
                              value={String(repaymentPageSize)}
                              onValueChange={(v) => {
                                setRepaymentPageSize(Number(v));
                                setRepaymentPage(1);
                              }}
                            >
                              <SelectTrigger className="w-[72px] h-8">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="5">5</SelectItem>
                                <SelectItem value="10">10</SelectItem>
                                <SelectItem value="25">25</SelectItem>
                                <SelectItem value="50">50</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          {repaymentsList.length === 0 ? (
                            <p className="text-sm text-muted-foreground py-4">
                              Немає погашень за обраний період
                            </p>
                          ) : (
                            <>
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead>Дата</TableHead>
                                    <TableHead>Транспорт</TableHead>
                                    <TableHead className="text-right">
                                      Сума
                                    </TableHead>
                                    <TableHead>Коментар</TableHead>
                                    <TableHead className="w-[100px] text-right">
                                      Дії
                                    </TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {paginatedRepayments.map((item) => (
                                    <TableRow key={item.id}>
                                      <TableCell className="tabular-nums">
                                        {formatDate(
                                          item.date.startsWith("20")
                                            ? item.date.slice(0, 10)
                                            : item.date,
                                        )}
                                      </TableCell>
                                      <TableCell className="max-w-[160px] truncate">
                                        {item.vehicle_name?.trim() ||
                                          RAW_UNALLOCATED_VEHICLE_LABEL}
                                      </TableCell>
                                      <TableCell className="text-right tabular-nums font-medium">
                                        {formatUah(item.amount)}
                                      </TableCell>
                                      <TableCell className="max-w-[200px] truncate text-muted-foreground">
                                        {item.description.trim() || "—"}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        <div className="flex justify-end gap-1">
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-8 w-8"
                                            onClick={() =>
                                              setEditingRepayment(item)
                                            }
                                            aria-label="Редагувати"
                                          >
                                            <Pencil className="h-4 w-4" />
                                          </Button>
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-8 w-8 text-destructive hover:text-destructive"
                                            onClick={() =>
                                              setDeleteRepaymentId(item.id)
                                            }
                                            aria-label="Видалити"
                                          >
                                            <Trash2 className="h-4 w-4" />
                                          </Button>
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                              {repaymentTotalPages > 1 && (
                                <div className="p-2 border-t">
                                  <Pagination>
                                    <PaginationContent className="flex-wrap justify-center gap-1">
                                      <PaginationItem>
                                        <PaginationPrevious
                                          href="#"
                                          onClick={(e) => {
                                            e.preventDefault();
                                            setRepaymentPage((p) =>
                                              Math.max(1, p - 1),
                                            );
                                          }}
                                          aria-disabled={repaymentPage <= 1}
                                          className={
                                            repaymentPage <= 1
                                              ? "pointer-events-none opacity-50"
                                              : ""
                                          }
                                        />
                                      </PaginationItem>
                                      {Array.from(
                                        { length: repaymentTotalPages },
                                        (_, i) => i + 1,
                                      ).map((p) => (
                                        <PaginationItem key={p}>
                                          <PaginationLink
                                            href="#"
                                            onClick={(e) => {
                                              e.preventDefault();
                                              setRepaymentPage(p);
                                            }}
                                            isActive={repaymentPage === p}
                                          >
                                            {p}
                                          </PaginationLink>
                                        </PaginationItem>
                                      ))}
                                      <PaginationItem>
                                        <PaginationNext
                                          href="#"
                                          onClick={(e) => {
                                            e.preventDefault();
                                            setRepaymentPage((p) =>
                                              Math.min(
                                                repaymentTotalPages,
                                                p + 1,
                                              ),
                                            );
                                          }}
                                          aria-disabled={
                                            repaymentPage >= repaymentTotalPages
                                          }
                                          className={
                                            repaymentPage >= repaymentTotalPages
                                              ? "pointer-events-none opacity-50"
                                              : ""
                                          }
                                        />
                                      </PaginationItem>
                                    </PaginationContent>
                                  </Pagination>
                                </div>
                              )}
                            </>
                          )}
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  )}
                  <Dialog
                    open={!!editingRepayment}
                    onOpenChange={(open) => {
                      if (!open) setEditingRepayment(null);
                    }}
                  >
                    <DialogContent className="sm:max-w-[440px]">
                      <DialogHeader>
                        <DialogTitle>Редагувати погашення</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4 py-4">
                        <div className="space-y-2">
                          <Label>Транспорт</Label>
                          <Select
                            value={editVehicleId || "__unallocated__"}
                            onValueChange={(v) =>
                              setEditVehicleId(
                                v === "__unallocated__" ? "" : v,
                              )
                            }
                            disabled={editSubmitting}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Оберіть авто" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__unallocated__">
                                {RAW_UNALLOCATED_VEHICLE_LABEL}
                              </SelectItem>
                              {vehicles.map((v) => (
                                <SelectItem key={v.id} value={v.id}>
                                  {v.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="edit-date">Дата</Label>
                          <Input
                            id="edit-date"
                            type="date"
                            value={editDate}
                            onChange={(e) => setEditDate(e.target.value)}
                            disabled={editSubmitting}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="edit-amount">Сума (грн)</Label>
                          <Input
                            id="edit-amount"
                            type="number"
                            min={0}
                            step={0.01}
                            value={editAmount}
                            onChange={(e) => setEditAmount(e.target.value)}
                            disabled={editSubmitting}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="edit-comment">Коментар</Label>
                          <Textarea
                            id="edit-comment"
                            rows={3}
                            value={editComment}
                            onChange={(e) => setEditComment(e.target.value)}
                            placeholder="Необов'язково"
                            disabled={editSubmitting}
                          />
                        </div>
                      </div>
                      <DialogFooter>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={editSubmitting}
                          onClick={() => setEditingRepayment(null)}
                        >
                          Скасувати
                        </Button>
                        <Button
                          type="button"
                          disabled={editSubmitting}
                          aria-busy={editSubmitting}
                          onClick={async () => {
                            if (!editingRepayment) return;
                            const amount = Number(editAmount);
                            if (!editDate.trim()) {
                              toast.error("Оберіть дату");
                              return;
                            }
                            if (!(amount > 0)) {
                              toast.error("Вкажіть суму більше нуля");
                              return;
                            }
                            setEditSubmitting(true);
                            const result = await updateRawRepayment(
                              editingRepayment.id,
                              editDate,
                              amount,
                              editComment,
                              editVehicleId || null,
                            );
                            setEditSubmitting(false);
                            if (result.ok) {
                              toast.success("Погашення оновлено");
                              setEditingRepayment(null);
                              refetchRepayments();
                            } else {
                              toast.error(result.error);
                            }
                          }}
                        >
                          {editSubmitting ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Збереження…
                            </>
                          ) : (
                            "Зберегти"
                          )}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                  <AlertDialog
                    open={deleteRepaymentId !== null}
                    onOpenChange={(open) => {
                      if (!open) setDeleteRepaymentId(null);
                    }}
                  >
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Видалити погашення?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Цю дію не можна скасувати. Запис про погашення буде
                          видалено.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Скасувати</AlertDialogCancel>
                        <Button
                          variant="destructive"
                          disabled={deleteSubmitting}
                          onClick={async () => {
                            if (deleteRepaymentId === null) return;
                            setDeleteSubmitting(true);
                            try {
                              await deleteExpense(deleteRepaymentId);
                              toast.success("Погашення видалено");
                              setDeleteRepaymentId(null);
                              refetchRepayments();
                            } catch {
                              toast.error("Помилка при видаленні");
                            } finally {
                              setDeleteSubmitting(false);
                            }
                          }}
                        >
                          {deleteSubmitting ? "Видалення…" : "Видалити"}
                        </Button>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <RawAdditionalDebtEditDialog
                    debt={editingAdditionalDebt}
                    vehicles={vehicles}
                    onOpenChange={(open) => {
                      if (!open) setEditingAdditionalDebt(null);
                    }}
                    onUpdated={() => {
                      refetchAdditionalDebts();
                    }}
                  />
                  <AlertDialog
                    open={deleteAdditionalDebtId !== null}
                    onOpenChange={(open) => {
                      if (!open) setDeleteAdditionalDebtId(null);
                    }}
                  >
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          Видалити додатковий борг доставки?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          Цю дію не можна скасувати. Борг зникне із залишку
                          погашення та зі сторінки Витрати → Борги.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Скасувати</AlertDialogCancel>
                        <Button
                          variant="destructive"
                          disabled={deleteAdditionalDebtSubmitting}
                          aria-busy={deleteAdditionalDebtSubmitting}
                          onClick={async () => {
                            if (deleteAdditionalDebtId === null) return;
                            const idToDelete = deleteAdditionalDebtId;
                            setDeleteAdditionalDebtSubmitting(true);
                            try {
                              const result =
                                await deleteRawAdditionalDebt(idToDelete);
                              if (!result.ok) {
                                toast.error(result.error);
                                return;
                              }
                              toast.success("Додатковий борг доставки видалено");
                              setDeleteAdditionalDebtId(null);
                              setAdditionalDebtsList((prev) =>
                                prev.filter((d) => d.id !== idToDelete),
                              );
                            } catch {
                              toast.error("Помилка при видаленні");
                            } finally {
                              setDeleteAdditionalDebtSubmitting(false);
                            }
                          }}
                        >
                          {deleteAdditionalDebtSubmitting ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Видалення…
                            </>
                          ) : (
                            "Видалити"
                          )}
                        </Button>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </TabsContent>
              </Tabs>
              {filteredTrips.length === 0 && trips.length > 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  За обраними фільтрами рейсів не знайдено
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
