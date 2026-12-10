/**
 * Where the link in a verification or password-reset email points.
 *
 * The link carries a single-use token that signs the holder in, so its origin
 * may only ever be one DVNT controls. The requesting `Origin` header and the
 * caller's `callbackURL` are both attacker-supplied on an unauthenticated
 * request and are honoured only when they match the allowlist exactly.
 */

export const PRODUCTION_WEB_ORIGIN = "https://dvntapp.live";

/** Origins DVNT serves in production. The only ones an emailed link may use by default. */
export const DEPLOYED_WEB_ORIGINS: readonly string[] = [
  PRODUCTION_WEB_ORIGIN,
  "https://www.dvntapp.live",
  "https://blog.dvntapp.live",
  "https://dvnt-blog.vercel.app",
];

/** Local development servers. Trusted for browser requests, never mailed unless a deployment opts in. */
export const LOCAL_DEV_WEB_ORIGINS: readonly string[] = [
  "http://localhost:3000",
  "http://localhost:5173",
];

export const FIRST_PARTY_WEB_ORIGINS: readonly string[] = [
  ...DEPLOYED_WEB_ORIGINS,
  ...LOCAL_DEV_WEB_ORIGINS,
];

/**
 * Origins an emailed link may point at. A production deployment must not mail
 * a sign-in token to `localhost`, so local origins are included only when the
 * deployment sets the flag (a developer's own stack).
 */
export function emailLinkOrigins(allowLocal: boolean): readonly string[] {
  return allowLocal ? FIRST_PARTY_WEB_ORIGINS : DEPLOYED_WEB_ORIGINS;
}

function originOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function tokenFrom(url: URL): string | null {
  return (
    url.searchParams.get("token") ||
    url.pathname.match(/\/(?:reset-password|verify-email)\/([^/?]+)/)?.[1] ||
    null
  );
}

/**
 * Rewrites Better Auth's edge link into a first-party page link with the
 * token in the query, so completing it never depends on a cookie set on the
 * Supabase domain.
 *
 * Returns `null` when the caller asked for an app-scheme callback
 * (`dvnt://`, `exp://`); those keep the edge link, which redirects into the
 * app.
 */
export function webFirstPartyEmailLink(
  url: string,
  requestOrigin: string | null | undefined,
  allowedOrigins: readonly string[] = DEPLOYED_WEB_ORIGINS,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const token = tokenFrom(parsed);
  if (!token) return null;

  const callbackURL = parsed.searchParams.get("callbackURL");
  const callbackOrigin = originOf(callbackURL);
  if (callbackURL && callbackOrigin) {
    if (allowedOrigins.includes(callbackOrigin)) {
      // Through URL, so the token lands in the query even when the callback
      // carries a #fragment.
      const target = new URL(callbackURL);
      target.searchParams.set("token", token);
      return target.toString();
    }
  } else if (callbackURL && callbackURL !== "/") {
    return null;
  }

  // No callback, or one on an origin we do not own. Better Auth's own
  // redirect would land on the Supabase origin's 404 root, so send the member
  // to the app's page for this action instead.
  const page = parsed.pathname.includes("reset-password")
    ? "/auth/reset-password"
    : "/auth/verify-email";
  const origin = originOf(requestOrigin);
  const base =
    origin && allowedOrigins.includes(origin) ? origin : PRODUCTION_WEB_ORIGIN;
  return `${base}${page}?token=${encodeURIComponent(token)}`;
}

/** A request path safe to log: reset and verify tokens are path segments. */
export function redactAuthPath(path: string): string {
  return path.replace(
    /\/(reset-password|verify-email)\/[^/?#]+/g,
    "/$1/[redacted]",
  );
}
