import { loadExternalInventory } from "@/lib/external-api/load-inventory";
import { handleExternalApiGet } from "@/lib/external-api/require-access";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleExternalApiGet(request, loadExternalInventory);
}
