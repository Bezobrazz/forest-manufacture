import { getKyivDateString } from "@/lib/datetime/kyiv";
import { ExternalApiRequestError } from "@/lib/external-api/errors";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;

export type DatePeriod = {
  from: string;
  to: string;
  label: string;
};

const pad = (value: number) => String(value).padStart(2, "0");

export function formatPeriodLabel(from: string, to: string): string {
  return `${formatUaDate(from)}–${formatUaDate(to)}`;
}

export function formatUaDate(ymd: string): string {
  const [year, month, day] = ymd.split("-");
  return `${day}.${month}.${year.slice(2)}`;
}

function ymdToUtcNoon(ymd: string): Date {
  const [year, month, day] = ymd.split("-").map((part) => Number.parseInt(part, 10));
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

function utcNoonToYmd(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function addUtcDays(ymd: string, days: number): string {
  const date = ymdToUtcNoon(ymd);
  date.setUTCDate(date.getUTCDate() + days);
  return utcNoonToYmd(date);
}

function daysBetweenInclusive(from: string, to: string): number {
  const ms = ymdToUtcNoon(to).getTime() - ymdToUtcNoon(from).getTime();
  return Math.floor(ms / 86_400_000) + 1;
}

/** Поточний календарний місяць за київським календарем. */
export function currentKyivMonthRange(now: Date = new Date()): DatePeriod {
  const today = getKyivDateString(now);
  const year = Number.parseInt(today.slice(0, 4), 10);
  const month = Number.parseInt(today.slice(5, 7), 10);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const from = `${year}-${pad(month)}-01`;
  const to = `${year}-${pad(month)}-${pad(lastDay)}`;
  return { from, to, label: formatPeriodLabel(from, to) };
}

/** Поточний тиждень субота–п’ятниця за київським календарем. */
export function currentKyivWeekRange(now: Date = new Date()): DatePeriod {
  const today = getKyivDateString(now);
  const weekday = ymdToUtcNoon(today).getUTCDay();
  const daysFromSaturday = (weekday + 1) % 7;
  const from = addUtcDays(today, -daysFromSaturday);
  const to = addUtcDays(from, 6);
  return { from, to, label: formatPeriodLabel(from, to) };
}

function parseYmd(value: string | null, name: string): string | null {
  if (value == null || value.trim() === "") return null;
  const ymd = value.trim();
  if (!YMD.test(ymd)) {
    throw new ExternalApiRequestError(`${name} має бути у форматі YYYY-MM-DD`);
  }
  return ymd;
}

export function parseDatePeriod(
  searchParams: URLSearchParams,
  now: Date = new Date(),
  fallback: DatePeriod = currentKyivWeekRange(now)
): DatePeriod {
  const from = parseYmd(searchParams.get("from"), "from") ?? fallback.from;
  const to = parseYmd(searchParams.get("to"), "to") ?? fallback.to;

  if (from > to) {
    throw new ExternalApiRequestError("from має бути не пізніше за to");
  }

  if (daysBetweenInclusive(from, to) > MAX_RANGE_DAYS) {
    throw new ExternalApiRequestError("Період не може перевищувати 366 днів");
  }

  return { from, to, label: formatPeriodLabel(from, to) };
}

export function parseOptionalNumber(
  searchParams: URLSearchParams,
  name: string
): number | undefined {
  const raw = searchParams.get(name);
  if (raw == null || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new ExternalApiRequestError(`${name} має бути невід’ємним числом`);
  }
  return value;
}

export function parseOptionalBoolean(
  searchParams: URLSearchParams,
  name: string
): boolean | undefined {
  const raw = searchParams.get(name);
  if (raw == null || raw.trim() === "") return undefined;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new ExternalApiRequestError(`${name} має бути true або false`);
}
