/**
 * Which request origins the auth function answers with credentialed CORS.
 *
 * The response carries `Access-Control-Allow-Credentials: true`, so reflecting
 * an origin hands that site the member's session on every auth route. Only
 * origins DVNT controls are reflected; any other origin gets no
 * `Access-Control-Allow-Origin` header and the browser blocks the read.
 *
 * NOT in this module (honest scope): it does not decide Better Auth's CSRF
 * origin check — that is the `trustedOrigins` option. `previewTrustedOrigin`
 * only supplies the one pattern both lists must agree on.
 *
 * STOP-THE-LINE CHECKS:
 *  - A Vercel project's production alias is `<project>.vercel.app`, and the
 *    name is first come, first served. A suffix such as "-dvnt.vercel.app" is
 *    therefore matched by any project someone names "<anything>-dvnt". The
 *    suffix narrows the previous `*.vercel.app` wildcard; it is not proof of
 *    ownership. Leave WEB_PREVIEW_ORIGIN_SUFFIX unset where previews do not
 *    need to sign in.
 */
import { FIRST_PARTY_WEB_ORIGINS } from "./email-link.ts";

/** Schemes the native apps and Expo dev client present as their origin. */
export const APP_ORIGIN_SCHEMES: readonly string[] = ["dvnt:", "exp+dvnt:", "exp:"];

/** Expo web dev server; trusted by Better Auth before this module existed. */
const LOCAL_EXPO_WEB_ORIGIN = "http://localhost:8081";

export interface CorsOriginPolicy {
  /** Exact web origins, already normalised (scheme + host + port). */
  origins: readonly string[];
  /** Validated preview hostname suffix, or null when previews are off. */
  previewSuffix: string | null;
}

function webOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Accepts only a suffix of three or more labels, e.g. "-dvnt.vercel.app" or
 * ".preview.dvntapp.live". Two labels is either a bare shared host
 * (".vercel.app", which would restore the wildcard this replaces) or a
 * registrable domain anyone could buy a match for ("-dvnt.app"); both are
 * rejected and previews stay off.
 */
export function parsePreviewSuffix(value: string | null | undefined): string | null {
  const suffix = (value ?? "").trim().toLowerCase();
  if (!/^[-.][a-z0-9-]+(\.[a-z0-9-]+)+$/.test(suffix)) return null;
  const labels = suffix.slice(1).split(".");
  if (labels.length < 3) return null;
  if (labels.some((label) => label.startsWith("-") || label.endsWith("-"))) return null;
  return suffix;
}

/** Builds the policy once from the function's environment values. */
export function buildCorsOriginPolicy(
  trustedOriginsEnv: string | null | undefined,
  previewSuffixEnv: string | null | undefined,
): CorsOriginPolicy {
  const fromEnv = (trustedOriginsEnv ?? "")
    .split(",")
    .map((entry) => webOrigin(entry.trim()))
    .filter((origin): origin is string => origin !== null);
  return {
    origins: [...new Set([...FIRST_PARTY_WEB_ORIGINS, LOCAL_EXPO_WEB_ORIGIN, ...fromEnv])],
    previewSuffix: parsePreviewSuffix(previewSuffixEnv),
  };
}

function isAppSchemeOrigin(origin: string): boolean {
  const scheme = origin.match(/^([a-z][a-z0-9+.-]*:)\/\//i)?.[1]?.toLowerCase();
  return scheme !== undefined && APP_ORIGIN_SCHEMES.includes(scheme);
}

function isPreviewOrigin(origin: string, suffix: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.origin !== origin) return false;
  const host = url.hostname;
  if (!host.endsWith(suffix)) return false;
  // One DNS label in front of the suffix: "a.b-dvnt.vercel.app" is not a
  // Vercel deployment and must not ride on the suffix.
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(host.slice(0, -suffix.length));
}

/**
 * The value for `Access-Control-Allow-Origin`, or null to send none.
 * The origin is echoed only when it is on the allowlist exactly as sent.
 */
export function allowedCorsOrigin(
  requestOrigin: string | null | undefined,
  policy: CorsOriginPolicy,
): string | null {
  if (!requestOrigin || requestOrigin === "null") return null;
  if (policy.origins.includes(requestOrigin)) return requestOrigin;
  if (isAppSchemeOrigin(requestOrigin)) return requestOrigin;
  if (policy.previewSuffix && isPreviewOrigin(requestOrigin, policy.previewSuffix)) {
    return requestOrigin;
  }
  return null;
}

/**
 * CORS headers for one request. Requests with no Origin (native clients,
 * server-to-server) are not CORS requests and get no allow-origin header.
 */
export function corsHeadersFor(
  requestOrigin: string | null | undefined,
  policy: CorsOriginPolicy,
  base: Readonly<Record<string, string>>,
): Record<string, string> {
  const allowed = allowedCorsOrigin(requestOrigin, policy);
  // Vary on every response so a cache never serves one origin's answer to another.
  return allowed
    ? { ...base, "Access-Control-Allow-Origin": allowed, Vary: "Origin" }
    : { ...base, Vary: "Origin" };
}

/**
 * The Better Auth `trustedOrigins` wildcard for preview deployments, or null.
 * Same env value and validation as CORS, so the two lists cannot disagree
 * about whether previews are on.
 */
export function previewTrustedOrigin(previewSuffixEnv: string | null | undefined): string | null {
  const suffix = parsePreviewSuffix(previewSuffixEnv);
  return suffix ? `https://*${suffix}` : null;
}
