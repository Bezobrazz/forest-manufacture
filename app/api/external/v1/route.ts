import { EXTERNAL_API_CATALOG } from "@/lib/external-api/catalog";
import { handleExternalApiGet } from "@/lib/external-api/require-access";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleExternalApiGet(request, async () => EXTERNAL_API_CATALOG);
}
