import { loadExternalShipmentCalendar } from "@/lib/external-api/load-shipments";
import { ExternalApiRequestError } from "@/lib/external-api/errors";
import { parseOptionalNumber } from "@/lib/external-api/period";
import { handleExternalApiGet } from "@/lib/external-api/require-access";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return handleExternalApiGet(request, async () => {
    const url = new URL(request.url);
    const productId = parseOptionalNumber(url.searchParams, "productId");
    const quantity = parseOptionalNumber(url.searchParams, "quantity");

    if ((productId == null) !== (quantity == null)) {
      throw new ExternalApiRequestError(
        "productId і quantity потрібно передавати разом"
      );
    }
    if (productId != null && (!Number.isInteger(productId) || productId <= 0)) {
      throw new ExternalApiRequestError("productId має бути додатним цілим числом");
    }
    if (quantity != null && quantity <= 0) {
      throw new ExternalApiRequestError("quantity має бути більшим за 0");
    }

    return loadExternalShipmentCalendar(
      productId != null && quantity != null ? { productId, quantity } : undefined
    );
  });
}
