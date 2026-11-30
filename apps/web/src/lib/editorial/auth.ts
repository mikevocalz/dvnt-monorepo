import { timingSafeEqual, createHash } from "node:crypto";

export type EditorialSecretKind = "render" | "cron";

export interface SecretCheckResult {
  ok: boolean;
  kind?: EditorialSecretKind;
}

function secretsEqual(presented: string, expected: string): boolean {
  const left = createHash("sha256").update(presented).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

// Verifies the dispatcher secret without ever logging or returning it.
// Either EDITORIAL_RENDER_SECRET or EDITORIAL_CRON_SECRET may authenticate.
export function verifyEditorialSecret(
  presented: string | null | undefined,
  env: Readonly<Record<string, string | undefined>>,
): SecretCheckResult {
  if (!presented || presented.length === 0 || presented.length > 256) return { ok: false };
  const renderSecret = env.EDITORIAL_RENDER_SECRET;
  const cronSecret = env.EDITORIAL_CRON_SECRET;
  if (!renderSecret && !cronSecret) return { ok: false };
  if (renderSecret && secretsEqual(presented, renderSecret)) return { ok: true, kind: "render" };
  if (cronSecret && secretsEqual(presented, cronSecret)) return { ok: true, kind: "cron" };
  return { ok: false };
}

export function secretFromHeaders(headers: { get(name: string): string | null }): string | null {
  // Primary contract header plus the legacy cron header the database
  // dispatcher function uses, both verified against the same secrets.
  return headers.get("x-editorial-render-secret") ?? headers.get("x-cron-secret");
}
