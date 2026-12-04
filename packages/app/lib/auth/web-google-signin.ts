import { loginPathWithReturn, safeReturnTo } from "./return-to.ts";

const PRODUCTION_OAUTH_ORIGIN = "https://dvntapp.live";

/** OAuth state and session cookies are host-only. Keep the whole Google flow
 * on the registered origin when a buyer enters from the production alias. */
export function canonicalWebLogin(url: URL): URL | null {
  return url.hostname === "www.dvntapp.live" && url.pathname === "/auth/login"
    ? new URL(`/auth/login${url.search}`, PRODUCTION_OAUTH_ORIGIN)
    : null;
}

export function webGoogleCallbacks(origin: string, returnTo: string) {
  const destination = safeReturnTo(returnTo, "");
  const success = new URL("/auth/social-callback", origin);
  success.searchParams.set("social", "google");
  if (destination) success.searchParams.set("returnTo", destination);
  const failure = new URL(loginPathWithReturn(destination), origin);
  failure.searchParams.set("social", "google");
  return { callbackURL: success.href, errorCallbackURL: failure.href };
}

export function googleLoginFailurePath(returnTo: string): string {
  const path = new URL(loginPathWithReturn(returnTo), PRODUCTION_OAUTH_ORIGIN);
  path.searchParams.set("social", "google");
  path.searchParams.set("error", "session_unavailable");
  return `${path.pathname}${path.search}`;
}

export function googleLoginNotice(search: string): { message: string; signup: boolean } | null {
  const params = new URLSearchParams(search);
  if (params.get("social") !== "google" || !params.has("error")) return null;
  switch (params.get("error")) {
    case "signup_disabled":
      return { message: "New to DVNT? Create your account first to verify your age, then return to your tickets.", signup: true };
    case "access_denied":
      return { message: "Google sign-in was canceled. Try again or sign in with email.", signup: false };
    default:
      return { message: "Google sign-in didn’t finish. Try again or sign in with email.", signup: false };
  }
}
