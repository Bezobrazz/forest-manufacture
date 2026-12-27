import { loadExternalSnapshot } from "@/lib/external-api/load-statistics";
import {
  currentKyivMonthRange,
  parseDatePeriod,
  parseOptionalBoolean,
  parseOptionalNumber,
} from "@/lib/external-api/period";
import { handleExternalApiGet } from "@/lib/external-api/require-access";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return handleExternalApiGet(request, async () => {
    const url = new URL(request.url);
    const period = parseDatePeriod(
      url.searchParams,
      new Date(),
      currentKyivMonthRange()
    );
    return loadExternalSnapshot({
      period,
      monthlyTaxesUah: parseOptionalNumber(url.searchParams, "monthlyTaxesUah"),
      monthlyElectricityUah: parseOptionalNumber(
        url.searchParams,
        "monthlyElectricityUah"
      ),
      includeManagementSalaryInCost: parseOptionalBoolean(
        url.searchParams,
        "includeManagementSalaryInCost"
      ),
      markupPercent: parseOptionalNumber(url.searchParams, "markupPercent"),
      eurAddPerBag: parseOptionalNumber(url.searchParams, "eurAddPerBag"),
    });
  });
}
