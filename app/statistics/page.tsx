"use client";

import { useState, useEffect, useMemo, Suspense } from "react";
import Link from "next/link";
import {
  getBarkShipmentsTotal,
  getBarkShipmentsBreakdown,
  type BarkShipmentsBreakdown,
  type StatisticsDateRange,
} from "@/app/actions";
import {
  getCrmDealProfitabilityStats,
  backfillCrmShippedDealMetricsFromKeepinAction,
  type CrmDealProfitabilityStats,
} from "@/app/actions/crm-profitability";
import { getStatisticsPageData } from "@/app/statistics/actions";
import { PACKING_BAG_PRODUCT_NAME } from "@/lib/packing-bags/packing-bag-purchase";
import {
  COST_SHIFT_WAGE_CATEGORY_NAMES,
  HOURLY_WAGE_CATEGORY_NAME,
  LOADING_COUNT_CATEGORY_NAME,
  PRODUCT_LOADING_CATEGORY_NAME,
} from "@/lib/expenses/constants";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ArrowLeft,
  BarChart,
  Calendar as CalendarIcon,
  Loader2,
  Package,
  PieChart,
  RefreshCw,
  Sparkles,
  Truck,
  TrendingUp,
} from "lucide-react";
import type {
  ShiftWithDetails,
  Product,
  ProductCategory,
  Employee,
} from "@/lib/types";
import {
  prorateMonthlyAmountForDateRange,
  sumManagerMonthlySalaries,
} from "@/lib/statistics/management-salary";
import {
  AVERAGE_PRODUCTION_MONTHS_BACK,
  averageMonthlyProductionBags,
  monthlyOverheadPerBag,
} from "@/lib/statistics/fixed-overhead";
import { sumProductionRewardMetrics } from "@/lib/statistics/production-reward";
import { resolveCostMetricsPeriod } from "@/lib/statistics/cost-metrics-period";
import {
  buildStatisticsFractionExport,
  FINE_BARK_DISCOUNT_PERCENT,
  FINE_BARK_PRODUCT_NAME,
  MAIN_BARK_FRACTION_NAMES,
  RAW_TRIP_ROLLING_MONTHS,
  SCREENING_BARK_FRACTION_NAMES,
  SCREENING_SALE_DISCOUNT_PERCENT,
  screeningDomesticSalePriceUah,
  screeningExportSalePriceUah,
} from "@/lib/statistics/fraction-cost";
import {
  parseFixedOverheadSettings,
  parseMonthlyOverheadInput,
  serializeFixedOverheadSettings,
  STATISTICS_FIXED_OVERHEAD_STORAGE_KEY,
} from "@/lib/statistics/fixed-overhead-settings";
import { parseNumericInput } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useQueryTab } from "@/hooks/use-query-tab";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar as CalendarRangePicker } from "@/components/ui/calendar";
import {
  cn,
  dateToYYYYMMDD,
  formatDate,
  formatNumber,
  formatNumberWithUnit,
  getDateRangeForPeriod,
  formatPercentage,
  inclusiveCalendarDaysBetween,
} from "@/lib/utils";
import { uk } from "date-fns/locale";
import {
  LineChart,
  Line,
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { QuickActionsButton } from "@/components/quick-actions-button";
import { PreviousPageButton } from "@/components/previous-page-button";
import { ProductionAiPanel } from "@/components/ai/production-ai-panel";
import { canUseAiAssistant } from "@/lib/ai/access";
import type { UserRole } from "@/lib/auth/roles";
import {
  Tooltip as UiTooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  SUGGESTED_EUR_PER_BAG,
  SUGGESTED_PRICE_MARKUP_PERCENT,
  convertUahToEur,
  convertEurToUah,
  suggestedSellingPriceFromEurPerBag,
  suggestedSellingPriceUah,
} from "@/lib/exchange/nbu-rates";
import {
  readNbuEurRateForToday,
  readStoredNbuEurRate,
  writeNbuEurRateForToday,
} from "@/lib/exchange/nbu-eur-daily-client";

const STATISTICS_PAGE_TABS = ["cost", "production", "profitability", "ai"] as const;
type StatisticsPageTab = (typeof STATISTICS_PAGE_TABS)[number];

type SuggestedPriceMode = "markup_percent" | "eur_per_bag";

type PeriodFilter = "year" | "month" | "week";

/** Запасний курс євро, якщо курс НБУ недоступний. */
const FALLBACK_EUR_UAH_RATE = 48.43;

type FractionExportRow = {
  id: string | number;
  name: string;
  reward: number | null;
  costPerBag: number | null;
  markupUah: number | null;
  eurAddUah: number | null;
  domesticPrice: number | null;
  exportPrice: number | null;
  note?: string;
};

function EurWithUahReference({
  uah,
  eurUahRate,
  loading,
  emphasize = false,
}: {
  uah: number | null;
  eurUahRate: number | null;
  loading: boolean;
  emphasize?: boolean;
}) {
  if (loading) return <>…</>;
  if (uah == null || eurUahRate == null || eurUahRate <= 0) return <>—</>;
  return (
    <>
      <span className={emphasize ? "font-medium text-primary" : undefined}>
        {formatNumberWithUnit(convertUahToEur(uah, eurUahRate), "€", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}
      </span>
      <span className="block text-xs font-normal text-muted-foreground">
        {formatNumberWithUnit(uah, "₴")}
      </span>
    </>
  );
}

function FractionExportBlock({
  title,
  rows,
  markupPercent,
  eurPerBag,
  eurUahRate,
  nbuRatesLoading,
  variant = "markup",
}: {
  title: string;
  rows: FractionExportRow[];
  markupPercent: number;
  eurPerBag: number;
  eurUahRate: number | null;
  nbuRatesLoading: boolean;
  variant?: "markup" | "screening";
}) {
  const isScreening = variant === "screening";

  return (
    <div className="rounded-lg border border-primary/15 bg-background/60 p-3">
      <p className="mb-2 text-sm font-medium">{title}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-2 pr-3 font-normal">Фракція</th>
              <th className="py-2 pr-3 text-right font-normal">Собівартість</th>
              {isScreening ? (
                <th className="py-2 pr-3 text-right font-normal">
                  Відпускна ціна −{formatNumber(SCREENING_SALE_DISCOUNT_PERCENT)}%
                </th>
              ) : (
                <>
                  <th className="py-2 pr-3 text-right font-normal">
                    Націнка {formatNumber(markupPercent)}%
                  </th>
                  <th className="py-2 pr-3 text-right font-normal">
                    {formatNumberWithUnit(eurPerBag, "€")}
                  </th>
                </>
              )}
              <th className="py-2 text-right font-normal">
                {isScreening ? "Експортна ціна" : "Експорт"}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={isScreening ? 4 : 5}
                  className="py-3 text-muted-foreground"
                >
                  Немає даних
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-t border-primary/10">
                  <td className="py-2 pr-3">
                    {row.name}
                    <span className="block text-xs text-muted-foreground">
                      {row.note ??
                        (row.reward != null
                          ? `винагорода ${formatNumberWithUnit(row.reward, "₴")}`
                          : "—")}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    <EurWithUahReference
                      uah={row.costPerBag}
                      eurUahRate={eurUahRate}
                      loading={nbuRatesLoading}
                    />
                  </td>
                  {isScreening ? (
                    <td className="py-2 pr-3 text-right tabular-nums">
                      <EurWithUahReference
                        uah={row.domesticPrice}
                        eurUahRate={eurUahRate}
                        loading={nbuRatesLoading}
                      />
                    </td>
                  ) : (
                    <>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        <EurWithUahReference
                          uah={row.markupUah}
                          eurUahRate={eurUahRate}
                          loading={nbuRatesLoading}
                        />
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        <EurWithUahReference
                          uah={row.eurAddUah}
                          eurUahRate={eurUahRate}
                          loading={nbuRatesLoading}
                        />
                      </td>
                    </>
                  )}
                  <td className="py-2 text-right tabular-nums">
                    <EurWithUahReference
                      uah={row.exportPrice}
                      eurUahRate={eurUahRate}
                      loading={nbuRatesLoading}
                      emphasize
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type SupplierDeliveryLike = {
  quantity: number;
  price_per_unit: number | null;
  created_at: string;
};

type ExpenseLike = {
  amount: number;
  date: string;
  category?: {
    name?: string | null;
  } | null;
};

type TripLike = {
  trip_type: string | null;
  total_costs_uah: number | null;
  bags_count: number | null;
  trip_start_date: string | null;
  trip_date: string;
};

function StatisticsLoadingFallback() {
  return (
    <div className="container py-6">
      <div className="mb-6">
        <Skeleton className="h-4 w-12" />
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <Skeleton className="h-8 w-64 mb-2" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Skeleton className="h-10 w-[120px]" />
          <Skeleton className="h-9 w-14" />
          <Skeleton className="h-9 w-16" />
          <Skeleton className="h-9 w-20" />
        </div>
      </div>
      <Skeleton className="h-10 w-80 mb-6" />
      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4 mb-8">
        {[1, 2, 3, 4].map((i) => (
          <Card key={i}>
            <CardHeader className="pb-2">
              <Skeleton className="h-5 w-40 mb-2" />
              <Skeleton className="h-4 w-56" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-10 w-24" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

export default function StatisticsPage() {
  return (
    <Suspense fallback={<StatisticsLoadingFallback />}>
      <StatisticsPageContent />
    </Suspense>
  );
}

function StatisticsPageContent() {
  const [activeTab, setActiveTab] = useQueryTab(
    STATISTICS_PAGE_TABS,
    "production"
  );
  const [canUseAi, setCanUseAi] = useState(false);
  const [period, setPeriod] = useState<PeriodFilter>("month");
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [shifts, setShifts] = useState<ShiftWithDetails[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [expenses, setExpenses] = useState<ExpenseLike[]>([]);
  const [supplierDeliveries, setSupplierDeliveries] = useState<SupplierDeliveryLike[]>(
    []
  );
  const [trips, setTrips] = useState<TripLike[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [latestPackingBagPriceUah, setLatestPackingBagPriceUah] = useState(0);
  const [barkShipmentsTotal, setBarkShipmentsTotal] = useState(0);
  const [barkShipmentsDetailOpen, setBarkShipmentsDetailOpen] = useState(false);
  const [barkShipmentsBreakdown, setBarkShipmentsBreakdown] =
    useState<BarkShipmentsBreakdown | null>(null);
  const [barkShipmentsDetailLoading, setBarkShipmentsDetailLoading] =
    useState(false);
  const [crmProfitability, setCrmProfitability] =
    useState<CrmDealProfitabilityStats | null>(null);
  const [crmProfitabilityLoading, setCrmProfitabilityLoading] = useState(false);
  const [crmBackfillPending, setCrmBackfillPending] = useState(false);
  const [crmBackfillMessage, setCrmBackfillMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [monthlyProductionChartOpen, setMonthlyProductionChartOpen] =
    useState(false);
  const [averageProductionChartOpen, setAverageProductionChartOpen] =
    useState(false);
  const [filterDateRange, setFilterDateRange] = useState<{
    from?: Date;
    to?: Date;
  }>({});
  const [selectedBarkFractions, setSelectedBarkFractions] = useState<string[]>(
    []
  );
  const [includeManagementSalaryInCost, setIncludeManagementSalaryInCost] =
    useState(false);
  const [monthlyTaxesInput, setMonthlyTaxesInput] = useState("5000");
  const [monthlyElectricityInput, setMonthlyElectricityInput] = useState("13000");
  const [fixedOverheadSettingsLoaded, setFixedOverheadSettingsLoaded] =
    useState(false);
  const [eurUahRate, setEurUahRate] = useState<number | null>(null);
  const [nbuExchangeDate, setNbuExchangeDate] = useState<string | null>(null);
  const [nbuRatesLoading, setNbuRatesLoading] = useState(true);
  const [nbuRatesError, setNbuRatesError] = useState<string | null>(null);
  const [customSellingPriceUahInput, setCustomSellingPriceUahInput] =
    useState("");
  const [customSellingPriceEurInput, setCustomSellingPriceEurInput] =
    useState("");
  const [suggestedPriceMode, setSuggestedPriceMode] =
    useState<SuggestedPriceMode>("markup_percent");
  const [suggestedMarkupPercentInput, setSuggestedMarkupPercentInput] = useState(
    String(SUGGESTED_PRICE_MARKUP_PERCENT)
  );
  const [suggestedEurPerBagInput, setSuggestedEurPerBagInput] = useState(
    String(SUGGESTED_EUR_PER_BAG)
  );

  const statsDateRange = useMemo((): StatisticsDateRange | null => {
    if (filterDateRange.from && filterDateRange.to) {
      return {
        start: dateToYYYYMMDD(filterDateRange.from),
        end: dateToYYYYMMDD(filterDateRange.to),
      };
    }
    return null;
  }, [filterDateRange.from, filterDateRange.to]);

  const statsDateRangeKey = statsDateRange
    ? `${statsDateRange.start}_${statsDateRange.end}`
    : "";

  useEffect(() => {
    if (!barkShipmentsDetailOpen) return;
    let cancelled = false;
    setBarkShipmentsBreakdown(null);
    setBarkShipmentsDetailLoading(true);
    (async () => {
      try {
        const data = await getBarkShipmentsBreakdown(
          period,
          selectedYear,
          statsDateRange
        );
        if (!cancelled) {
          setBarkShipmentsBreakdown(data);
        }
      } catch (e) {
        console.error(e);
        if (!cancelled) {
          setBarkShipmentsBreakdown({
            byProduct: [],
            timeSeries: [],
            chartCaption: "",
            usesMonthlyTimeBuckets: false,
          });
        }
      } finally {
        if (!cancelled) {
          setBarkShipmentsDetailLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [barkShipmentsDetailOpen, period, selectedYear, statsDateRangeKey]);

  useEffect(() => {
    let cancelled = false;

    const loadNbuRates = async () => {
      setNbuRatesLoading(true);
      setNbuRatesError(null);

      const cached = readNbuEurRateForToday();
      if (cached) {
        if (!cancelled) {
          setEurUahRate(cached.rate);
          setNbuExchangeDate(cached.exchangeDate);
          setNbuRatesLoading(false);
        }
        return;
      }

      try {
        const response = await fetch("/api/exchange-rate/nbu", {
          cache: "no-store",
        });
        const data = (await response.json()) as {
          ok?: boolean;
          eur?: { rate?: number; exchangeDate?: string | null };
          error?: string;
        };

        if (!response.ok || !data.ok || data.eur?.rate == null) {
          throw new Error(data.error ?? "Не вдалося отримати курс євро");
        }

        if (!cancelled) {
          setEurUahRate(data.eur.rate);
          setNbuExchangeDate(data.eur.exchangeDate ?? null);
          writeNbuEurRateForToday(
            data.eur.rate,
            data.eur.exchangeDate ?? null
          );
        }
      } catch (error) {
        if (!cancelled) {
          const fallback = readStoredNbuEurRate();
          if (fallback) {
            setEurUahRate(fallback.rate);
            setNbuExchangeDate(fallback.exchangeDate);
            setNbuRatesError(null);
          } else {
            setEurUahRate(null);
            setNbuExchangeDate(null);
            setNbuRatesError(
              error instanceof Error
                ? error.message
                : "Не вдалося отримати курс євро"
            );
          }
        }
      } finally {
        if (!cancelled) {
          setNbuRatesLoading(false);
        }
      }
    };

    void loadNbuRates();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/user/role");
        const data = (await response.json().catch(() => ({}))) as {
          role?: UserRole | null;
        };
        if (!cancelled) {
          setCanUseAi(canUseAiAssistant(data.role ?? null));
        }
      } catch {
        if (!cancelled) setCanUseAi(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!canUseAi && activeTab === "ai") {
      setActiveTab("production");
    }
  }, [canUseAi, activeTab, setActiveTab]);

  useEffect(() => {
    let cancelled = false;

    const loadPageData = async () => {
      setIsLoading(true);
      try {
        const data = await getStatisticsPageData();
        if (cancelled) return;

        setShifts(data.shifts);
        setProducts(data.products);
        setCategories(data.categories);
        setExpenses(data.expenses as ExpenseLike[]);
        setSupplierDeliveries(data.supplierDeliveries as SupplierDeliveryLike[]);
        setLatestPackingBagPriceUah(data.latestPackingBagPriceUah);
        setTrips(data.trips as TripLike[]);
        setEmployees(data.employees);
      } catch (error) {
        console.error("Помилка при завантаженні даних:", error);
        if (!cancelled) {
          setProducts([]);
          setCategories([]);
          setShifts([]);
          setExpenses([]);
          setSupplierDeliveries([]);
          setLatestPackingBagPriceUah(0);
          setTrips([]);
          setEmployees([]);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadPageData();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadBarkShipments = async () => {
      try {
        const barkShipped = await getBarkShipmentsTotal(
          period,
          selectedYear,
          statsDateRange
        );
        if (!cancelled) {
          setBarkShipmentsTotal(barkShipped?.totalShipped ?? 0);
        }
      } catch (error) {
        console.error("Помилка при завантаженні відвантажень кори:", error);
        if (!cancelled) {
          setBarkShipmentsTotal(0);
        }
      }
    };

    void loadBarkShipments();

    return () => {
      cancelled = true;
    };
  }, [period, selectedYear, statsDateRangeKey]);

  useEffect(() => {
    if (activeTab !== "profitability") return;
    let cancelled = false;
    setCrmProfitabilityLoading(true);
    void (async () => {
      try {
        const data = await getCrmDealProfitabilityStats(
          period,
          selectedYear,
          statsDateRange,
          eurUahRate
        );
        if (!cancelled) setCrmProfitability(data);
      } catch (error) {
        console.error("Помилка при завантаженні рентабельності CRM:", error);
        if (!cancelled) setCrmProfitability(null);
      } finally {
        if (!cancelled) setCrmProfitabilityLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, period, selectedYear, statsDateRangeKey, eurUahRate]);

  useEffect(() => {
    const settings = parseFixedOverheadSettings(
      localStorage.getItem(STATISTICS_FIXED_OVERHEAD_STORAGE_KEY)
    );
    setMonthlyTaxesInput(String(settings.monthlyTaxesUah));
    setMonthlyElectricityInput(String(settings.monthlyElectricityUah));
    setFixedOverheadSettingsLoaded(true);
  }, []);

  useEffect(() => {
    if (!fixedOverheadSettingsLoaded) return;

    localStorage.setItem(
      STATISTICS_FIXED_OVERHEAD_STORAGE_KEY,
      serializeFixedOverheadSettings({
        monthlyTaxesUah: parseMonthlyOverheadInput(monthlyTaxesInput),
        monthlyElectricityUah: parseMonthlyOverheadInput(monthlyElectricityInput),
      })
    );
  }, [
    fixedOverheadSettingsLoaded,
    monthlyTaxesInput,
    monthlyElectricityInput,
  ]);

  const neutralPalette = [
    "hsl(215, 32%, 48%)",
    "hsl(180, 28%, 44%)",
    "hsl(260, 30%, 52%)",
    "hsl(35, 36%, 48%)",
    "hsl(200, 28%, 42%)",
    "hsl(280, 28%, 50%)",
    "hsl(150, 30%, 46%)",
    "hsl(240, 32%, 50%)",
  ];

  const { startDate: periodStart, endDate: periodEnd } = useMemo(() => {
    if (statsDateRange) {
      const [ys, ms, ds] = statsDateRange.start
        .split("-")
        .map((x) => Number.parseInt(x, 10));
      const [ye, me, de] = statsDateRange.end
        .split("-")
        .map((x) => Number.parseInt(x, 10));
      return {
        startDate: new Date(ys, ms - 1, ds, 0, 0, 0, 0),
        endDate: new Date(ye, me - 1, de, 23, 59, 59, 999),
      };
    }
    return getDateRangeForPeriod(period, selectedYear);
  }, [statsDateRange, period, selectedYear]);
  const periodStartStr = dateToYYYYMMDD(periodStart);
  const periodEndStr = dateToYYYYMMDD(periodEnd);
  const monthlyTaxesUah = parseMonthlyOverheadInput(monthlyTaxesInput);
  const monthlyElectricityUah = parseMonthlyOverheadInput(monthlyElectricityInput);

  const { totalProduction, productionByCategory } = useMemo(() => {
    const productCategoryById = new Map(
      products.map((product) => [
        product.id,
        product.category?.name ?? "Без категорії",
      ])
    );

    let total = 0;
    const byCategory: Record<string, number> = {};

    shifts.forEach((shift) => {
      if (shift.status !== "completed") return;
      const day = shift.shift_date ? String(shift.shift_date).slice(0, 10) : "";
      if (!day || day < periodStartStr || day > periodEndStr) return;

      shift.production?.forEach((item) => {
        const quantity = Math.round(Number(item.quantity ?? 0));
        total += quantity;
        const categoryName =
          productCategoryById.get(item.product_id) ?? "Без категорії";
        byCategory[categoryName] = Math.round(
          (byCategory[categoryName] ?? 0) + quantity
        );
      });
    });

    return {
      totalProduction: Math.round(total),
      productionByCategory: byCategory,
    };
  }, [shifts, products, periodStartStr, periodEndStr]);

  const categoryColors: Record<string, string> = {
    "Без категорії": "hsl(var(--muted))",
  };

  const categoryNames = [
    ...new Set([
      ...categories.map((c) => c.name),
      ...Object.keys(productionByCategory),
    ]),
  ];
  categoryNames.forEach((name, index) => {
    if (!categoryColors[name]) {
      categoryColors[name] =
        neutralPalette[index % neutralPalette.length];
    }
  });

  const categoryPercentages: Record<string, number> = {};
  Object.entries(productionByCategory).forEach(([category, amount]) => {
    categoryPercentages[category] =
      totalProduction > 0 ? (amount / totalProduction) * 100 : 0;
  });

  const sortedCategories = Object.entries(productionByCategory).sort(
    (a, b) => b[1] - a[1]
  );

  const previousPeriodRange = useMemo(() => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const rangeDays =
      Math.floor((periodEnd.getTime() - periodStart.getTime()) / DAY_MS) + 1;
    const prevEnd = new Date(periodStart);
    prevEnd.setDate(prevEnd.getDate() - 1);
    prevEnd.setHours(23, 59, 59, 999);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevEnd.getDate() - rangeDays + 1);
    prevStart.setHours(0, 0, 0, 0);
    return { prevStart, prevEnd };
  }, [periodStart, periodEnd]);

  const toDayKey = (value?: string | null): string => {
    if (!value) return "";
    return String(value).slice(0, 10);
  };

  const isDayInRange = (day: string, startDay: string, endDay: string) => {
    if (!day) return false;
    return day >= startDay && day <= endDay;
  };

  const sumRawTripsCostsInRange = (startDay: string, endDay: string) =>
    trips.reduce((sum, trip) => {
      if (trip.trip_type !== "raw") return sum;
      const day = toDayKey(trip.trip_start_date || trip.trip_date);
      if (!isDayInRange(day, startDay, endDay)) return sum;
      return sum + Number(trip.total_costs_uah ?? 0);
    }, 0);

  const sumBagsInRange = (startDay: string, endDay: string) =>
    trips.reduce((sum, trip) => {
      if (trip.trip_type !== "raw") return sum;
      const day = toDayKey(trip.trip_start_date || trip.trip_date);
      if (!isDayInRange(day, startDay, endDay)) return sum;
      return sum + Number(trip.bags_count ?? 0);
    }, 0);

  const sumPurchaseCostsInRange = (startDay: string, endDay: string) =>
    supplierDeliveries.reduce((sum, delivery) => {
      const day = toDayKey(delivery.created_at);
      if (!isDayInRange(day, startDay, endDay)) return sum;
      const amount =
        Number(delivery.quantity ?? 0) * Number(delivery.price_per_unit ?? 0);
      return amount > 0 ? sum + amount : sum;
    }, 0);

  const sumPurchaseBagsInRange = (startDay: string, endDay: string) =>
    supplierDeliveries.reduce((sum, delivery) => {
      const day = toDayKey(delivery.created_at);
      if (!isDayInRange(day, startDay, endDay)) return sum;
      return sum + Number(delivery.quantity ?? 0);
    }, 0);

  const getAveragePurchaseCostPerBagInRange = (
    startDay: string,
    endDay: string
  ): number | null => {
    let totalCost = 0;
    let totalBags = 0;

    for (const delivery of supplierDeliveries) {
      const day = toDayKey(delivery.created_at);
      if (!isDayInRange(day, startDay, endDay)) continue;
      const quantity = Number(delivery.quantity ?? 0);
      const price = Number(delivery.price_per_unit ?? 0);
      if (quantity <= 0 || !Number.isFinite(price) || price <= 0) continue;
      totalCost += quantity * price;
      totalBags += quantity;
    }

    if (totalBags <= 0) return null;
    return totalCost / totalBags;
  };

  const getAverageTripCostPerBagInRange = (
    startDay: string,
    endDay: string
  ): number | null => {
    let totalCost = 0;
    let totalBags = 0;

    for (const trip of trips) {
      if (trip.trip_type !== "raw") continue;
      const day = toDayKey(trip.trip_start_date || trip.trip_date);
      if (!isDayInRange(day, startDay, endDay)) continue;
      const bags = Number(trip.bags_count ?? 0);
      const costs = Number(trip.total_costs_uah ?? 0);
      if (bags < 1 || !Number.isFinite(costs) || costs <= 0) continue;
      totalCost += costs;
      totalBags += bags;
    }

    if (totalBags <= 0) return null;
    return totalCost / totalBags;
  };

  const sumWageCategoryCostsInRange = (
    startDay: string,
    endDay: string,
    categoryName: string
  ) =>
    expenses.reduce((sum, expense) => {
      const day = toDayKey(expense.date);
      if (!isDayInRange(day, startDay, endDay)) return sum;
      if (String(expense.category?.name ?? "").trim() !== categoryName) return sum;
      return sum + Number(expense.amount ?? 0);
    }, 0);

  const sumHourlyWageCostsInRange = (startDay: string, endDay: string) =>
    COST_SHIFT_WAGE_CATEGORY_NAMES.reduce(
      (sum, categoryName) =>
        sum + sumWageCategoryCostsInRange(startDay, endDay, categoryName),
      0
    );

  const sumProducedQuantityInRange = (startDay: string, endDay: string) =>
    shifts.reduce((sum, shift) => {
      if (shift.status !== "completed") return sum;
      const day = toDayKey(shift.shift_date);
      if (!isDayInRange(day, startDay, endDay)) return sum;
      const producedInShift =
        shift.production?.reduce(
          (acc, item) => acc + Number(item.quantity ?? 0),
          0
        ) ?? 0;
      return sum + producedInShift;
    }, 0);

  const productRewardById = useMemo(() => {
    const map = new Map<number, number>();
    for (const product of products) {
      const reward = Number(product.reward ?? 0);
      if (Number.isFinite(reward)) map.set(product.id, reward);
    }
    return map;
  }, [products]);

  const getProductionRewardMetricsInRange = (startDay: string, endDay: string) =>
    sumProductionRewardMetrics(shifts, startDay, endDay, {
      toDayKey,
      isDayInRange,
      productRewardById,
    });

  const managementSalaryMonthlyTotal = useMemo(
    () => sumManagerMonthlySalaries(employees),
    [employees]
  );

  const computeTotalCostPerBagForRange = (
    startDay: string,
    endDay: string,
    referenceEndDay: string = endDay
  ): number | null => {
    const hourlyWageCosts = sumHourlyWageCostsInRange(startDay, endDay);
    const producedQuantity = sumProducedQuantityInRange(startDay, endDay);
    const productionRewardPerBag = getProductionRewardMetricsInRange(
      startDay,
      endDay
    ).averagePerBag;
    const managementSalaryCosts = prorateMonthlyAmountForDateRange(
      managementSalaryMonthlyTotal,
      startDay,
      endDay
    );
    const avgProduction = averageMonthlyProductionBags(shifts, referenceEndDay);
    const taxesPerBag = monthlyOverheadPerBag(monthlyTaxesUah, avgProduction);
    const electricityPerBag = monthlyOverheadPerBag(
      monthlyElectricityUah,
      avgProduction
    );
    const purchaseCostPerBag = getAveragePurchaseCostPerBagInRange(startDay, endDay);
    const tripCostPerBag = getAverageTripCostPerBagInRange(startDay, endDay);
    if (purchaseCostPerBag == null || tripCostPerBag == null) return null;

    const hourlyWagePerBag =
      producedQuantity > 0 ? hourlyWageCosts / producedQuantity : 0;
    const managementSalaryPerBag =
      producedQuantity > 0 ? managementSalaryCosts / producedQuantity : 0;
    const managementSalaryPerBagInTotal = includeManagementSalaryInCost
      ? managementSalaryPerBag
      : 0;

    return (
      purchaseCostPerBag +
      tripCostPerBag +
      productionRewardPerBag +
      hourlyWagePerBag +
      taxesPerBag +
      electricityPerBag +
      managementSalaryPerBagInTotal +
      latestPackingBagPriceUah
    );
  };

  /**
   * Якщо за обраний період немає закупок/поїздок «Сировина» або немає випуску
   * (винагорода + З.П. змін) — беремо попередній діапазон тієї ж довжини.
   */
  const costMetricsPeriod = useMemo(
    () =>
      resolveCostMetricsPeriod({
        startDay: periodStartStr,
        endDay: periodEndStr,
        prevStartDay: dateToYYYYMMDD(previousPeriodRange.prevStart),
        prevEndDay: dateToYYYYMMDD(previousPeriodRange.prevEnd),
        hasMaterialCosts: (from, to) =>
          getAveragePurchaseCostPerBagInRange(from, to) != null &&
          getAverageTripCostPerBagInRange(from, to) != null,
        hasProduction: (from, to) => sumProducedQuantityInRange(from, to) > 0,
      }),
    [
      periodStartStr,
      periodEndStr,
      previousPeriodRange,
      supplierDeliveries,
      trips,
      shifts,
    ]
  );

  const currentPeriodCostMetrics = useMemo(() => {
    const { startDay, endDay } = costMetricsPeriod;
    const periodAverageMonthlyProduction = averageMonthlyProductionBags(
      shifts,
      endDay
    );

    const purchaseCosts = sumPurchaseCostsInRange(startDay, endDay);
    const purchaseBags = sumPurchaseBagsInRange(startDay, endDay);
    const rawTripCosts = sumRawTripsCostsInRange(startDay, endDay);
    const tripBags = sumBagsInRange(startDay, endDay);
    const accountingWageCosts = sumWageCategoryCostsInRange(
      startDay,
      endDay,
      HOURLY_WAGE_CATEGORY_NAME
    );
    const productLoadingWageCosts = sumWageCategoryCostsInRange(
      startDay,
      endDay,
      PRODUCT_LOADING_CATEGORY_NAME
    );
    const loadingCountWageCosts = sumWageCategoryCostsInRange(
      startDay,
      endDay,
      LOADING_COUNT_CATEGORY_NAME
    );
    const hourlyWageCosts =
      accountingWageCosts + productLoadingWageCosts + loadingCountWageCosts;
    const producedQuantity = sumProducedQuantityInRange(startDay, endDay);
    const taxesCosts = prorateMonthlyAmountForDateRange(
      monthlyTaxesUah,
      startDay,
      endDay
    );
    const electricityCosts = prorateMonthlyAmountForDateRange(
      monthlyElectricityUah,
      startDay,
      endDay
    );
    const managementSalaryCosts = prorateMonthlyAmountForDateRange(
      managementSalaryMonthlyTotal,
      startDay,
      endDay
    );
    const purchaseCostPerBag = getAveragePurchaseCostPerBagInRange(startDay, endDay);
    const tripCostPerBag = getAverageTripCostPerBagInRange(startDay, endDay);
    const productionRewardMetrics = getProductionRewardMetricsInRange(
      startDay,
      endDay
    );
    const perBag = (amount: number) =>
      producedQuantity > 0 ? amount / producedQuantity : 0;
    const accountingWagePerBag = perBag(accountingWageCosts);
    const productLoadingWagePerBag = perBag(productLoadingWageCosts);
    const loadingCountWagePerBag = perBag(loadingCountWageCosts);
    const hourlyWagePerBag = perBag(hourlyWageCosts);
    const taxesPerBag = monthlyOverheadPerBag(
      monthlyTaxesUah,
      periodAverageMonthlyProduction
    );
    const electricityPerBag = monthlyOverheadPerBag(
      monthlyElectricityUah,
      periodAverageMonthlyProduction
    );
    const managementSalaryPerBag = perBag(managementSalaryCosts);
    const totalCostPerBag = computeTotalCostPerBagForRange(startDay, endDay);

    return {
      purchaseCosts,
      purchaseBags,
      rawTripCosts,
      tripBags,
      producedQuantity,
      accountingWageCosts,
      productLoadingWageCosts,
      loadingCountWageCosts,
      hourlyWageCosts,
      productionRewardCosts: productionRewardMetrics.totalRewardUah,
      taxesCosts,
      electricityCosts,
      managementSalaryCosts,
      averageMonthlyProduction: periodAverageMonthlyProduction,
      purchaseCostPerBag,
      tripCostPerBag,
      averageRewardPerBag: productionRewardMetrics.averagePerBag,
      accountingWagePerBag,
      productLoadingWagePerBag,
      loadingCountWagePerBag,
      hourlyWagePerBag,
      taxesPerBag,
      electricityPerBag,
      managementSalaryPerBag,
      packingBagFromLatestTx: latestPackingBagPriceUah,
      totalCostPerBag,
    };
  }, [
    costMetricsPeriod,
    expenses,
    includeManagementSalaryInCost,
    managementSalaryMonthlyTotal,
    monthlyTaxesUah,
    monthlyElectricityUah,
    productRewardById,
    supplierDeliveries,
    trips,
    latestPackingBagPriceUah,
    shifts,
  ]);

  const rawTripDeliveryComparison = useMemo(() => {
    const [, monthPart] = costMetricsPeriod.endDay.split("-");
    const year = Number.parseInt(costMetricsPeriod.endDay.slice(0, 4), 10);
    const month = Number.parseInt(monthPart, 10);
    if (!Number.isFinite(year) || !Number.isFinite(month)) return null;

    const currentMonthStart = new Date(year, month - 1, 1);
    const currentMonthEnd = new Date(year, month, 0);
    const rollingStart = new Date(year, month - 1 - RAW_TRIP_ROLLING_MONTHS, 1);
    const rollingEnd = new Date(year, month - 1, 0);
    const previousRollingStart = new Date(
      year,
      month - 2 - RAW_TRIP_ROLLING_MONTHS,
      1
    );
    const previousRollingEnd = new Date(year, month - 2, 0);
    const currentStartDay = dateToYYYYMMDD(currentMonthStart);
    const currentEndDay = dateToYYYYMMDD(currentMonthEnd);
    const rollingStartDay = dateToYYYYMMDD(rollingStart);
    const rollingEndDay = dateToYYYYMMDD(rollingEnd);
    const previousRollingStartDay = dateToYYYYMMDD(previousRollingStart);
    const previousRollingEndDay = dateToYYYYMMDD(previousRollingEnd);

    return {
      currentMonthPerBag: getAverageTripCostPerBagInRange(
        currentStartDay,
        currentEndDay
      ),
      rollingPerBag: getAverageTripCostPerBagInRange(
        rollingStartDay,
        rollingEndDay
      ),
      previousRollingPerBag: getAverageTripCostPerBagInRange(
        previousRollingStartDay,
        previousRollingEndDay
      ),
      currentStartDay,
      currentEndDay,
      rollingStartDay,
      rollingEndDay,
      previousRollingStartDay,
      previousRollingEndDay,
    };
  }, [costMetricsPeriod.endDay, trips]);

  const previousPeriodCostMetrics = useMemo(() => {
    const { startDay, endDay } = costMetricsPeriod;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const [ys, ms, ds] = startDay.split("-").map((x) => Number.parseInt(x, 10));
    const [ye, me, de] = endDay.split("-").map((x) => Number.parseInt(x, 10));
    const start = new Date(ys, ms - 1, ds, 0, 0, 0, 0);
    const end = new Date(ye, me - 1, de, 0, 0, 0, 0);
    const rangeDays =
      Math.floor((end.getTime() - start.getTime()) / DAY_MS) + 1;
    const prevEnd = new Date(start);
    prevEnd.setDate(prevEnd.getDate() - 1);
    prevEnd.setHours(23, 59, 59, 999);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevEnd.getDate() - rangeDays + 1);
    prevStart.setHours(0, 0, 0, 0);

    return {
      totalCostPerBag: computeTotalCostPerBagForRange(
        dateToYYYYMMDD(prevStart),
        dateToYYYYMMDD(prevEnd)
      ),
    };
  }, [
    costMetricsPeriod,
    expenses,
    includeManagementSalaryInCost,
    managementSalaryMonthlyTotal,
    monthlyTaxesUah,
    monthlyElectricityUah,
    productRewardById,
    supplierDeliveries,
    trips,
    latestPackingBagPriceUah,
    shifts,
  ]);

  const getChangePercent = (current: number | null, previous: number | null) => {
    if (current == null || previous == null || previous === 0) return null;
    return ((current - previous) / previous) * 100;
  };

  const totalDeltaPercent = getChangePercent(
    currentPeriodCostMetrics.totalCostPerBag,
    previousPeriodCostMetrics.totalCostPerBag
  );

  const suggestedMarkupPercent = useMemo(() => {
    const normalized = suggestedMarkupPercentInput
      .replace(/\s/g, "")
      .replace(",", ".");
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) && parsed >= 0
      ? parsed
      : SUGGESTED_PRICE_MARKUP_PERCENT;
  }, [suggestedMarkupPercentInput]);

  const suggestedEurPerBag = useMemo(() => {
    const normalized = suggestedEurPerBagInput
      .replace(/\s/g, "")
      .replace(",", ".");
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : SUGGESTED_EUR_PER_BAG;
  }, [suggestedEurPerBagInput]);

  const costPerBagWithoutTripDelivery =
    currentPeriodCostMetrics.purchaseCostPerBag == null
      ? null
      : currentPeriodCostMetrics.purchaseCostPerBag +
        (currentPeriodCostMetrics.averageRewardPerBag ?? 0) +
        (currentPeriodCostMetrics.hourlyWagePerBag ?? 0) +
        (currentPeriodCostMetrics.taxesPerBag ?? 0) +
        (currentPeriodCostMetrics.electricityPerBag ?? 0) +
        (includeManagementSalaryInCost
          ? (currentPeriodCostMetrics.managementSalaryPerBag ?? 0)
          : 0) +
        (currentPeriodCostMetrics.packingBagFromLatestTx ?? 0);

  const suggestedPriceForDelivery = (deliveryPerBag: number | null) => {
    if (costPerBagWithoutTripDelivery == null || deliveryPerBag == null) return null;
    const costPerBag = costPerBagWithoutTripDelivery + deliveryPerBag;
    if (suggestedPriceMode === "markup_percent") {
      return suggestedSellingPriceUah(costPerBag, suggestedMarkupPercent);
    }
    if (eurUahRate == null) return null;
    return suggestedSellingPriceFromEurPerBag(
      costPerBag,
      suggestedEurPerBag,
      eurUahRate,
      suggestedMarkupPercent
    );
  };

  const suggestedPriceCurrentMonthDelivery = suggestedPriceForDelivery(
    rawTripDeliveryComparison?.currentMonthPerBag ?? null
  );
  const suggestedPriceRollingDelivery = suggestedPriceForDelivery(
    rawTripDeliveryComparison?.rollingPerBag ?? null
  );
  const suggestedPriceEurRate = nbuRatesLoading
    ? null
    : (eurUahRate ?? FALLBACK_EUR_UAH_RATE);
  const suggestedPriceEurRateIsFallback = !nbuRatesLoading && eurUahRate == null;

  const statisticsFractionExport = buildStatisticsFractionExport(
    {
      shifts,
      products,
      expenses,
      supplierDeliveries,
      trips,
      employees,
      latestPackingBagPriceUah,
    },
    {
      periodStart: periodStartStr,
      periodEnd: periodEndStr,
      monthlyTaxesUah,
      monthlyElectricityUah,
      includeManagementSalaryInCost,
    }
  );
  const fractionCostByName = new Map(
    statisticsFractionExport.groups.flatMap((group) =>
      group.items.map((item) => [item.name, item.costPerBagUah] as const)
    )
  );

  const fractionExportRows = products
    .filter((product) => {
      if (product.name === PACKING_BAG_PRODUCT_NAME) return false;
      if (product.name === FINE_BARK_PRODUCT_NAME) return false;
      if (!product.name.toLocaleLowerCase("uk-UA").includes("кора")) return false;
      const reward = Number(product.reward);
      return Number.isFinite(reward);
    })
    .sort((a, b) => a.name.localeCompare(b.name, "uk"))
    .map((product) => {
      const reward = Number(product.reward);
      const costPerBag = fractionCostByName.get(product.name) ?? null;
      const isScreening = (
        SCREENING_BARK_FRACTION_NAMES as readonly string[]
      ).includes(product.name);
      const domesticPrice =
        costPerBag == null
          ? null
          : isScreening
            ? screeningDomesticSalePriceUah(costPerBag)
            : suggestedSellingPriceUah(costPerBag, suggestedMarkupPercent);
      const exportPrice =
        costPerBag == null || eurUahRate == null || domesticPrice == null
          ? null
          : isScreening
            ? screeningExportSalePriceUah(
                domesticPrice,
                suggestedEurPerBag,
                eurUahRate
              )
            : suggestedSellingPriceFromEurPerBag(
                costPerBag,
                suggestedEurPerBag,
                eurUahRate,
                suggestedMarkupPercent
              );
      return {
        id: product.id,
        name: product.name,
        reward,
        costPerBag,
        markupUah:
          costPerBag == null || domesticPrice == null
            ? null
            : domesticPrice - costPerBag,
        eurAddUah:
          domesticPrice == null || exportPrice == null
            ? null
            : exportPrice - domesticPrice,
        domesticPrice,
        exportPrice,
      };
    });

  const pickFractionRows = (names: readonly string[]) =>
    names.flatMap((name) => {
      const row = fractionExportRows.find((item) => item.name === name);
      return row ? [row] : [];
    });

  const screeningExportRows = pickFractionRows(SCREENING_BARK_FRACTION_NAMES);
  const mainExportRows = pickFractionRows(MAIN_BARK_FRACTION_NAMES);

  const fineBarkMarkupPercent = Math.max(
    0,
    suggestedMarkupPercent - FINE_BARK_DISCOUNT_PERCENT
  );
  const fineBarkProduct = products.find(
    (product) => product.name === FINE_BARK_PRODUCT_NAME
  );
  const fineBarkReward = Number(fineBarkProduct?.reward);
  const fineBarkRewardValue = Number.isFinite(fineBarkReward) ? fineBarkReward : null;
  const fineBarkCost = fractionCostByName.get(FINE_BARK_PRODUCT_NAME) ?? null;
  const fineBarkPriceWithMarkup =
    fineBarkCost == null
      ? null
      : suggestedSellingPriceUah(fineBarkCost, fineBarkMarkupPercent);
  const fineBarkExportPrice =
    fineBarkCost == null || eurUahRate == null
      ? null
      : suggestedSellingPriceFromEurPerBag(
          fineBarkCost,
          suggestedEurPerBag,
          eurUahRate,
          fineBarkMarkupPercent
        );

  const fineBarkExportRow: FractionExportRow = {
    id: fineBarkProduct?.id ?? "fine-bark",
    name: FINE_BARK_PRODUCT_NAME,
    reward: fineBarkRewardValue,
    costPerBag: fineBarkCost,
    markupUah:
      fineBarkCost == null || fineBarkPriceWithMarkup == null
        ? null
        : fineBarkPriceWithMarkup - fineBarkCost,
    eurAddUah:
      fineBarkPriceWithMarkup == null || fineBarkExportPrice == null
        ? null
        : fineBarkExportPrice - fineBarkPriceWithMarkup,
    domesticPrice: fineBarkPriceWithMarkup,
    exportPrice: fineBarkExportPrice,
    note:
      fineBarkRewardValue != null
        ? `винагорода ${formatNumberWithUnit(fineBarkRewardValue, "₴")} · ${formatNumber(suggestedMarkupPercent)}% − ${formatNumber(FINE_BARK_DISCOUNT_PERCENT)}%`
        : undefined,
  };

  const customSellingPriceUah = useMemo(() => {
    const normalized = customSellingPriceUahInput
      .replace(/\s/g, "")
      .replace(",", ".");
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [customSellingPriceUahInput]);

  const customSellingPriceEurFromUah =
    customSellingPriceUah != null && eurUahRate != null
      ? convertUahToEur(customSellingPriceUah, eurUahRate)
      : null;

  const customSellingPriceEur = useMemo(() => {
    const normalized = customSellingPriceEurInput
      .replace(/\s/g, "")
      .replace(",", ".");
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [customSellingPriceEurInput]);

  const customSellingPriceUahFromEur =
    customSellingPriceEur != null && eurUahRate != null
      ? convertEurToUah(customSellingPriceEur, eurUahRate)
      : null;

  const totalCostPerBagEur =
    currentPeriodCostMetrics.totalCostPerBag != null && eurUahRate != null
      ? convertUahToEur(currentPeriodCostMetrics.totalCostPerBag, eurUahRate)
      : null;

  const totalCostPerBagWithRollingDelivery =
    costPerBagWithoutTripDelivery != null &&
    rawTripDeliveryComparison?.rollingPerBag != null
      ? costPerBagWithoutTripDelivery + rawTripDeliveryComparison.rollingPerBag
      : null;

  const totalCostPerBagWithRollingDeliveryEur =
    totalCostPerBagWithRollingDelivery != null && eurUahRate != null
      ? convertUahToEur(totalCostPerBagWithRollingDelivery, eurUahRate)
      : null;

  const totalCostPerBagWithPreviousRollingDelivery =
    costPerBagWithoutTripDelivery != null &&
    rawTripDeliveryComparison?.previousRollingPerBag != null
      ? costPerBagWithoutTripDelivery +
        rawTripDeliveryComparison.previousRollingPerBag
      : null;

  const formatWindowDelta = (current: number | null, previous: number | null) => {
    if (current == null || previous == null) return null;
    const delta = current - previous;
    const sign = delta > 0 ? "+" : "";
    const amount = `${sign}${formatNumber(delta, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} грн`;
    if (previous === 0) return amount;
    const percent = (delta / previous) * 100;
    const percentSign = percent > 0 ? "+" : "";
    return `${amount} (${percentSign}${formatPercentage(percent, 1)})`;
  };

  const managementSalaryPerBagForStructure = includeManagementSalaryInCost
    ? (currentPeriodCostMetrics.managementSalaryPerBag ?? 0)
    : 0;

  const shiftWagePerBagTotal =
    (currentPeriodCostMetrics.accountingWagePerBag ?? 0) +
    (currentPeriodCostMetrics.productLoadingWagePerBag ?? 0) +
    (currentPeriodCostMetrics.loadingCountWagePerBag ?? 0);
  const structureTotal =
    (currentPeriodCostMetrics.purchaseCostPerBag ?? 0) +
    (currentPeriodCostMetrics.tripCostPerBag ?? 0) +
    (currentPeriodCostMetrics.averageRewardPerBag ?? 0) +
    shiftWagePerBagTotal +
    (currentPeriodCostMetrics.taxesPerBag ?? 0) +
    (currentPeriodCostMetrics.electricityPerBag ?? 0) +
    managementSalaryPerBagForStructure +
    (currentPeriodCostMetrics.packingBagFromLatestTx ?? 0);
  const structurePercent = (value: number) =>
    structureTotal > 0 ? (value / structureTotal) * 100 : 0;
  const structureRows = [
    {
      label: "Середня вартість мішка із закупок",
      value: currentPeriodCostMetrics.purchaseCostPerBag ?? 0,
    },
    {
      label: "Середня вартість мішка з поїздок",
      value: currentPeriodCostMetrics.tripCostPerBag ?? 0,
    },
    {
      label: "Винагорода на мішок (середня за випуск)",
      value: currentPeriodCostMetrics.averageRewardPerBag ?? 0,
    },
    {
      id: "shiftWages",
      label: "З.П. змін на мішок",
      value: shiftWagePerBagTotal,
      children: [
        {
          label: HOURLY_WAGE_CATEGORY_NAME,
          value: currentPeriodCostMetrics.accountingWagePerBag ?? 0,
        },
        {
          label: PRODUCT_LOADING_CATEGORY_NAME,
          value: currentPeriodCostMetrics.productLoadingWagePerBag ?? 0,
        },
        {
          label: LOADING_COUNT_CATEGORY_NAME,
          value: currentPeriodCostMetrics.loadingCountWagePerBag ?? 0,
        },
      ],
    },
    {
      label: "Податки на мішок",
      value: currentPeriodCostMetrics.taxesPerBag ?? 0,
    },
    {
      label: "Електроенергія на мішок",
      value: currentPeriodCostMetrics.electricityPerBag ?? 0,
    },
    {
      id: "managementSalary",
      label: "Оклади керівництва на мішок",
      value: managementSalaryPerBagForStructure,
    },
    {
      label: `«${PACKING_BAG_PRODUCT_NAME}» (остання закупівля)`,
      value: currentPeriodCostMetrics.packingBagFromLatestTx ?? 0,
    },
  ]
    .map((item) => ({
      ...item,
      percent: structurePercent(item.value),
      children: item.children?.map((child) => ({
        ...child,
        percent: structurePercent(child.value),
      })),
    }))
    .sort((a, b) => b.value - a.value);

  const shiftsInPeriod = useMemo(() => {
    return shifts.filter((shift) => {
      if (shift.status !== "completed") return false;
      const d = shift.shift_date
        ? String(shift.shift_date).slice(0, 10)
        : "";
      return d >= periodStartStr && d <= periodEndStr;
    });
  }, [shifts, periodStartStr, periodEndStr]);

  const shiftsWithProduction = shiftsInPeriod.length;
  const averageProductionPerShift =
    shiftsWithProduction > 0 ? totalProduction / shiftsWithProduction : 0;

  const periodLabel = useMemo(() => {
    if (statsDateRange) {
      const fmt = (ymd: string) => {
        const [y, m, d] = ymd.split("-").map((x) => Number.parseInt(x, 10));
        return `${String(d).padStart(2, "0")}.${String(m).padStart(2, "0")}.${y}`;
      };
      return `${fmt(statsDateRange.start)} — ${fmt(statsDateRange.end)}`;
    }
    if (period === "year") return `Рік ${selectedYear}`;
    if (period === "month") {
      const monthNames = [
        "Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень",
        "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень",
      ];
      return `${monthNames[new Date().getMonth()]} ${selectedYear}`;
    }
    return "Поточний тиждень";
  }, [period, selectedYear, statsDateRange]);

  const productionChartUsesMonthlyBuckets = useMemo(() => {
    if (!statsDateRange) return true;
    return (
      inclusiveCalendarDaysBetween(statsDateRange.start, statsDateRange.end) > 45
    );
  }, [statsDateRange]);

  // Функція для отримання назв місяців українською
  const getMonthName = (monthIndex: number): string => {
    const months = [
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
    ];
    return months[monthIndex];
  };

  const monthlyCostPerBagChartRange = useMemo(() => {
    if (statsDateRange) {
      return { start: statsDateRange.start, end: statsDateRange.end };
    }
    return {
      start: `${selectedYear}-01-01`,
      end: `${selectedYear}-12-31`,
    };
  }, [selectedYear, statsDateRange]);

  const monthlyCostPerBagData = useMemo(() => {
    const { start: chartStart, end: chartEnd } = monthlyCostPerBagChartRange;
    const showYearInLabel =
      statsDateRange != null && chartStart.slice(0, 4) !== chartEnd.slice(0, 4);

    const monthBuckets: { key: string; start: string; end: string }[] = [];
    const [sy, sm] = chartStart.split("-").map((x) => Number.parseInt(x, 10));
    const [ey, em] = chartEnd.split("-").map((x) => Number.parseInt(x, 10));
    let cursor = new Date(sy, sm - 1, 1);
    const lastMonth = new Date(ey, em - 1, 1);

    while (cursor <= lastMonth) {
      const year = cursor.getFullYear();
      const month = cursor.getMonth() + 1;
      const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
      const daysInMonth = new Date(year, month, 0).getDate();
      const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
      const bucketStart = monthStart > chartStart ? monthStart : chartStart;
      const bucketEnd = monthEnd < chartEnd ? monthEnd : chartEnd;

      if (bucketStart <= bucketEnd) {
        monthBuckets.push({
          key: `${year}-${String(month).padStart(2, "0")}`,
          start: bucketStart,
          end: bucketEnd,
        });
      }

      cursor.setMonth(cursor.getMonth() + 1);
    }

    return monthBuckets.map(({ key, start, end }, index) => {
      const [yearPart, monthPart] = key.split("-");
      const bucketYear = Number.parseInt(yearPart, 10);
      const bucketMonth = Number.parseInt(monthPart, 10);
      const monthIndex = bucketMonth - 1;
      const yearLabel = key.slice(0, 4);
      const rollingWindowStart = new Date(
        bucketYear,
        bucketMonth - 1 - RAW_TRIP_ROLLING_MONTHS,
        1
      );
      const rollingWindowEnd = new Date(bucketYear, bucketMonth - 1, 0);
      const rollingStartDay = dateToYYYYMMDD(rollingWindowStart);
      const rollingEndDay = dateToYYYYMMDD(rollingWindowEnd);

      return {
        month: showYearInLabel
          ? `${getMonthName(monthIndex)} ${yearLabel}`
          : getMonthName(monthIndex),
        costPerBag: computeTotalCostPerBagForRange(start, end, end),
        rollingCostPerBag: computeTotalCostPerBagForRange(
          rollingStartDay,
          rollingEndDay,
          rollingEndDay
        ),
        monthIndex: index,
      };
    });
  }, [
    monthlyCostPerBagChartRange,
    statsDateRange,
    expenses,
    includeManagementSalaryInCost,
    managementSalaryMonthlyTotal,
    monthlyTaxesUah,
    monthlyElectricityUah,
    productRewardById,
    supplierDeliveries,
    trips,
    latestPackingBagPriceUah,
    shifts,
  ]);

  const monthlyCostPerBagChartHasData = monthlyCostPerBagData.some(
    (row) => row.costPerBag != null
  );

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    shifts.forEach((shift) => {
      if (shift.shift_date) {
        const year = new Date(shift.shift_date).getFullYear();
        years.add(year);
      }
    });
    const currentYear = new Date().getFullYear();
    if (!years.has(currentYear)) {
      years.add(currentYear);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [shifts]);

  const barkProductsById = useMemo(() => {
    const map = new Map<number, Product>();
    products.forEach((product) => {
      map.set(product.id, product);
    });
    return map;
  }, [products]);

  const barkFractionProducts = useMemo(
    () =>
      products.filter((product) =>
        product.name.toLocaleLowerCase("uk-UA").includes("кора")
      ),
    [products]
  );

  const barkFractionNames = useMemo(
    () => barkFractionProducts.map((product) => product.name),
    [barkFractionProducts]
  );

  useEffect(() => {
    setSelectedBarkFractions((current) => {
      const next = current.filter((name) => barkFractionNames.includes(name));
      if (next.length > 0) return next;
      return barkFractionNames;
    });
  }, [barkFractionNames]);

  const barkFractionColors = useMemo(() => {
    const colors: Record<string, string> = {};
    barkFractionNames.forEach((name, index) => {
      colors[name] = neutralPalette[index % neutralPalette.length];
    });
    return colors;
  }, [barkFractionNames, neutralPalette]);

  const barkProductionByFractionData = useMemo(() => {
    if (barkFractionNames.length === 0) return [];

    const sortedShifts = [...shiftsInPeriod].sort((a, b) => {
      const dateA = String(a.shift_date ?? "");
      const dateB = String(b.shift_date ?? "");
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return Number(a.id) - Number(b.id);
    });

    const getWeekKey = (date: Date) => {
      const startOfWeek = new Date(date);
      const daysFromSaturday = (date.getDay() + 1) % 7;
      startOfWeek.setDate(date.getDate() - daysFromSaturday);
      startOfWeek.setHours(0, 0, 0, 0);
      return dateToYYYYMMDD(startOfWeek);
    };

    return sortedShifts.map((shift, index) => {
      const row: Record<string, number | string> = {};
      const shiftDate = new Date(shift.shift_date);
      const dateLabel = `${String(shiftDate.getDate()).padStart(2, "0")}.${String(
        shiftDate.getMonth() + 1
      ).padStart(2, "0")}`;
      row.label = `${dateLabel} • зміна ${index + 1}`;
      row.weekKey = getWeekKey(shiftDate);

      barkFractionNames.forEach((fractionName) => {
        row[fractionName] = 0;
      });

      shift.production?.forEach((item) => {
        const product = barkProductsById.get(item.product_id);
        if (!product) return;
        if (!barkFractionNames.includes(product.name)) return;
        row[product.name] = Number(row[product.name] ?? 0) + Number(item.quantity ?? 0);
      });

      return row;
    });
  }, [barkFractionNames, barkProductsById, shiftsInPeriod]);

  const barkProductionWithWeeklyAverages = useMemo(() => {
    const weeklySums: Record<string, Record<string, number>> = {};
    const weeklyCounts: Record<string, number> = {};

    barkProductionByFractionData.forEach((row) => {
      const weekKey = String(row.weekKey ?? "");
      if (!weekKey) return;
      if (!weeklySums[weekKey]) {
        weeklySums[weekKey] = {};
        barkFractionNames.forEach((fractionName) => {
          weeklySums[weekKey][fractionName] = 0;
        });
        weeklyCounts[weekKey] = 0;
      }
      weeklyCounts[weekKey] += 1;
      barkFractionNames.forEach((fractionName) => {
        weeklySums[weekKey][fractionName] += Number(row[fractionName] ?? 0);
      });
    });

    return barkProductionByFractionData.map((row) => {
      const weekKey = String(row.weekKey ?? "");
      const count = weeklyCounts[weekKey] || 0;
      const nextRow: Record<string, number | string> = { ...row };
      barkFractionNames.forEach((fractionName) => {
        const avg = count > 0 ? weeklySums[weekKey][fractionName] / count : 0;
        nextRow[`${fractionName}__weeklyAvg`] = avg;
      });
      return nextRow;
    });
  }, [barkFractionNames, barkProductionByFractionData]);

  const monthlyProductionData = useMemo(() => {
    if (statsDateRange) {
      const { start, end } = statsDateRange;
      const days = inclusiveCalendarDaysBetween(start, end);
      const shiftDay = (shift: ShiftWithDetails) =>
        shift.shift_date ? String(shift.shift_date).slice(0, 10) : "";

      if (days > 45) {
        const monthlyData: Record<string, number> = {};
        const [sy, sm] = start.split("-").map((x) => Number.parseInt(x, 10));
        const [ey, em] = end.split("-").map((x) => Number.parseInt(x, 10));
        let cur = new Date(sy, sm - 1, 1);
        const last = new Date(ey, em - 1, 1);
        while (cur <= last) {
          const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`;
          monthlyData[key] = 0;
          cur.setMonth(cur.getMonth() + 1);
        }
        shifts.forEach((shift) => {
          if (shift.status !== "completed" || !shift.production) return;
          const sd = shiftDay(shift);
          if (!sd || sd < start || sd > end) return;
          const shiftDate = new Date(shift.shift_date as string);
          const monthKey = `${shiftDate.getFullYear()}-${String(shiftDate.getMonth() + 1).padStart(2, "0")}`;
          if (!(monthKey in monthlyData)) return;
          let shiftTotal = 0;
          shift.production.forEach((item) => {
            shiftTotal += item.quantity;
          });
          monthlyData[monthKey] += shiftTotal;
        });
        return Object.entries(monthlyData)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, value], i) => {
            const [, month] = key.split("-");
            const yi = key.slice(0, 4);
            return {
              month: `${getMonthName(Number.parseInt(month, 10) - 1)} ${yi}`,
              production: value,
              monthIndex: i,
            };
          });
      }

      const dailyData: Record<string, number> = {};
      const [sy, sm, sd0] = start.split("-").map((x) => Number.parseInt(x, 10));
      const [ey, em, ed0] = end.split("-").map((x) => Number.parseInt(x, 10));
      let walk = new Date(sy, sm - 1, sd0);
      const endWalk = new Date(ey, em - 1, ed0);
      while (walk <= endWalk) {
        dailyData[dateToYYYYMMDD(walk)] = 0;
        walk.setDate(walk.getDate() + 1);
      }
      shifts.forEach((shift) => {
        if (shift.status !== "completed" || !shift.production) return;
        const sd = shiftDay(shift);
        if (!sd || !(sd in dailyData)) return;
        let shiftTotal = 0;
        shift.production.forEach((item) => {
          shiftTotal += item.quantity;
        });
        dailyData[sd] += shiftTotal;
      });
      return Object.keys(dailyData)
        .sort()
        .map((key, i) => {
          const [y, m, d] = key.split("-").map((x) => Number.parseInt(x, 10));
          const dt = new Date(y, m - 1, d);
          return {
            month: `${String(dt.getDate()).padStart(2, "0")}.${String(dt.getMonth() + 1).padStart(2, "0")}`,
            production: dailyData[key],
            monthIndex: i,
          };
        });
    }

    const monthlyData: Record<string, number> = {};

    for (let month = 0; month < 12; month++) {
      const monthKey = `${selectedYear}-${String(month + 1).padStart(2, "0")}`;
      monthlyData[monthKey] = 0;
    }

    shifts.forEach((shift) => {
      if (shift.status === "completed" && shift.production) {
        const shiftDate = new Date(shift.shift_date);
        const year = shiftDate.getFullYear();
        const month = shiftDate.getMonth() + 1;
        const monthKey = `${year}-${String(month).padStart(2, "0")}`;

        let shiftTotal = 0;
        shift.production.forEach((item) => {
          shiftTotal += item.quantity;
        });

        if (year === selectedYear) {
          monthlyData[monthKey] = (monthlyData[monthKey] || 0) + shiftTotal;
        }
      }
    });

    return Object.entries(monthlyData)
      .map(([key, value]) => {
        const [, month] = key.split("-");
        return {
          month: getMonthName(parseInt(month) - 1),
          production: value,
          monthIndex: parseInt(month) - 1,
        };
      })
      .sort((a, b) => a.monthIndex - b.monthIndex);
  }, [shifts, selectedYear, statsDateRange]);

  const monthlyAverageProductionData = useMemo(() => {
    if (statsDateRange) {
      const { start, end } = statsDateRange;
      const days = inclusiveCalendarDaysBetween(start, end);
      const shiftDay = (shift: ShiftWithDetails) =>
        shift.shift_date ? String(shift.shift_date).slice(0, 10) : "";

      if (days > 45) {
        const monthlyData: Record<
          string,
          { total: number; shiftsCount: number }
        > = {};
        const [sy, sm] = start.split("-").map((x) => Number.parseInt(x, 10));
        const [ey, em] = end.split("-").map((x) => Number.parseInt(x, 10));
        let cur = new Date(sy, sm - 1, 1);
        const last = new Date(ey, em - 1, 1);
        while (cur <= last) {
          const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`;
          monthlyData[key] = { total: 0, shiftsCount: 0 };
          cur.setMonth(cur.getMonth() + 1);
        }
        shifts.forEach((shift) => {
          if (shift.status !== "completed" || !shift.production) return;
          const sd = shiftDay(shift);
          if (!sd || sd < start || sd > end) return;
          const shiftDate = new Date(shift.shift_date as string);
          const monthKey = `${shiftDate.getFullYear()}-${String(shiftDate.getMonth() + 1).padStart(2, "0")}`;
          if (!(monthKey in monthlyData)) return;
          let shiftTotal = 0;
          shift.production.forEach((item) => {
            shiftTotal += item.quantity;
          });
          monthlyData[monthKey].total += shiftTotal;
          monthlyData[monthKey].shiftsCount += 1;
        });
        return Object.entries(monthlyData)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, data], i) => ({
            month: `${getMonthName(Number.parseInt(key.split("-")[1], 10) - 1)} ${key.slice(0, 4)}`,
            average:
              data.shiftsCount > 0 ? data.total / data.shiftsCount : 0,
            monthIndex: i,
          }));
      }

      const dailyData: Record<string, { total: number; shiftsCount: number }> =
        {};
      const [sy, sm, sd0] = start.split("-").map((x) => Number.parseInt(x, 10));
      const [ey, em, ed0] = end.split("-").map((x) => Number.parseInt(x, 10));
      let walk = new Date(sy, sm - 1, sd0);
      const endWalk = new Date(ey, em - 1, ed0);
      while (walk <= endWalk) {
        dailyData[dateToYYYYMMDD(walk)] = { total: 0, shiftsCount: 0 };
        walk.setDate(walk.getDate() + 1);
      }
      shifts.forEach((shift) => {
        if (shift.status !== "completed" || !shift.production) return;
        const sd = shiftDay(shift);
        if (!sd || !(sd in dailyData)) return;
        let shiftTotal = 0;
        shift.production.forEach((item) => {
          shiftTotal += item.quantity;
        });
        dailyData[sd].total += shiftTotal;
        dailyData[sd].shiftsCount += 1;
      });
      return Object.keys(dailyData)
        .sort()
        .map((key, i) => {
          const [y, m, d] = key.split("-").map((x) => Number.parseInt(x, 10));
          const dt = new Date(y, m - 1, d);
          return {
            month: `${String(dt.getDate()).padStart(2, "0")}.${String(dt.getMonth() + 1).padStart(2, "0")}`,
            average:
              dailyData[key].shiftsCount > 0
                ? dailyData[key].total / dailyData[key].shiftsCount
                : 0,
            monthIndex: i,
          };
        });
    }

    const monthlyData: Record<string, { total: number; shiftsCount: number }> =
      {};

    for (let month = 0; month < 12; month++) {
      const monthKey = `${selectedYear}-${String(month + 1).padStart(2, "0")}`;
      monthlyData[monthKey] = { total: 0, shiftsCount: 0 };
    }

    shifts.forEach((shift) => {
      if (shift.status === "completed" && shift.production) {
        const shiftDate = new Date(shift.shift_date);
        const year = shiftDate.getFullYear();
        const month = shiftDate.getMonth() + 1;
        const monthKey = `${year}-${String(month).padStart(2, "0")}`;

        let shiftTotal = 0;
        shift.production.forEach((item) => {
          shiftTotal += item.quantity;
        });

        if (year === selectedYear) {
          monthlyData[monthKey].total =
            (monthlyData[monthKey].total || 0) + shiftTotal;
          monthlyData[monthKey].shiftsCount =
            (monthlyData[monthKey].shiftsCount || 0) + 1;
        }
      }
    });

    return Object.entries(monthlyData)
      .map(([key, data]) => {
        const [, month] = key.split("-");
        const average =
          data.shiftsCount > 0 ? data.total / data.shiftsCount : 0;
        return {
          month: getMonthName(parseInt(month) - 1),
          average: average,
          monthIndex: parseInt(month) - 1,
        };
      })
      .sort((a, b) => a.monthIndex - b.monthIndex);
  }, [shifts, selectedYear, statsDateRange]);

  if (isLoading) {
    return (
      <div className="container py-6">
        <div className="mb-6">
          <Skeleton className="h-4 w-12" />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div>
            <Skeleton className="h-8 w-64 mb-2" />
            <Skeleton className="h-4 w-80" />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Skeleton className="h-10 w-[120px]" />
            <Skeleton className="h-9 w-14" />
            <Skeleton className="h-9 w-16" />
            <Skeleton className="h-9 w-20" />
          </div>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4 mb-8">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i}>
              <CardHeader className="pb-2">
                <Skeleton className="h-5 w-40 mb-2" />
                <Skeleton className="h-4 w-56" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-10 w-24 mb-4" />
                {(i === 1 || i === 3 || i === 4) && (
                  <Skeleton className="h-10 w-full" />
                )}
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="grid gap-6 md:grid-cols-2 mb-8">
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-48 mb-2" />
              <Skeleton className="h-4 w-72" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-full rounded-full mb-4" />
              <div className="space-y-2">
                {[1, 2, 3, 4].map((j) => (
                  <div key={j} className="flex items-center gap-2">
                    <Skeleton className="h-4 w-4 rounded-sm" />
                    <Skeleton className="h-4 flex-1" />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-44 mb-2" />
              <Skeleton className="h-4 w-64" />
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {[1, 2, 3, 4].map((j) => (
                  <div key={j} className="space-y-2">
                    <div className="flex justify-between">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-4 w-16" />
                    </div>
                    <Skeleton className="h-2.5 w-full rounded-full" />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-40 mb-2" />
            <Skeleton className="h-4 w-56" />
          </CardHeader>
          <CardContent>
            <div className="space-y-6">
              {[1, 2].map((cat) => (
                <div key={cat} className="pt-2">
                  <div className="flex items-center gap-2 mb-3">
                    <Skeleton className="h-3 w-3 rounded-sm" />
                    <Skeleton className="h-5 w-28" />
                  </div>
                  <div className="space-y-3">
                    {[1, 2, 3].map((j) => (
                      <div key={j} className="space-y-2">
                        <div className="flex justify-between">
                          <Skeleton className="h-4 w-40" />
                          <Skeleton className="h-4 w-20" />
                        </div>
                        <Skeleton className="h-8 w-full rounded-md" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container py-6">
      <div className="mb-6 flex items-center justify-between gap-4">
        <PreviousPageButton fallbackHref="/" />
        <QuickActionsButton />
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold mb-2">Статистика виробництва</h1>
          <p className="text-sm sm:text-base text-muted-foreground">
            Аналіз виробленої продукції за період: {periodLabel}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Select
            value={selectedYear.toString()}
            onValueChange={(value) => {
              setSelectedYear(parseInt(value, 10));
              setFilterDateRange({});
            }}
          >
            <SelectTrigger className="w-[100px] sm:w-[120px]">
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
          <Button
            variant={
              period === "year" && !statsDateRange ? "default" : "outline"
            }
            onClick={() => {
              setPeriod("year");
              setFilterDateRange({});
            }}
            className="text-xs sm:text-sm px-2 sm:px-4"
          >
            Рік
          </Button>
          <Button
            variant={
              period === "month" && !statsDateRange ? "default" : "outline"
            }
            onClick={() => {
              setPeriod("month");
              setFilterDateRange({});
            }}
            className="text-xs sm:text-sm px-2 sm:px-4"
          >
            Місяць
          </Button>
          <Button
            variant={
              period === "week" && !statsDateRange ? "default" : "outline"
            }
            onClick={() => {
              setPeriod("week");
              setFilterDateRange({});
            }}
            className="text-xs sm:text-sm px-2 sm:px-4"
          >
            Тиждень
          </Button>

          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant={statsDateRange ? "default" : "outline"}
                className={cn(
                  "justify-start text-left font-normal text-xs sm:text-sm px-2 sm:px-4 min-w-[140px] sm:min-w-[180px]",
                  !statsDateRange &&
                    !filterDateRange.from &&
                    "text-muted-foreground"
                )}
              >
                <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                {statsDateRange ? (
                  <>
                    {formatDate(
                      `${statsDateRange.start}T12:00:00.000Z`
                    )}{" "}
                    —{" "}
                    {formatDate(`${statsDateRange.end}T12:00:00.000Z`)}
                  </>
                ) : filterDateRange.from ? (
                  <>
                    {formatDate(
                      `${dateToYYYYMMDD(filterDateRange.from)}T12:00:00.000Z`
                    )}{" "}
                    <span className="text-muted-foreground">— …</span>
                  </>
                ) : (
                  <span>Діапазон дат</span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <CalendarRangePicker
                initialFocus
                mode="range"
                defaultMonth={filterDateRange.from}
                selected={filterDateRange}
                onSelect={(range) => {
                  if (range) {
                    setFilterDateRange({
                      from: range.from,
                      to: range.to,
                    });
                  } else {
                    setFilterDateRange({});
                  }
                }}
                numberOfMonths={2}
                locale={uk}
                weekStartsOn={6}
              />
              <div className="border-t p-2 flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => setFilterDateRange({})}
                >
                  Скинути діапазон
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as StatisticsPageTab)}
        className="space-y-6"
      >
        <TabsList>
          <TabsTrigger value="cost">Собівартість</TabsTrigger>
          <TabsTrigger value="production">Виробництво</TabsTrigger>
          <TabsTrigger value="profitability">Рентабельність</TabsTrigger>
          {canUseAi ? (
            <TabsTrigger value="ai" className="gap-1.5">
              <Sparkles className="h-4 w-4" />
              ШІ аналіз
            </TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="cost" className="mt-0">
      <Card>
        <CardHeader>
          <CardTitle>Собівартість мішка</CardTitle>
          <CardDescription>
            Середня вартість мішка із закупок за період + середня вартість мішка з поїздок
            «Сировина» за період + зважена середня винагорода за випуск закритих змін +
            З.П. змін (погодинна, завантаження кори, підрахунок завантаження) на мішок +
            податки та електроенергія (місячна сума ÷ середньомісячний випуск за останні{" "}
            {AVERAGE_PRODUCTION_MONTHS_BACK} міс.) + оклади керівництва (за період ÷
            вироблені мішки) + ціна «{PACKING_BAG_PRODUCT_NAME}» з останньої закупівлі.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {costMetricsPeriod.usedPreviousPeriodFallback ? (
            <p className="text-sm text-muted-foreground rounded-lg border bg-muted/20 px-3 py-2">
              Немає закупок/поїздок або випуску (винагорода / З.П. змін) за
              обраний період — показано за попередній (
              {formatDate(`${costMetricsPeriod.startDay}T12:00:00.000Z`)}
              {" — "}
              {formatDate(`${costMetricsPeriod.endDay}T12:00:00.000Z`)}
              ).
            </p>
          ) : null}
          <div className="rounded-lg border bg-muted/30 p-4 space-y-4">
            <div>
              <h3 className="text-sm font-medium">Постійні місячні витрати</h3>
              <p className="text-xs text-muted-foreground mt-1">
                Суми зберігаються у браузері. На мішок діляться через середньомісячний
                випуск, щоб короткі періоди не спотворювали собівартість.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="statistics-monthly-taxes">Податки (грн/міс)</Label>
                <Input
                  id="statistics-monthly-taxes"
                  type="text"
                  inputMode="decimal"
                  value={monthlyTaxesInput}
                  onChange={(event) =>
                    setMonthlyTaxesInput(parseNumericInput(event.target.value))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="statistics-monthly-electricity">
                  Електроенергія (грн/міс)
                </Label>
                <Input
                  id="statistics-monthly-electricity"
                  type="text"
                  inputMode="decimal"
                  value={monthlyElectricityInput}
                  onChange={(event) =>
                    setMonthlyElectricityInput(parseNumericInput(event.target.value))
                  }
                />
              </div>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-lg border bg-muted/40 p-4">
              <p className="text-xs text-muted-foreground mb-1">
                Середня вартість мішка із закупок
              </p>
              <p className="text-xl font-semibold tabular-nums">
                {currentPeriodCostMetrics.purchaseCostPerBag != null
                  ? formatNumberWithUnit(currentPeriodCostMetrics.purchaseCostPerBag, "₴")
                  : "—"}
              </p>
            </div>
            <div className="rounded-lg border bg-muted/40 p-4">
              <p className="text-xs text-muted-foreground mb-3">
                Середня вартість мішка з поїздок
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground mb-1">Поточний місяць</p>
                  <p className="text-xl font-semibold tabular-nums">
                    {currentPeriodCostMetrics.tripCostPerBag != null
                      ? formatNumberWithUnit(currentPeriodCostMetrics.tripCostPerBag, "₴")
                      : "—"}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground mb-1">
                    Ковзне середнє, {RAW_TRIP_ROLLING_MONTHS} міс.
                  </p>
                  <p className="text-xl font-semibold tabular-nums">
                    {rawTripDeliveryComparison?.rollingPerBag != null
                      ? formatNumberWithUnit(rawTripDeliveryComparison.rollingPerBag, "₴")
                      : "—"}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {formatWindowDelta(
                      rawTripDeliveryComparison?.rollingPerBag ?? null,
                      rawTripDeliveryComparison?.previousRollingPerBag ?? null
                    ) ?? "—"}
                  </p>
                </div>
              </div>
            </div>
            <div className="rounded-lg border bg-muted/40 p-4">
              <p className="text-xs text-muted-foreground mb-3">
                Підсумкова собівартість мішка
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground mb-1">Поточний місяць</p>
                  <p className="text-xl font-semibold tabular-nums">
                    {currentPeriodCostMetrics.totalCostPerBag != null
                      ? formatNumberWithUnit(currentPeriodCostMetrics.totalCostPerBag, "₴")
                      : "—"}
                  </p>
                  {nbuRatesLoading ? (
                    <Skeleton className="h-5 w-16 mt-1" />
                  ) : totalCostPerBagEur != null ? (
                    <p className="text-sm font-medium tabular-nums text-muted-foreground mt-1">
                      ≈ {formatNumberWithUnit(totalCostPerBagEur, "€")}
                    </p>
                  ) : (
                    <p className="text-sm min-h-5 mt-1" />
                  )}
                  <p className="text-xs text-muted-foreground mt-1">
                    Δ до попер. періоду:{" "}
                    {totalDeltaPercent != null ? formatPercentage(totalDeltaPercent, 1) : "—"}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground mb-1">
                    З ковзним середнім доставки
                  </p>
                  <p className="text-xl font-semibold tabular-nums">
                    {totalCostPerBagWithRollingDelivery != null
                      ? formatNumberWithUnit(totalCostPerBagWithRollingDelivery, "₴")
                      : "—"}
                  </p>
                  {nbuRatesLoading ? (
                    <Skeleton className="h-5 w-16 mt-1" />
                  ) : totalCostPerBagWithRollingDeliveryEur != null ? (
                    <p className="text-sm font-medium tabular-nums text-muted-foreground mt-1">
                      ≈ {formatNumberWithUnit(totalCostPerBagWithRollingDeliveryEur, "€")}
                    </p>
                  ) : (
                    <p className="text-sm min-h-5 mt-1" />
                  )}
                  <p className="text-xs text-muted-foreground mt-1">
                    {formatWindowDelta(
                      totalCostPerBagWithRollingDelivery,
                      totalCostPerBagWithPreviousRollingDelivery
                    ) ?? "—"}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div>
            <div className="rounded-lg border bg-primary/5 border-primary/20 p-4">
              <p className="text-xs text-muted-foreground mb-4">
                Запропонована ціна продажу
              </p>
              <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-primary/20">
                <div className="space-y-3 md:pr-6">
                  <p className="text-sm font-medium">Автоматичний розрахунок</p>
                  <Tabs
                    value={suggestedPriceMode}
                    onValueChange={(value) =>
                      setSuggestedPriceMode(value as SuggestedPriceMode)
                    }
                  >
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="markup_percent">
                        % прибутку
                      </TabsTrigger>
                      <TabsTrigger value="eur_per_bag">€ надбавка</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div className="flex items-center gap-2">
                    {suggestedPriceMode === "markup_percent" ? (
                      <>
                        <Label
                          htmlFor="statistics-suggested-price-markup"
                          className="text-xs font-normal text-muted-foreground shrink-0"
                        >
                          Прибуток, %
                        </Label>
                        <Input
                          id="statistics-suggested-price-markup"
                          type="text"
                          inputMode="decimal"
                          value={suggestedMarkupPercentInput}
                          onChange={(event) =>
                            setSuggestedMarkupPercentInput(
                              parseNumericInput(event.target.value)
                            )
                          }
                          className="h-8 bg-background text-sm ml-auto w-24"
                          aria-label="Відсоток прибутку"
                        />
                      </>
                    ) : (
                      <>
                        <Label
                          htmlFor="statistics-suggested-price-eur"
                          className="text-xs font-normal text-muted-foreground shrink-0"
                        >
                          Додатково, €
                        </Label>
                        <Input
                          id="statistics-suggested-price-eur"
                          type="text"
                          inputMode="decimal"
                          value={suggestedEurPerBagInput}
                          onChange={(event) =>
                            setSuggestedEurPerBagInput(
                              parseNumericInput(event.target.value)
                            )
                          }
                          className="h-8 bg-background text-sm ml-auto w-24"
                          aria-label="Додатково євро на мішок"
                        />
                      </>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground mb-1">
                        З доставкою поточного місяця
                      </p>
                      {nbuRatesLoading || suggestedPriceEurRate == null ? (
                        <Skeleton className="h-8 w-28 mt-1" />
                      ) : (
                        <p className="text-2xl font-bold tabular-nums text-primary">
                          {suggestedPriceCurrentMonthDelivery != null
                            ? formatNumberWithUnit(
                                convertUahToEur(
                                  suggestedPriceCurrentMonthDelivery,
                                  suggestedPriceEurRate
                                ),
                                "€",
                                { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                              )
                            : "—"}
                        </p>
                      )}
                      <p className="text-sm tabular-nums text-muted-foreground min-h-5">
                        {suggestedPriceCurrentMonthDelivery != null
                          ? formatNumberWithUnit(suggestedPriceCurrentMonthDelivery, "₴")
                          : ""}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground mb-1">
                        З ковзним середнім доставки
                      </p>
                      {nbuRatesLoading || suggestedPriceEurRate == null ? (
                        <Skeleton className="h-8 w-28 mt-1" />
                      ) : (
                        <p className="text-2xl font-bold tabular-nums text-primary">
                          {suggestedPriceRollingDelivery != null
                            ? formatNumberWithUnit(
                                convertUahToEur(
                                  suggestedPriceRollingDelivery,
                                  suggestedPriceEurRate
                                ),
                                "€",
                                { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                              )
                            : "—"}
                        </p>
                      )}
                      <p className="text-sm tabular-nums text-muted-foreground min-h-5">
                        {suggestedPriceRollingDelivery != null
                          ? formatNumberWithUnit(suggestedPriceRollingDelivery, "₴")
                          : ""}
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {nbuRatesLoading
                      ? "Завантаження курсу євро (НБУ)…"
                      : suggestedPriceMode === "markup_percent"
                        ? `+${formatNumber(suggestedMarkupPercent)}% до собівартості, округлення вгору`
                        : `ціна з +${formatNumber(suggestedMarkupPercent)}% + ${formatNumberWithUnit(suggestedEurPerBag, "€")}, округлення вгору`}
                    {!nbuRatesLoading && nbuRatesError
                      ? ` · ${nbuRatesError}`
                      : ""}
                    {!nbuRatesLoading && suggestedPriceEurRate != null
                      ? suggestedPriceEurRateIsFallback
                        ? ` · запасний курс ${formatNumberWithUnit(suggestedPriceEurRate, "₴/€")}`
                        : ` · курс НБУ ${formatNumberWithUnit(eurUahRate ?? suggestedPriceEurRate, "₴/€")}${nbuExchangeDate ? ` · ${nbuExchangeDate}` : ""}`
                      : ""}
                  </p>
                </div>

                <div className="space-y-3 md:pl-6">
                  <p className="text-sm font-medium">Свій розрахунок</p>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="statistics-custom-selling-price-uah"
                        className="text-xs font-normal text-muted-foreground"
                      >
                        Ціна в грн
                      </Label>
                      <Input
                        id="statistics-custom-selling-price-uah"
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={customSellingPriceUahInput}
                        onChange={(event) =>
                          setCustomSellingPriceUahInput(
                            parseNumericInput(event.target.value)
                          )
                        }
                        className="h-8 bg-background text-sm"
                      />
                      <p className="text-sm font-medium tabular-nums text-primary/80 min-h-5">
                        {customSellingPriceUah != null
                          ? nbuRatesLoading
                            ? ""
                            : customSellingPriceEurFromUah != null
                              ? `≈ ${formatNumberWithUnit(customSellingPriceEurFromUah, "€")}`
                              : ""
                          : ""}
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="statistics-custom-selling-price-eur"
                        className="text-xs font-normal text-muted-foreground"
                      >
                        Ціна в євро
                      </Label>
                      <Input
                        id="statistics-custom-selling-price-eur"
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        value={customSellingPriceEurInput}
                        onChange={(event) =>
                          setCustomSellingPriceEurInput(
                            parseNumericInput(event.target.value)
                          )
                        }
                        className="h-8 bg-background text-sm"
                      />
                      <p className="text-sm font-medium tabular-nums text-primary/80 min-h-5">
                        {customSellingPriceEur != null
                          ? nbuRatesLoading
                            ? ""
                            : customSellingPriceUahFromEur != null
                              ? `≈ ${formatNumberWithUnit(customSellingPriceUahFromEur, "₴")}`
                              : ""
                          : ""}
                      </p>
                    </div>
                  </div>
                  {nbuRatesError ? (
                    <p className="text-xs text-muted-foreground">{nbuRatesError}</p>
                  ) : null}
                </div>
              </div>
              <div className="mt-6 border-t border-primary/20 pt-4">
                <p className="text-sm font-medium mb-1">Експорт по фракціях</p>
                <p className="text-xs text-muted-foreground mb-3">
                  Собівартість мішка з ковзним середнім доставки за{" "}
                  {RAW_TRIP_ROLLING_MONTHS} попередніх місяців і винагородою
                  фракції. Для відсіву відпускна ціна на{" "}
                  {formatNumber(SCREENING_SALE_DISCOUNT_PERCENT)}% нижча за
                  собівартість, округлення вгору до цілої гривні; експортна ціна —
                  відпускна плюс {formatNumberWithUnit(suggestedEurPerBag, "€")}.
                  Для інших фракцій націнка {formatNumber(suggestedMarkupPercent)}% і
                  надбавка {formatNumberWithUnit(suggestedEurPerBag, "€")}. Для
                  дрібної націнка {formatNumber(fineBarkMarkupPercent)}%:{" "}
                  {formatNumber(suggestedMarkupPercent)}% мінус{" "}
                  {formatNumber(FINE_BARK_DISCOUNT_PERCENT)}%. Суми в євро,
                  гривні — довідково.
                </p>
                <div className="grid gap-3">
                  <FractionExportBlock
                    title="Відсів"
                    rows={screeningExportRows}
                    markupPercent={suggestedMarkupPercent}
                    eurPerBag={suggestedEurPerBag}
                    eurUahRate={suggestedPriceEurRate}
                    nbuRatesLoading={nbuRatesLoading}
                    variant="screening"
                  />
                  <FractionExportBlock
                    title="Дрібна"
                    rows={[fineBarkExportRow]}
                    markupPercent={fineBarkMarkupPercent}
                    eurPerBag={suggestedEurPerBag}
                    eurUahRate={suggestedPriceEurRate}
                    nbuRatesLoading={nbuRatesLoading}
                  />
                  <FractionExportBlock
                    title="Крупна та середня"
                    rows={mainExportRows}
                    markupPercent={suggestedMarkupPercent}
                    eurPerBag={suggestedEurPerBag}
                    eurUahRate={suggestedPriceEurRate}
                    nbuRatesLoading={nbuRatesLoading}
                  />
                </div>
              </div>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-medium mb-1 flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" />
              Динаміка помісячної собівартості
            </h3>
            <p className="text-xs text-muted-foreground mb-4">
              {statsDateRange
                ? `Підсумкова собівартість мішка по місяцях за період ${periodLabel}`
                : `Підсумкова собівартість мішка по місяцях ${selectedYear} року`}
              {". Суцільна лінія — місяць, пунктир — ковзне середнє за "}
              {RAW_TRIP_ROLLING_MONTHS} попередніх місяців.
            </p>
            {!monthlyCostPerBagChartHasData ? (
              <div className="text-center py-8 text-muted-foreground text-sm rounded-lg border bg-muted/20">
                Немає даних для побудови графіка (потрібні закупки та поїздки за місяць)
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={320}>
                <LineChart data={monthlyCostPerBagData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 12 }}
                    interval={0}
                    angle={monthlyCostPerBagData.length > 6 ? -35 : 0}
                    textAnchor={monthlyCostPerBagData.length > 6 ? "end" : "middle"}
                    height={monthlyCostPerBagData.length > 6 ? 64 : 40}
                  />
                  <YAxis
                    tick={{ fontSize: 12 }}
                    tickFormatter={(value: number) => formatNumber(value)}
                    label={{
                      value: "Собівартість (₴)",
                      angle: -90,
                      position: "insideLeft",
                    }}
                  />
                  <Tooltip
                    formatter={(value: number) =>
                      value != null ? formatNumberWithUnit(value, "₴") : "—"
                    }
                    labelStyle={{ color: "hsl(var(--foreground))" }}
                    contentStyle={{
                      backgroundColor: "hsl(var(--background))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: "6px",
                    }}
                  />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="costPerBag"
                    name="Поточний місяць"
                    connectNulls={false}
                    stroke="hsl(var(--primary))"
                    strokeWidth={2}
                    dot={{ fill: "hsl(var(--primary))", r: 4 }}
                    activeDot={{ r: 6 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="rollingCostPerBag"
                    name={`Ковзне середнє, ${RAW_TRIP_ROLLING_MONTHS} міс.`}
                    connectNulls={false}
                    stroke="hsl(var(--chart-2))"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    dot={{ fill: "hsl(var(--chart-2))", r: 3 }}
                    activeDot={{ r: 5 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">Закупки (сума)</span>
              <span className="tabular-nums">
                {formatNumberWithUnit(currentPeriodCostMetrics.purchaseCosts, "₴")}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">К-ть мішків у закупках</span>
              <span className="tabular-nums">
                {formatNumber(currentPeriodCostMetrics.purchaseBags)}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">Поїздки (сума витрат)</span>
              <span className="tabular-nums">
                {formatNumberWithUnit(currentPeriodCostMetrics.rawTripCosts, "₴")}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">К-ть мішків у поїздках</span>
              <span className="tabular-nums">
                {formatNumber(currentPeriodCostMetrics.tripBags)}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">
                Винагорода за продукцію (сума за період)
              </span>
              <span className="tabular-nums">
                {formatNumberWithUnit(
                  currentPeriodCostMetrics.productionRewardCosts,
                  "₴"
                )}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">
                Винагорода на мішок (середня за випуск)
              </span>
              <span className="tabular-nums">
                {formatNumberWithUnit(
                  currentPeriodCostMetrics.averageRewardPerBag,
                  "₴"
                )}
              </span>
            </div>
            <div className="py-2 border-b space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">З.П. змін (сума)</span>
                <span className="tabular-nums">
                  {formatNumberWithUnit(
                    currentPeriodCostMetrics.hourlyWageCosts,
                    "₴"
                  )}
                </span>
              </div>
              <div className="ml-4 space-y-1 border-l pl-3">
                <div className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {HOURLY_WAGE_CATEGORY_NAME}
                  </span>
                  <span className="tabular-nums">
                    {formatNumberWithUnit(
                      currentPeriodCostMetrics.accountingWageCosts,
                      "₴"
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {PRODUCT_LOADING_CATEGORY_NAME}
                  </span>
                  <span className="tabular-nums">
                    {formatNumberWithUnit(
                      currentPeriodCostMetrics.productLoadingWageCosts,
                      "₴"
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {LOADING_COUNT_CATEGORY_NAME}
                  </span>
                  <span className="tabular-nums">
                    {formatNumberWithUnit(
                      currentPeriodCostMetrics.loadingCountWageCosts,
                      "₴"
                    )}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">
                К-ть готової продукції за період (база для З.П. змін та окладів
                керівництва)
              </span>
              <span className="tabular-nums">
                {formatNumber(currentPeriodCostMetrics.producedQuantity)}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">
                Середньомісячний випуск (база для податків та електроенергії, останні{" "}
                {AVERAGE_PRODUCTION_MONTHS_BACK} міс.)
              </span>
              <span className="tabular-nums">
                {currentPeriodCostMetrics.averageMonthlyProduction != null
                  ? formatNumber(currentPeriodCostMetrics.averageMonthlyProduction)
                  : "—"}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">Податки (за період)</span>
              <span className="tabular-nums">
                {formatNumberWithUnit(currentPeriodCostMetrics.taxesCosts, "₴")}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">Податки на мішок</span>
              <span className="tabular-nums">
                {formatNumberWithUnit(currentPeriodCostMetrics.taxesPerBag, "₴")}
              </span>
            </div>
            <div
              className={cn(
                "flex justify-between gap-2 py-2 border-b",
                !includeManagementSalaryInCost && "opacity-50"
              )}
            >
              <span className="text-muted-foreground">
                Оклади керівництва (місячна сума)
                {!includeManagementSalaryInCost && " — не враховано"}
              </span>
              <span className="tabular-nums">
                {formatNumberWithUnit(managementSalaryMonthlyTotal, "₴")}
              </span>
            </div>
            <div
              className={cn(
                "flex justify-between gap-2 py-2 border-b",
                !includeManagementSalaryInCost && "opacity-50"
              )}
            >
              <span className="text-muted-foreground">
                Оклади керівництва (за період)
                {!includeManagementSalaryInCost && " — не враховано"}
              </span>
              <span className="tabular-nums">
                {formatNumberWithUnit(
                  currentPeriodCostMetrics.managementSalaryCosts,
                  "₴"
                )}
              </span>
            </div>
            <div className="py-2 border-b space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">З.П. змін на мішок</span>
                <span className="tabular-nums">
                  {formatNumberWithUnit(
                    currentPeriodCostMetrics.hourlyWagePerBag,
                    "₴"
                  )}
                </span>
              </div>
              <div className="ml-4 space-y-1 border-l pl-3">
                <div className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {HOURLY_WAGE_CATEGORY_NAME}
                  </span>
                  <span className="tabular-nums">
                    {formatNumberWithUnit(
                      currentPeriodCostMetrics.accountingWagePerBag,
                      "₴"
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {PRODUCT_LOADING_CATEGORY_NAME}
                  </span>
                  <span className="tabular-nums">
                    {formatNumberWithUnit(
                      currentPeriodCostMetrics.productLoadingWagePerBag,
                      "₴"
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {LOADING_COUNT_CATEGORY_NAME}
                  </span>
                  <span className="tabular-nums">
                    {formatNumberWithUnit(
                      currentPeriodCostMetrics.loadingCountWagePerBag,
                      "₴"
                    )}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">Електроенергія (за період)</span>
              <span className="tabular-nums">
                {formatNumberWithUnit(currentPeriodCostMetrics.electricityCosts, "₴")}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b">
              <span className="text-muted-foreground">Електроенергія на мішок</span>
              <span className="tabular-nums">
                {formatNumberWithUnit(currentPeriodCostMetrics.electricityPerBag, "₴")}
              </span>
            </div>
            <div
              className={cn(
                "flex justify-between gap-2 py-2 border-b",
                !includeManagementSalaryInCost && "opacity-50"
              )}
            >
              <span className="text-muted-foreground">
                Оклади керівництва на мішок
                {!includeManagementSalaryInCost && " — не враховано"}
              </span>
              <span className="tabular-nums">
                {formatNumberWithUnit(
                  currentPeriodCostMetrics.managementSalaryPerBag,
                  "₴"
                )}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-2 border-b font-medium">
              <span className="text-muted-foreground">Підсумкова собівартість/мішок</span>
              <span className="tabular-nums">
                {currentPeriodCostMetrics.totalCostPerBag != null
                  ? formatNumberWithUnit(currentPeriodCostMetrics.totalCostPerBag, "₴")
                  : "—"}
              </span>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-medium mb-3">
              Структура підсумкової собівартості (за мішок)
            </h3>
            <TooltipProvider>
              <div className="space-y-3">
                {structureRows.map((row) => {
                  const rowBody = (
                    <>
                      <div className="flex justify-between items-center text-sm gap-3">
                        {row.id === "managementSalary" ? (
                          <label className="flex items-center gap-2 text-muted-foreground cursor-pointer min-w-0">
                            <Checkbox
                              checked={includeManagementSalaryInCost}
                              onCheckedChange={(value) =>
                                setIncludeManagementSalaryInCost(value === true)
                              }
                            />
                            <span>{row.label}</span>
                          </label>
                        ) : (
                          <span className="text-muted-foreground">{row.label}</span>
                        )}
                        <span className="tabular-nums shrink-0">
                          {formatNumberWithUnit(row.value, "₴")} (
                          {formatPercentage(row.percent, 1)})
                        </span>
                      </div>
                      <div className="w-full bg-muted rounded-full h-2.5 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary/80"
                          style={{ width: `${Math.max(row.percent, 0)}%` }}
                        ></div>
                      </div>
                      {row.children && row.children.length > 0 ? (
                        <div className="ml-3 mt-2 space-y-1.5 border-l pl-3">
                          {row.children.map((child) => (
                            <div
                              key={child.label}
                              className="flex justify-between items-center gap-3 text-xs"
                            >
                              <span className="text-muted-foreground">
                                {child.label}
                              </span>
                              <span className="tabular-nums shrink-0">
                                {formatNumberWithUnit(child.value, "₴")} (
                                {formatPercentage(child.percent, 1)})
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </>
                  );

                  const isManagementSalaryExcluded =
                    row.id === "managementSalary" && !includeManagementSalaryInCost;

                  return (
                    <div
                      key={row.label}
                      className={cn(
                        "space-y-1",
                        isManagementSalaryExcluded && "opacity-50"
                      )}
                    >
                      {isManagementSalaryExcluded ? (
                        <UiTooltip>
                          <TooltipTrigger asChild>
                            <div className="space-y-1 cursor-default">{rowBody}</div>
                          </TooltipTrigger>
                          <TooltipContent side="top">
                            Потрібно вибрати для врахування
                          </TooltipContent>
                        </UiTooltip>
                      ) : (
                        rowBody
                      )}
                    </div>
                  );
                })}
              </div>
            </TooltipProvider>
          </div>
        </CardContent>
      </Card>


        </TabsContent>

        <TabsContent value="production" className="space-y-8 mt-0">
      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Package className="h-5 w-5 text-primary" />
              <span>Загальне виробництво</span>
            </CardTitle>
            <CardDescription>
              Загальна кількість виробленої продукції
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-bold mb-4">
              {formatNumberWithUnit(totalProduction, "шт")}
            </div>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => setMonthlyProductionChartOpen(true)}
            >
              Детальніше
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <BarChart className="h-5 w-5 text-primary" />
              <span>Завершені зміни</span>
            </CardTitle>
            <CardDescription>
              Кількість завершених змін з виробництвом
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-bold">
              {formatNumber(shiftsWithProduction)}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-primary" />
              <span>Середнє виробництво</span>
            </CardTitle>
            <CardDescription>
              Середня кількість продукції на зміну
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-bold mb-4">
              {formatNumberWithUnit(averageProductionPerShift, "шт", {
                maximumFractionDigits: 1,
              })}
            </div>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => setAverageProductionChartOpen(true)}
            >
              Детальніше
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-primary" />
              <span>Відвантажено кори</span>
            </CardTitle>
            <CardDescription>
              Готова продукція з назвою «кора» (без мішків), за датою
              відвантаження зі складу
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-bold mb-4">
              {formatNumberWithUnit(barkShipmentsTotal, "шт")}
            </div>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                setBarkShipmentsBreakdown(null);
                setBarkShipmentsDetailOpen(true);
              }}
            >
              Детальніше
            </Button>
          </CardContent>
        </Card>
      </div>


      <div className="grid gap-6 md:grid-cols-2">
        <Card className="md:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PieChart className="h-5 w-5 text-primary" />
              <span>Розподіл за категоріями</span>
            </CardTitle>
            <CardDescription>
              Відсоткове співвідношення виробленої продукції за категоріями
            </CardDescription>
          </CardHeader>
          <CardContent>
            {totalProduction === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                Немає даних про виробництво
              </div>
            ) : (
              <div className="space-y-4">
                {/* Візуалізація у вигляді горизонтальних смуг */}
                <div className="h-8 w-full bg-muted rounded-full overflow-hidden flex">
                  {sortedCategories.map(([category, amount], index) => {
                    const percentage = categoryPercentages[category];
                    const color =
                      categoryColors[category] || "hsl(var(--primary))";
                    return (
                      <div
                        key={category}
                        className="h-full"
                        style={{
                          width: `${percentage}%`,
                          backgroundColor: color,
                          transition: "width 1s ease-in-out",
                        }}
                        title={`${category}: ${formatNumberWithUnit(
                          amount,
                          "шт"
                        )} (${formatPercentage(percentage, 1)})`}
                      ></div>
                    );
                  })}
                </div>

                {/* Легенда */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4">
                  {sortedCategories.map(([category, amount]) => {
                    const percentage = categoryPercentages[category];
                    const color =
                      categoryColors[category] || "hsl(var(--primary))";
                    return (
                      <div key={category} className="flex items-center gap-2">
                        <div
                          className="w-4 h-4 rounded-sm"
                          style={{ backgroundColor: color }}
                        ></div>
                        <div className="flex-1 flex justify-between items-center">
                          <span className="font-medium">{category}</span>
                          <span className="text-sm text-muted-foreground">
                            {formatNumberWithUnit(amount, "шт")} (
                            {formatPercentage(percentage, 1)})
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="md:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart className="h-5 w-5 text-primary" />
              <span>Деталі по категоріях</span>
            </CardTitle>
            <CardDescription>
              Кількість виробленої продукції за категоріями
            </CardDescription>
          </CardHeader>
          <CardContent>
            {totalProduction === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                Немає даних про виробництво
              </div>
            ) : (
              <div className="space-y-4">
                {sortedCategories.map(([category, amount]) => {
                  const percentage = categoryPercentages[category];
                  const color =
                    categoryColors[category] || "hsl(var(--primary))";
                  return (
                    <div key={category} className="space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="font-medium">{category}</span>
                        <span className="text-sm font-medium">
                          {formatNumberWithUnit(amount, "шт")}
                        </span>
                      </div>
                      <div className="w-full bg-muted rounded-full h-2.5 overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${percentage}%`,
                            backgroundColor: color,
                          }}
                        ></div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Package className="h-5 w-5 text-primary" />
            <span>Деталі виробництва</span>
          </CardTitle>
          <CardDescription>
            Детальна інформація про вироблену продукцію
          </CardDescription>
        </CardHeader>
        <CardContent>
          {totalProduction === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              Немає даних про виробництво
            </div>
          ) : (
            <div className="space-y-6">
              {/* Створюємо графік для кожної категорії */}
              {sortedCategories
                .map(([category, totalAmount]) => {
                  const categoryProducts = products.filter(
                    (product) =>
                      (category === "Без категорії" && !product.category_id) ||
                      product.category?.name === category
                  );

                  const productStats = categoryProducts.map((product) => {
                    let productTotal = 0;

                    shiftsInPeriod.forEach((shift) => {
                      if (shift.production) {
                        const productionItem = shift.production.find(
                          (item) => item.product_id === product.id
                        );
                        if (productionItem) {
                          productTotal += productionItem.quantity;
                        }
                      }
                    });

                    return {
                      product,
                      total: productTotal,
                      percentage:
                        totalProduction > 0
                          ? (productTotal / totalProduction) * 100
                          : 0,
                    };
                  });

                  const sortedProducts = productStats
                    .filter((stat) => stat.total > 0)
                    .sort((a, b) => b.total - a.total);

                  if (sortedProducts.length === 0) return null;

                  const maxValue = Math.max(
                    ...sortedProducts.map((p) => p.total)
                  );

                  return (
                    <div key={category} className="pt-4">
                      <h3 className="text-lg font-medium mb-3 flex items-center gap-2">
                        <div
                          className="w-3 h-3 rounded-sm"
                          style={{
                            backgroundColor:
                              categoryColors[category] || "hsl(var(--primary))",
                          }}
                        ></div>
                        {category}
                      </h3>

                      <div className="space-y-3">
                        {sortedProducts.map(
                          ({ product, total, percentage }) => (
                            <div key={product.id} className="space-y-1">
                              <div className="flex justify-between items-center">
                                <span
                                  className="font-medium truncate max-w-[60%]"
                                  title={product.name}
                                >
                                  {product.name}
                                </span>
                                <span className="text-sm font-medium">
                                  {formatNumberWithUnit(total, "шт")}{" "}
                                  <span className="text-muted-foreground">
                                    ({formatPercentage(percentage, 1)})
                                  </span>
                                </span>
                              </div>
                              <div className="relative h-8 bg-muted rounded-md overflow-hidden">
                                <div
                                  className="absolute top-0 left-0 h-full rounded-md transition-all duration-500 ease-in-out flex items-center justify-between px-2"
                                  style={{
                                    width: `${Math.max(
                                      (total / maxValue) * 100,
                                      10
                                    )}%`,
                                    backgroundColor:
                                      categoryColors[category] ||
                                      "hsl(var(--primary))",
                                  }}
                                >
                                  <span className="text-xs font-medium text-white whitespace-nowrap overflow-hidden text-ellipsis">
                                    {formatNumber(total)}{" "}
                                    <span className="opacity-80">
                                      ({formatPercentage(percentage, 1)})
                                    </span>
                                  </span>
                                </div>
                              </div>
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  );
                })
                .filter(Boolean)}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="">
        <CardHeader>
          <CardTitle>Динаміка кори по фракціях</CardTitle>
          <CardDescription>
            Лінійний графік по змінах та середнє значення по тижнях
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {barkFractionNames.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              Немає фракцій кори для відображення
            </div>
          ) : (
            <>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (selectedBarkFractions.length === barkFractionNames.length) {
                      setSelectedBarkFractions([]);
                      return;
                    }
                    setSelectedBarkFractions(barkFractionNames);
                  }}
                >
                  {selectedBarkFractions.length === barkFractionNames.length
                    ? "Прибрати всі"
                    : "Вибрати всі"}
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {barkFractionNames.map((fractionName) => {
                  const checked = selectedBarkFractions.includes(fractionName);
                  return (
                    <label
                      key={fractionName}
                      className="flex items-center gap-2 rounded-md border px-3 py-2 cursor-pointer hover:bg-muted/40"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(value) => {
                          const isChecked = value === true;
                          setSelectedBarkFractions((current) => {
                            if (isChecked) {
                              if (current.includes(fractionName)) return current;
                              return [...current, fractionName];
                            }
                            return current.filter((name) => name !== fractionName);
                          });
                        }}
                      />
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor:
                            barkFractionColors[fractionName] || "hsl(var(--primary))",
                        }}
                      />
                      <span className="text-sm font-medium truncate" title={fractionName}>
                        {fractionName}
                      </span>
                    </label>
                  );
                })}
              </div>

              {barkProductionWithWeeklyAverages.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  Немає даних по фракціях кори у вибраному періоді
                </div>
              ) : selectedBarkFractions.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  Оберіть хоча б одну фракцію для відображення графіка
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={320}>
                  <LineChart data={barkProductionWithWeeklyAverages}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12 }}
                      angle={-35}
                      textAnchor="end"
                      height={72}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fontSize: 12 }}
                      label={{
                        value: "Кількість (шт)",
                        angle: -90,
                        position: "insideLeft",
                      }}
                    />
                    <Tooltip
                      formatter={(value: number) => formatNumberWithUnit(value, "шт")}
                      labelStyle={{ color: "hsl(var(--foreground))" }}
                      contentStyle={{
                        backgroundColor: "hsl(var(--background))",
                        border: "1px solid hsl(var(--border))",
                        borderRadius: "6px",
                      }}
                    />
                    {selectedBarkFractions.map((fractionName) => (
                      <Line
                        key={`${fractionName}-weekly-average`}
                        type="monotone"
                        dataKey={`${fractionName}__weeklyAvg`}
                        name={`${fractionName} (сер. за тиждень)`}
                        stroke={barkFractionColors[fractionName] || "hsl(var(--primary))"}
                        strokeWidth={1.5}
                        strokeDasharray="4 4"
                        strokeOpacity={0.7}
                        dot={false}
                        activeDot={false}
                      />
                    ))}
                    {selectedBarkFractions.map((fractionName) => (
                      <Line
                        key={fractionName}
                        type="monotone"
                        dataKey={fractionName}
                        name={fractionName}
                        stroke={barkFractionColors[fractionName] || "hsl(var(--primary))"}
                        strokeWidth={2}
                        dot={{ r: 3 }}
                        activeDot={{ r: 5 }}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              )}
            </>
          )}
        </CardContent>
      </Card>

        </TabsContent>

        <TabsContent value="profitability" className="space-y-6 mt-0">
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between space-y-0">
              <div className="space-y-1.5">
                <CardTitle>Рентабельність CRM-угод</CardTitle>
                <CardDescription>
                  Виручка та маржа з KeepinCRM по відвантажених з черги угодах за обраний період.
                  Це окремі метрики від собівартості мішка з виробництва.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="shrink-0 gap-1.5"
                disabled={crmBackfillPending || crmProfitabilityLoading}
                aria-busy={crmBackfillPending}
                onClick={async () => {
                  setCrmBackfillPending(true);
                  setCrmBackfillMessage(null);
                  try {
                    const res = await backfillCrmShippedDealMetricsFromKeepinAction();
                    if (!res.success) {
                      setCrmBackfillMessage(res.error ?? "Не вдалося підтягнути угоди");
                      return;
                    }
                    setCrmBackfillMessage(
                      `Додано: ${res.inserted}, оновлено: ${res.updated}, помилок: ${res.failed}`
                    );
                    setCrmProfitabilityLoading(true);
                    const data = await getCrmDealProfitabilityStats(
                      period,
                      selectedYear,
                      statsDateRange,
                      eurUahRate
                    );
                    setCrmProfitability(data);
                  } catch (e) {
                    console.error(e);
                    setCrmBackfillMessage("Не вдалося підтягнути угоди з CRM");
                  } finally {
                    setCrmBackfillPending(false);
                    setCrmProfitabilityLoading(false);
                  }
                }}
              >
                {crmBackfillPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Підтягування…
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-4 w-4" />
                    Підтягнути з CRM
                  </>
                )}
              </Button>
            </CardHeader>
            <CardContent className="space-y-6">
              {crmBackfillMessage ? (
                <p className="text-sm text-muted-foreground rounded-lg border bg-muted/20 px-3 py-2">
                  {crmBackfillMessage}
                </p>
              ) : null}
              {crmProfitabilityLoading ? (
                <p className="text-sm text-muted-foreground">Завантаження…</p>
              ) : !crmProfitability || crmProfitability.dealsCount === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Немає знімків відвантажених CRM-угод за період. Натисніть «Підтягнути з CRM»,
                  щоб заповнити вже відвантажені угоди з черги, або відвантажте нову угоду.
                </p>
              ) : (
                <>
                  {(() => {
                    const uahDeals = crmProfitability.deals.filter(
                      (d) => d.currency !== "EUR"
                    );
                    const eurDeals = crmProfitability.deals.filter(
                      (d) => d.currency === "EUR"
                    );
                    const uahMarginPct =
                      crmProfitability.revenueUah > 0
                        ? Math.round(
                            (crmProfitability.margeUah /
                              crmProfitability.revenueUah) *
                              1000
                          ) / 10
                        : null;
                    const eurMarginPct =
                      crmProfitability.revenueEur > 0
                        ? Math.round(
                            (crmProfitability.margeEur /
                              crmProfitability.revenueEur) *
                              1000
                          ) / 10
                        : null;
                    const eurRevenueUah =
                      eurUahRate != null
                        ? convertEurToUah(crmProfitability.revenueEur, eurUahRate)
                        : null;
                    const eurMargeUah =
                      eurUahRate != null
                        ? convertEurToUah(crmProfitability.margeEur, eurUahRate)
                        : null;

                    const overallMarginPct =
                      crmProfitability.marginPercentEquivalent;
                    const dealMargins = crmProfitability.deals
                      .map((d) => d.margin_percent)
                      .filter((p): p is number => p != null && Number.isFinite(p));
                    const averageDealMarginPct =
                      dealMargins.length > 0
                        ? Math.round(
                            (dealMargins.reduce((a, b) => a + b, 0) /
                              dealMargins.length) *
                              10
                          ) / 10
                        : null;

                    const renderDealsTable = (
                      deals: typeof crmProfitability.deals,
                      unit: string
                    ) => (
                      <div className="rounded-lg border overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b bg-muted/40 text-left">
                              <th className="px-3 py-2 font-medium">Дата</th>
                              <th className="px-3 py-2 font-medium">Клієнт</th>
                              <th className="px-3 py-2 font-medium">Угода</th>
                              <th className="px-3 py-2 font-medium text-right">
                                Виручка
                              </th>
                              <th className="px-3 py-2 font-medium text-right">
                                Маржа
                              </th>
                              <th className="px-3 py-2 font-medium text-right">%</th>
                            </tr>
                          </thead>
                          <tbody>
                            {deals.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={6}
                                  className="px-3 py-4 text-center text-muted-foreground"
                                >
                                  Немає угод у цій валюті за період
                                </td>
                              </tr>
                            ) : (
                              deals.map((deal) => (
                                <tr key={deal.id} className="border-b last:border-0">
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    {deal.shipment_date
                                      ? formatDate(
                                          `${deal.shipment_date}T12:00:00.000Z`
                                        )
                                      : "—"}
                                  </td>
                                  <td className="px-3 py-2">
                                    {deal.customer_name.trim() || "—"}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                                    #{deal.crm_id}
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums">
                                    {formatNumberWithUnit(deal.total_amount, unit)}
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums">
                                    {formatNumberWithUnit(deal.marge_amount, unit)}
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums">
                                    {deal.margin_percent != null
                                      ? `${formatNumber(deal.margin_percent)}%`
                                      : "—"}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    );

                    return (
                      <div className="space-y-6">
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="rounded-lg border bg-muted/30 p-4">
                            <p className="text-xs text-muted-foreground">Угод разом</p>
                            <p className="text-2xl font-semibold tabular-nums">
                              {formatNumber(crmProfitability.dealsCount)}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                              {formatNumber(uahDeals.length)} UAH ·{" "}
                              {formatNumber(eurDeals.length)} EUR
                            </p>
                          </div>
                          <div className="rounded-lg border bg-primary/5 border-primary/20 p-4">
                            <p className="text-xs text-muted-foreground">
                              Загальна рентабельність
                            </p>
                            <p className="text-2xl font-semibold tabular-nums">
                              {overallMarginPct != null
                                ? `${formatNumber(overallMarginPct)}%`
                                : "—"}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                              Сумарна маржа / виручка (в грн)
                            </p>
                          </div>
                          <div className="rounded-lg border bg-muted/30 p-4">
                            <p className="text-xs text-muted-foreground">
                              Середня рентабельність угод
                            </p>
                            <p className="text-2xl font-semibold tabular-nums">
                              {averageDealMarginPct != null
                                ? `${formatNumber(averageDealMarginPct)}%`
                                : "—"}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                              Середнє % маржі по угодах
                            </p>
                          </div>
                          <div className="rounded-lg border bg-muted/30 p-4">
                            <p className="text-xs text-muted-foreground">
                              Виручка / маржа разом
                            </p>
                            <p className="text-lg font-semibold tabular-nums">
                              {crmProfitability.revenueUahEquivalent != null
                                ? formatNumberWithUnit(
                                    crmProfitability.revenueUahEquivalent,
                                    "₴"
                                  )
                                : "—"}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                              Маржа{" "}
                              {crmProfitability.margeUahEquivalent != null
                                ? formatNumberWithUnit(
                                    crmProfitability.margeUahEquivalent,
                                    "₴"
                                  )
                                : "—"}
                            </p>
                          </div>
                        </div>

                        <Card className="border-muted shadow-none">
                          <CardHeader className="pb-3">
                            <CardTitle className="text-base">Гривня (UAH)</CardTitle>
                            <CardDescription>
                              Відвантажені CRM-угоди в гривні за обраний період
                            </CardDescription>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            <div className="grid gap-3 sm:grid-cols-4">
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">Угод</p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {formatNumber(uahDeals.length)}
                                </p>
                              </div>
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">Виручка</p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {formatNumberWithUnit(
                                    crmProfitability.revenueUah,
                                    "₴"
                                  )}
                                </p>
                              </div>
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">Маржа</p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {formatNumberWithUnit(
                                    crmProfitability.margeUah,
                                    "₴"
                                  )}
                                </p>
                              </div>
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">
                                  Рентабельність
                                </p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {uahMarginPct != null
                                    ? `${formatNumber(uahMarginPct)}%`
                                    : "—"}
                                </p>
                              </div>
                            </div>
                            {renderDealsTable(uahDeals, "₴")}
                          </CardContent>
                        </Card>

                        <Card className="border-muted shadow-none">
                          <CardHeader className="pb-3">
                            <CardTitle className="text-base">Євро (EUR)</CardTitle>
                            <CardDescription>
                              Відвантажені CRM-угоди в євро за обраний період
                              {eurUahRate != null
                                ? ` · курс НБУ ${formatNumberWithUnit(eurUahRate, "₴/€")}${
                                    nbuExchangeDate ? ` · ${nbuExchangeDate}` : ""
                                  }`
                                : ""}
                            </CardDescription>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            <div className="grid gap-3 sm:grid-cols-4">
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">Угод</p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {formatNumber(eurDeals.length)}
                                </p>
                              </div>
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">Виручка</p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {formatNumberWithUnit(
                                    crmProfitability.revenueEur,
                                    "€"
                                  )}
                                </p>
                                {eurRevenueUah != null ? (
                                  <p className="text-xs text-muted-foreground mt-0.5">
                                    ≈ {formatNumberWithUnit(eurRevenueUah, "₴")}
                                  </p>
                                ) : null}
                              </div>
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">Маржа</p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {formatNumberWithUnit(
                                    crmProfitability.margeEur,
                                    "€"
                                  )}
                                </p>
                                {eurMargeUah != null ? (
                                  <p className="text-xs text-muted-foreground mt-0.5">
                                    ≈ {formatNumberWithUnit(eurMargeUah, "₴")}
                                  </p>
                                ) : null}
                              </div>
                              <div className="rounded-lg border bg-muted/30 p-3">
                                <p className="text-xs text-muted-foreground">
                                  Рентабельність
                                </p>
                                <p className="text-xl font-semibold tabular-nums">
                                  {eurMarginPct != null
                                    ? `${formatNumber(eurMarginPct)}%`
                                    : "—"}
                                </p>
                              </div>
                            </div>
                            {renderDealsTable(eurDeals, "€")}
                          </CardContent>
                        </Card>

                        {crmProfitability.revenueUahEquivalent != null ? (
                          <div className="rounded-lg border bg-muted/20 px-4 py-3 text-sm flex flex-wrap gap-x-6 gap-y-1">
                            <span className="text-muted-foreground">Разом у грн:</span>
                            <span>
                              Виручка{" "}
                              <span className="font-semibold tabular-nums">
                                {formatNumberWithUnit(
                                  crmProfitability.revenueUahEquivalent,
                                  "₴"
                                )}
                              </span>
                            </span>
                            <span>
                              Маржа{" "}
                              <span className="font-semibold tabular-nums">
                                {formatNumberWithUnit(
                                  crmProfitability.margeUahEquivalent ?? 0,
                                  "₴"
                                )}
                              </span>
                            </span>
                            <span>
                              Рентабельність{" "}
                              <span className="font-semibold tabular-nums">
                                {crmProfitability.marginPercentEquivalent != null
                                  ? `${formatNumber(crmProfitability.marginPercentEquivalent)}%`
                                  : "—"}
                              </span>
                            </span>
                          </div>
                        ) : null}
                      </div>
                    );
                  })()}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {canUseAi ? (
          <TabsContent value="ai" className="mt-0">
            <ProductionAiPanel
              ready={!isLoading}
              context={{
                periodStart: periodStartStr,
                periodEnd: periodEndStr,
                periodLabel,
                monthlyTaxesUah,
                monthlyElectricityUah,
                includeManagementSalaryInCost,
                latestPackingBagPriceUah,
              }}
            />
          </TabsContent>
        ) : null}
      </Tabs>

      <Dialog
        open={barkShipmentsDetailOpen}
        onOpenChange={setBarkShipmentsDetailOpen}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Відвантаження кори</DialogTitle>
            <DialogDescription>
              Деталізація за обраний період: {periodLabel}
            </DialogDescription>
          </DialogHeader>

          {barkShipmentsDetailLoading ? (
            <div className="space-y-4 py-2">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-[280px] w-full" />
            </div>
          ) : (
            <div className="space-y-8">
              <div>
                <h3 className="text-sm font-medium mb-3">По фракціях</h3>
                {!barkShipmentsBreakdown?.byProduct.length ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    Немає відвантажень кори за цей період
                  </p>
                ) : (
                  <div className="rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="text-left font-medium p-3">
                            Фракція (продукт)
                          </th>
                          <th className="text-right font-medium p-3 w-[120px]">
                            Кількість
                          </th>
                          <th className="text-right font-medium p-3 w-[100px]">
                            Частка
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const totalQty =
                            barkShipmentsBreakdown.byProduct.reduce(
                              (s, r) => s + r.quantity,
                              0
                            );
                          return barkShipmentsBreakdown.byProduct.map(
                            (row) => {
                              const pct =
                                totalQty > 0
                                  ? (row.quantity / totalQty) * 100
                                  : 0;
                              return (
                                <tr
                                  key={row.productName}
                                  className="border-b last:border-0"
                                >
                                  <td className="p-3">{row.productName}</td>
                                  <td className="p-3 text-right tabular-nums">
                                    {formatNumberWithUnit(row.quantity, "шт")}
                                  </td>
                                  <td className="p-3 text-right tabular-nums text-muted-foreground">
                                    {formatPercentage(pct, 1)}
                                  </td>
                                </tr>
                              );
                            }
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-sm font-medium mb-1">
                  {barkShipmentsBreakdown?.usesMonthlyTimeBuckets
                    ? "Помісячний графік"
                    : "Графік по днях"}
                </h3>
                {barkShipmentsBreakdown?.chartCaption ? (
                  <p className="text-xs text-muted-foreground mb-3">
                    {barkShipmentsBreakdown.chartCaption}
                  </p>
                ) : null}
                {!barkShipmentsBreakdown?.timeSeries.length ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    Немає даних для графіка
                  </p>
                ) : barkShipmentsBreakdown.timeSeries.every(
                    (p) => p.quantity === 0
                  ) ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    Усі періоди без відвантажень
                  </p>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <RechartsBarChart
                      data={barkShipmentsBreakdown.timeSeries}
                      margin={{ top: 8, right: 8, left: 8, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11 }}
                        interval={0}
                        angle={
                          barkShipmentsBreakdown?.usesMonthlyTimeBuckets
                            ? 0
                            : -35
                        }
                        textAnchor={
                          barkShipmentsBreakdown?.usesMonthlyTimeBuckets
                            ? "middle"
                            : "end"
                        }
                        height={
                          barkShipmentsBreakdown?.usesMonthlyTimeBuckets
                            ? 32
                            : 56
                        }
                      />
                      <YAxis
                        tick={{ fontSize: 12 }}
                        label={{
                          value: "Шт.",
                          angle: -90,
                          position: "insideLeft",
                        }}
                      />
                      <Tooltip
                        formatter={(value: number) =>
                          formatNumberWithUnit(value, "шт")
                        }
                        labelStyle={{ color: "hsl(var(--foreground))" }}
                        contentStyle={{
                          backgroundColor: "hsl(var(--background))",
                          border: "1px solid hsl(var(--border))",
                          borderRadius: "6px",
                        }}
                      />
                      <Bar
                        dataKey="quantity"
                        fill="hsl(var(--primary))"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={
                          barkShipmentsBreakdown?.usesMonthlyTimeBuckets
                            ? 48
                            : 28
                        }
                      />
                    </RechartsBarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={monthlyProductionChartOpen}
        onOpenChange={setMonthlyProductionChartOpen}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {productionChartUsesMonthlyBuckets
                ? "Помісячний графік виробництва"
                : "Виробництво по днях"}
            </DialogTitle>
            <DialogDescription>
              {statsDateRange ? (
                productionChartUsesMonthlyBuckets ? (
                  <>
                    Динаміка виробленої продукції по місяцях за період{" "}
                    {periodLabel}
                  </>
                ) : (
                  <>
                    Динаміка виробленої продукції по днях за період{" "}
                    {periodLabel}
                  </>
                )
              ) : (
                <>
                  Динаміка виробленої продукції по місяцях {selectedYear} року
                  (період на сторінці: {periodLabel})
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {monthlyProductionData.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              Немає даних про виробництво
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={monthlyProductionData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 12 }}
                  angle={productionChartUsesMonthlyBuckets ? 0 : -35}
                  textAnchor={productionChartUsesMonthlyBuckets ? "middle" : "end"}
                  height={productionChartUsesMonthlyBuckets ? 40 : 64}
                  interval={0}
                />
                <YAxis
                  tick={{ fontSize: 12 }}
                  label={{
                    value: "Кількість (шт)",
                    angle: -90,
                    position: "insideLeft",
                  }}
                />
                <Tooltip
                  formatter={(value: number) =>
                    formatNumberWithUnit(value, "шт")
                  }
                  labelStyle={{ color: "hsl(var(--foreground))" }}
                  contentStyle={{
                    backgroundColor: "hsl(var(--background))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: "6px",
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="production"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  dot={{ fill: "hsl(var(--primary))", r: 4 }}
                  activeDot={{ r: 6 }}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={averageProductionChartOpen}
        onOpenChange={setAverageProductionChartOpen}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {productionChartUsesMonthlyBuckets
                ? "Помісячний графік середнього виробництва"
                : "Середнє виробництво по днях"}
            </DialogTitle>
            <DialogDescription>
              {statsDateRange ? (
                productionChartUsesMonthlyBuckets ? (
                  <>
                    Динаміка середньої кількості на зміну по місяцях за період{" "}
                    {periodLabel}
                  </>
                ) : (
                  <>
                    Динаміка середньої кількості на зміну по днях за період{" "}
                    {periodLabel}
                  </>
                )
              ) : (
                <>
                  Динаміка середньої кількості продукції на зміну по місяцях{" "}
                  {selectedYear} року (період на сторінці: {periodLabel})
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {monthlyAverageProductionData.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              Немає даних про виробництво
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={monthlyAverageProductionData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 12 }}
                  angle={productionChartUsesMonthlyBuckets ? 0 : -35}
                  textAnchor={productionChartUsesMonthlyBuckets ? "middle" : "end"}
                  height={productionChartUsesMonthlyBuckets ? 40 : 64}
                  interval={0}
                />
                <YAxis
                  tick={{ fontSize: 12 }}
                  label={{
                    value: "Середнє (шт/зміну)",
                    angle: -90,
                    position: "insideLeft",
                  }}
                />
                <Tooltip
                  formatter={(value: number) =>
                    formatNumberWithUnit(value, "шт", {
                      maximumFractionDigits: 1,
                    })
                  }
                  labelStyle={{ color: "hsl(var(--foreground))" }}
                  contentStyle={{
                    backgroundColor: "hsl(var(--background))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: "6px",
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="average"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  dot={{ fill: "hsl(var(--primary))", r: 4 }}
                  activeDot={{ r: 6 }}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}
