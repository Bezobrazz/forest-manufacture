import { loadExternalShipmentQueue } from "@/lib/external-api/load-shipments";
import { handleExternalApiGet } from "@/lib/external-api/require-access";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return handleExternalApiGet(request, () => loadExternalShipmentQueue());
}
