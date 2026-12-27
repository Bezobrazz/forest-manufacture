import { buildExternalOpenApi } from "@/lib/external-api/catalog";
import { requireExternalApiAccess } from "@/lib/external-api/require-access";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const access = requireExternalApiAccess(request);
  if (!access.ok) return access.response;

  const url = new URL(request.url);
  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || `${url.protocol}//${url.host}`;

  return Response.json(buildExternalOpenApi(baseUrl));
}
