import { createHash, timingSafeEqual } from "node:crypto";

const BEARER_PREFIX = /^Bearer\s+/i;

export function readBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header || !BEARER_PREFIX.test(header)) return null;
  const token = header.replace(BEARER_PREFIX, "").trim();
  return token.length > 0 ? token : null;
}

export function safeEqualSecret(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

export function getExternalApiKey(): string | null {
  const key = process.env.ERP_EXTERNAL_API_KEY?.trim();
  return key ? key : null;
}

export function isExternalApiAuthorized(request: Request): boolean {
  const secret = getExternalApiKey();
  const token = readBearerToken(request);
  if (!secret || !token) return false;
  return safeEqualSecret(token, secret);
}
