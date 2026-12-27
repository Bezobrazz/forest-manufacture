"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { createFieldCommerceTrip } from "@/app/m/actions";
import type { Vehicle } from "@/app/vehicles/actions";
import { TripDateField } from "@/components/trip-date-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  calculateTripMetrics,
  type DistanceInputMode,
  type DriverPayMode,
} from "@/lib/trips/calc";
import { tripFormSchema } from "@/lib/trips/schemas";
import {
  formatKm,
  formatL,
  formatPercent,
  formatUah,
  parseNumericInput,
} from "@/lib/format";
import { dateToYYYYMMDD } from "@/lib/utils";

const driverPayModeLabels: Record<DriverPayMode, string> = {
  per_trip: "За рейс",
  per_day: "За день",
  percent_of_freight: "% від фрахту",
};

type Props = {
  accessName: string;
  vehicles: Vehicle[];
  lastVehicleId: string | null;
};

function parseNum(value: string): number | null {
  const v = value.trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function createSubmissionKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function getMileageFields(
  distanceInputMode: DistanceInputMode,
  startOdometer: string,
  endOdometer: string,
  totalDistanceKm: string
) {
  if (distanceInputMode === "total") {
    return {
      distance_input_mode: "total" as const,
      start_odometer_km: null,
      end_odometer_km: null,
      total_distance_km: parseNum(totalDistanceKm),
    };
  }

  return {
    distance_input_mode: "odometer" as const,
    start_odometer_km: parseNum(startOdometer),
    end_odometer_km: parseNum(endOdometer),
    total_distance_km: null,
  };
}

export function FieldCommerceTripForm({
  accessName,
  vehicles,
  lastVehicleId,
}: Props) {
  const router = useRouter();
  const defaultVehicleId =
    lastVehicleId && vehicles.some((v) => v.id === lastVehicleId)
      ? lastVehicleId
      : (vehicles[0]?.id ?? "");

  const [name, setName] = useState("");
  const [tripStartDate, setTripStartDate] = useState(() => new Date());
  const [tripEndDate, setTripEndDate] = useState(() => new Date());
  const [tripStartDateOpen, setTripStartDateOpen] = useState(false);
  const [tripEndDateOpen, setTripEndDateOpen] = useState(false);
  const [vehicleId, setVehicleId] = useState(defaultVehicleId);
  const [startOdometer, setStartOdometer] = useState("");
  const [endOdometer, setEndOdometer] = useState("");
  const [distanceInputMode, setDistanceInputMode] =
    useState<DistanceInputMode>("odometer");
  const [totalDistanceKm, setTotalDistanceKm] = useState("");
  const [fuelConsumption, setFuelConsumption] = useState("");
  const [fuelPrice, setFuelPrice] = useState("");
  const [depreciation, setDepreciation] = useState("");
  const [daysCount, setDaysCount] = useState("1");
  const [dailyTaxes, setDailyTaxes] = useState("150");
  const [freightUah, setFreightUah] = useState("0");
  const [driverPayMode, setDriverPayMode] = useState<DriverPayMode>("per_trip");
  const [driverPayUah, setDriverPayUah] = useState("0");
  const [driverPayUahPerDay, setDriverPayUahPerDay] = useState("0");
  const [driverPayPercentOfFreight, setDriverPayPercentOfFreight] =
    useState("0");
  const [extraCostsUah, setExtraCostsUah] = useState("0");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const submitLockRef = useRef(false);
  const submissionKeyRef = useRef(createSubmissionKey());

  useEffect(() => {
    if (!vehicleId || vehicles.length === 0) return;
    const vehicle = vehicles.find((v) => v.id === vehicleId);
    if (!vehicle) return;
    if (vehicle.default_fuel_consumption_l_per_100km != null) {
      setFuelConsumption(String(vehicle.default_fuel_consumption_l_per_100km));
    }
    if (vehicle.default_depreciation_uah_per_km != null) {
      setDepreciation(String(vehicle.default_depreciation_uah_per_km));
    }
    if (vehicle.default_daily_taxes_uah != null) {
      setDailyTaxes(String(vehicle.default_daily_taxes_uah));
    }
  }, [vehicleId, vehicles]);

  const previewMetrics = useMemo(() => {
    const mileage = getMileageFields(
      distanceInputMode,
      startOdometer,
      endOdometer,
      totalDistanceKm
    );
    try {
      return {
        metrics: calculateTripMetrics({
          user_id: "",
          vehicle_id: vehicleId,
          trip_start_date: dateToYYYYMMDD(tripStartDate),
          trip_end_date: dateToYYYYMMDD(tripEndDate),
          trip_type: "commerce",
          ...mileage,
          fuel_consumption_l_per_100km: parseNum(fuelConsumption),
          fuel_price_uah_per_l: parseNum(fuelPrice),
          depreciation_uah_per_km: parseNum(depreciation),
          days_count: parseNum(daysCount) ?? 1,
          daily_taxes_uah: parseNum(dailyTaxes) ?? 150,
          freight_uah: parseNum(freightUah) ?? 0,
          driver_pay_mode: driverPayMode,
          driver_pay_uah:
            driverPayMode === "per_trip" ? parseNum(driverPayUah) ?? 0 : 0,
          driver_pay_uah_per_day:
            driverPayMode === "per_day" ? parseNum(driverPayUahPerDay) ?? 0 : 0,
          driver_pay_percent_of_freight:
            driverPayMode === "percent_of_freight"
              ? parseNum(driverPayPercentOfFreight) ?? 0
              : null,
          extra_costs_uah: parseNum(extraCostsUah) ?? 0,
        }),
        error: null as string | null,
      };
    } catch (err) {
      return {
        metrics: null,
        error: err instanceof Error ? err.message : "Помилка розрахунку",
      };
    }
  }, [
    vehicleId,
    tripStartDate,
    tripEndDate,
    distanceInputMode,
    startOdometer,
    endOdometer,
    totalDistanceKm,
    fuelConsumption,
    fuelPrice,
    depreciation,
    daysCount,
    dailyTaxes,
    freightUah,
    driverPayMode,
    driverPayUah,
    driverPayUahPerDay,
    driverPayPercentOfFreight,
    extraCostsUah,
  ]);

  const extraCostsNum = parseNum(extraCostsUah) ?? 0;
  const statusIcon =
    previewMetrics.metrics?.status === "profit"
      ? "✅"
      : previewMetrics.metrics?.status === "breakeven"
        ? "⚠️"
        : "❌";
  const statusLabel =
    previewMetrics.metrics?.status === "profit"
      ? "Прибуток"
      : previewMetrics.metrics?.status === "breakeven"
        ? "Нуль"
        : "Збиток";

  function resetForm() {
    setName("");
    setTripStartDate(new Date());
    setTripEndDate(new Date());
    setVehicleId(defaultVehicleId);
    setStartOdometer("");
    setEndOdometer("");
    setDistanceInputMode("odometer");
    setTotalDistanceKm("");
    setFuelPrice("");
    setDaysCount("1");
    setFreightUah("0");
    setDriverPayMode("per_trip");
    setDriverPayUah("0");
    setDriverPayUahPerDay("0");
    setDriverPayPercentOfFreight("0");
    setExtraCostsUah("0");
    setNotes("");
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || submitLockRef.current) return;

    const mileage = getMileageFields(
      distanceInputMode,
      startOdometer,
      endOdometer,
      totalDistanceKm
    );
    const payloadForValidation = {
      name: name.trim(),
      trip_start_date: dateToYYYYMMDD(tripStartDate),
      trip_end_date: dateToYYYYMMDD(tripEndDate),
      vehicle_id: vehicleId,
      trip_type: "commerce" as const,
      ...mileage,
      fuel_consumption_l_per_100km: parseNum(fuelConsumption),
      fuel_price_uah_per_l: parseNum(fuelPrice),
      depreciation_uah_per_km: parseNum(depreciation),
      days_count: parseNum(daysCount) ?? 1,
      daily_taxes_uah: parseNum(dailyTaxes) ?? 150,
      freight_uah: parseNum(freightUah) ?? 0,
      driver_pay_mode: driverPayMode,
      driver_pay_uah:
        driverPayMode === "per_trip" ? parseNum(driverPayUah) ?? 0 : 0,
      driver_pay_uah_per_day:
        driverPayMode === "per_day" ? parseNum(driverPayUahPerDay) ?? 0 : 0,
      driver_pay_percent_of_freight:
        driverPayMode === "percent_of_freight"
          ? parseNum(driverPayPercentOfFreight) ?? 0
          : null,
      extra_costs_uah: parseNum(extraCostsUah) ?? 0,
      bags_count: null,
      notes: notes.trim() || null,
    };
    const parsed = tripFormSchema.safeParse(payloadForValidation);
    if (!parsed.success) {
      const first = parsed.error.flatten().fieldErrors;
      const msg =
        first.total_distance_km?.[0] ??
        first.end_odometer_km?.[0] ??
        first.name?.[0] ??
        first.trip_start_date?.[0] ??
        first.trip_end_date?.[0] ??
        first.vehicle_id?.[0] ??
        first.trip_type?.[0] ??
        parsed.error.message;
      toast.error(msg);
      return;
    }

    submitLockRef.current = true;
    setPending(true);
    try {
      const result = await createFieldCommerceTrip({
        name: payloadForValidation.name,
        tripStartDate: payloadForValidation.trip_start_date,
        tripEndDate: payloadForValidation.trip_end_date,
        vehicleId: payloadForValidation.vehicle_id,
        distanceInputMode: payloadForValidation.distance_input_mode,
        startOdometerKm: payloadForValidation.start_odometer_km,
        endOdometerKm: payloadForValidation.end_odometer_km,
        totalDistanceKm: payloadForValidation.total_distance_km,
        fuelConsumptionLPer100km:
          payloadForValidation.fuel_consumption_l_per_100km,
        fuelPriceUahPerL: payloadForValidation.fuel_price_uah_per_l,
        depreciationUahPerKm: payloadForValidation.depreciation_uah_per_km,
        daysCount: payloadForValidation.days_count,
        dailyTaxesUah: payloadForValidation.daily_taxes_uah,
        freightUah: payloadForValidation.freight_uah,
        driverPayMode: payloadForValidation.driver_pay_mode,
        driverPayUah: payloadForValidation.driver_pay_uah,
        driverPayUahPerDay: payloadForValidation.driver_pay_uah_per_day,
        driverPayPercentOfFreight:
          payloadForValidation.driver_pay_percent_of_freight,
        extraCostsUah: payloadForValidation.extra_costs_uah,
        notes: payloadForValidation.notes,
        submissionKey: submissionKeyRef.current,
      });
      if (!result.ok) {
        toast.error("Помилка", { description: result.error });
        submissionKeyRef.current = createSubmissionKey();
        return;
      }
      toast.success("Комерційну поїздку збережено");
      submissionKeyRef.current = createSubmissionKey();
      resetForm();
      router.refresh();
    } finally {
      submitLockRef.current = false;
      setPending(false);
    }
  }

  if (vehicles.length === 0) {
    return (
      <p className="text-sm text-destructive">
        Немає транспорту в автопарку. Додайте авто в ERP, потім повторіть.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Ви входите як{" "}
        <span className="font-semibold text-foreground">{accessName}</span>
      </p>

      <section className="space-y-4 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
        <h2 className="text-base font-semibold">Основне</h2>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_trip_name">Назва поїздки *</Label>
          <Input
            id="commerce_trip_name"
            className="h-11 text-base"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Наприклад: Рейс Київ — Львів"
            required
          />
        </div>
        <TripDateField
          id="commerce_trip_start_date"
          label="Дата початку *"
          date={tripStartDate}
          onSelect={(nextDate) => {
            setTripStartDate(nextDate);
            if (nextDate > tripEndDate) {
              setTripEndDate(nextDate);
            }
          }}
          open={tripStartDateOpen}
          onOpenChange={setTripStartDateOpen}
        />
        <TripDateField
          id="commerce_trip_end_date"
          label="Дата кінця *"
          date={tripEndDate}
          onSelect={setTripEndDate}
          open={tripEndDateOpen}
          onOpenChange={setTripEndDateOpen}
          disabled={(date) => {
            const start = new Date(tripStartDate);
            start.setHours(0, 0, 0, 0);
            const candidate = new Date(date);
            candidate.setHours(0, 0, 0, 0);
            return candidate < start;
          }}
        />
        <div className="space-y-1.5">
          <Label>Транспорт *</Label>
          <Select value={vehicleId} onValueChange={setVehicleId}>
            <SelectTrigger className="h-11 text-base">
              <SelectValue placeholder="Оберіть транспорт" />
            </SelectTrigger>
            <SelectContent>
              {vehicles.map((vehicle) => (
                <SelectItem key={vehicle.id} value={vehicle.id}>
                  {vehicle.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
        <h2 className="text-base font-semibold">Пробіг</h2>
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant={distanceInputMode === "odometer" ? "default" : "outline"}
            className="h-11 text-sm"
            disabled={pending}
            onClick={() => setDistanceInputMode("odometer")}
          >
            Початок і кінець
          </Button>
          <Button
            type="button"
            variant={distanceInputMode === "total" ? "default" : "outline"}
            className="h-11 text-sm"
            disabled={pending}
            onClick={() => setDistanceInputMode("total")}
          >
            Загальний км
          </Button>
        </div>
        {distanceInputMode === "total" ? (
          <div className="space-y-1.5">
            <Label htmlFor="commerce_total_distance">
              Загальний кілометраж (км)
            </Label>
            <Input
              id="commerce_total_distance"
              inputMode="decimal"
              className="h-11 text-base"
              value={totalDistanceKm}
              onChange={(e) =>
                setTotalDistanceKm(parseNumericInput(e.target.value))
              }
              placeholder="0"
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="commerce_odo_start">Початок (км)</Label>
              <Input
                id="commerce_odo_start"
                inputMode="decimal"
                className="h-11 text-base"
                value={startOdometer}
                onChange={(e) =>
                  setStartOdometer(parseNumericInput(e.target.value))
                }
                placeholder="0"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="commerce_odo_end">Кінець (км)</Label>
              <Input
                id="commerce_odo_end"
                inputMode="decimal"
                className="h-11 text-base"
                value={endOdometer}
                onChange={(e) =>
                  setEndOdometer(parseNumericInput(e.target.value))
                }
                placeholder="0"
              />
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
        <h2 className="text-base font-semibold">Паливо та амортизація</h2>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_fuel_consumption">Витрата (л/100 км)</Label>
          <Input
            id="commerce_fuel_consumption"
            inputMode="decimal"
            className="h-11 text-base"
            value={fuelConsumption}
            onChange={(e) =>
              setFuelConsumption(parseNumericInput(e.target.value))
            }
            placeholder="12"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_fuel_price">Ціна за л (грн)</Label>
          <Input
            id="commerce_fuel_price"
            inputMode="decimal"
            className="h-11 text-base"
            value={fuelPrice}
            onChange={(e) => setFuelPrice(parseNumericInput(e.target.value))}
            placeholder="0"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_depreciation">Амортизація (грн/км)</Label>
          <Input
            id="commerce_depreciation"
            inputMode="decimal"
            className="h-11 text-base"
            value={depreciation}
            onChange={(e) => setDepreciation(parseNumericInput(e.target.value))}
            placeholder="1.2"
          />
        </div>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
        <h2 className="text-base font-semibold">Дні, податки та дохід</h2>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_days_count">Кількість днів</Label>
          <Input
            id="commerce_days_count"
            inputMode="numeric"
            className="h-11 text-base"
            value={daysCount}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 4);
              setDaysCount(v || "1");
            }}
            placeholder="1"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_daily_taxes">Щоденні податки (грн)</Label>
          <Input
            id="commerce_daily_taxes"
            inputMode="decimal"
            className="h-11 text-base"
            value={dailyTaxes}
            onChange={(e) => setDailyTaxes(parseNumericInput(e.target.value))}
            placeholder="150"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_freight">Фрахт — дохід (грн)</Label>
          <Input
            id="commerce_freight"
            inputMode="decimal"
            className="h-11 text-base"
            value={freightUah}
            onChange={(e) => setFreightUah(parseNumericInput(e.target.value))}
            placeholder="0"
          />
        </div>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
        <h2 className="text-base font-semibold">Водій</h2>
        <div className="space-y-1.5">
          <Label>Оплата</Label>
          <Select
            value={driverPayMode}
            onValueChange={(v) => setDriverPayMode(v as DriverPayMode)}
          >
            <SelectTrigger className="h-11 text-base">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="per_trip">
                {driverPayModeLabels.per_trip}
              </SelectItem>
              <SelectItem value="per_day">
                {driverPayModeLabels.per_day}
              </SelectItem>
              <SelectItem value="percent_of_freight">
                {driverPayModeLabels.percent_of_freight}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        {driverPayMode === "per_trip" ? (
          <div className="space-y-1.5">
            <Label htmlFor="commerce_driver_pay">Сума за рейс (грн)</Label>
            <Input
              id="commerce_driver_pay"
              inputMode="decimal"
              className="h-11 text-base"
              value={driverPayUah}
              onChange={(e) =>
                setDriverPayUah(parseNumericInput(e.target.value))
              }
              placeholder="0"
            />
          </div>
        ) : driverPayMode === "percent_of_freight" ? (
          <div className="space-y-1.5">
            <Label htmlFor="commerce_driver_percent">
              Відсоток від фрахту (%)
            </Label>
            <Input
              id="commerce_driver_percent"
              inputMode="decimal"
              className="h-11 text-base"
              value={driverPayPercentOfFreight}
              onChange={(e) =>
                setDriverPayPercentOfFreight(parseNumericInput(e.target.value))
              }
              placeholder="0"
            />
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="commerce_driver_day">Сума за день (грн)</Label>
            <Input
              id="commerce_driver_day"
              inputMode="decimal"
              className="h-11 text-base"
              value={driverPayUahPerDay}
              onChange={(e) =>
                setDriverPayUahPerDay(parseNumericInput(e.target.value))
              }
              placeholder="0"
            />
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
        <h2 className="text-base font-semibold">Інше</h2>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_extra_costs">Інші витрати (грн)</Label>
          <Input
            id="commerce_extra_costs"
            inputMode="decimal"
            className="h-11 text-base"
            value={extraCostsUah}
            onChange={(e) =>
              setExtraCostsUah(parseNumericInput(e.target.value))
            }
            placeholder="0"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commerce_notes">Нотатки</Label>
          <Textarea
            id="commerce_notes"
            className="min-h-[88px] text-base"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Додаткова інформація про поїздку"
          />
        </div>
      </section>

      <section className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
        <h2 className="text-base font-semibold">Результат</h2>
        {previewMetrics.error ? (
          <p className="text-sm text-destructive">{previewMetrics.error}</p>
        ) : previewMetrics.metrics ? (
          <div className="space-y-2 text-sm">
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Відстань</span>
              <span className="tabular-nums">
                {formatKm(previewMetrics.metrics.distance_km)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Паливо витрачено</span>
              <span className="tabular-nums">
                {formatL(previewMetrics.metrics.fuel_used_l)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Витрати на паливо</span>
              <span className="tabular-nums">
                {formatUah(previewMetrics.metrics.fuel_cost_uah)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Амортизація</span>
              <span className="tabular-nums">
                {formatUah(previewMetrics.metrics.depreciation_cost_uah)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Податки</span>
              <span className="tabular-nums">
                {formatUah(previewMetrics.metrics.taxes_cost_uah)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Водій</span>
              <span className="tabular-nums">
                {formatUah(previewMetrics.metrics.driver_cost_uah)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Інші витрати</span>
              <span className="tabular-nums">{formatUah(extraCostsNum)}</span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5 font-medium">
              <span className="text-muted-foreground">Всього витрат</span>
              <span className="tabular-nums">
                {formatUah(previewMetrics.metrics.total_costs_uah)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5 font-medium">
              <span className="text-muted-foreground">Прибуток</span>
              <span className="tabular-nums">
                {formatUah(previewMetrics.metrics.profit_uah)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">Прибуток/км</span>
              <span className="tabular-nums">
                {formatUah(previewMetrics.metrics.profit_per_km_uah)}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b py-1.5">
              <span className="text-muted-foreground">ROI</span>
              <span className="tabular-nums">
                {formatPercent(previewMetrics.metrics.roi_percent)}
              </span>
            </div>
            <div className="flex items-center gap-2 pt-1 font-medium">
              <span>{statusIcon}</span>
              <span>{statusLabel}</span>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Заповніть пробіг для розрахунку
          </p>
        )}
      </section>

      <Button
        type="submit"
        className="h-12 w-full text-base"
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Збереження…
          </>
        ) : (
          "Зберегти комерційну поїздку"
        )}
      </Button>
    </form>
  );
}
