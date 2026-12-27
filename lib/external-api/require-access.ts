import {
  getExternalApiKey,
  isExternalApiAuthorized,
} from "@/lib/external-api/auth";
import { ExternalApiRequestError } from "@/lib/external-api/errors";
import { checkExternalApiRateLimit } from "@/lib/external-api/rate-limit";

export function requireExternalApiAccess(
  request: Request
): { ok: true } | { ok: false; response: Response } {
  if (!getExternalApiKey()) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "External API is not configured" },
        { status: 503 }
      ),
    };
  }

  if (!isExternalApiAuthorized(request)) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 }
      ),
    };
  }

  const rate = checkExternalApiRateLimit("external");
  if (!rate.ok) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Забагато запитів. Спробуйте трохи пізніше." },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec) },
        }
      ),
    };
  }

  return { ok: true };
}

export async function handleExternalApiGet(
  request: Request,
  loader: () => Promise<unknown>
): Promise<Response> {
  const access = requireExternalApiAccess(request);
  if (!access.ok) return access.response;

  try {
    const data = await loader();
    return Response.json({ ok: true, data });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Не вдалося завантажити дані";
    const status = error instanceof ExternalApiRequestError ? 400 : 500;
    if (status === 500) {
      console.error("[external-api]", error);
    }
    return Response.json({ ok: false, error: message }, { status });
  }
}
