import { loadExternalSnapshot } from "@/lib/external-api/load-statistics";
import {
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
    const period = parseDatePeriod(url.searchParams);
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
    });
  });
}
