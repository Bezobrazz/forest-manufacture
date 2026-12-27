import { loadExternalShifts, parseShiftStatus } from "@/lib/external-api/load-shifts";
import { parseDatePeriod } from "@/lib/external-api/period";
import { handleExternalApiGet } from "@/lib/external-api/require-access";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleExternalApiGet(request, async () => {
    const url = new URL(request.url);
    return loadExternalShifts({
      period: parseDatePeriod(url.searchParams),
      status: parseShiftStatus(url.searchParams),
    });
  });
}
