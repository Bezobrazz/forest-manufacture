import { loadExternalShipmentHistory } from "@/lib/external-api/load-shipments";
import {
  currentKyivMonthRange,
  parseDatePeriod,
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
    return loadExternalShipmentHistory(period);
  });
}
