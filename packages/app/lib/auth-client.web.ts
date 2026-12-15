import { authPathWithReturn, readReturnToFromUrl } from "./auth/return-to";
/**
 * Better Auth Client for Web (Vite)
 * Uses cookies + credentials:include — no expo-secure-store, no @better-auth/expo
 */

import { publishSessionBoundary, subscribeSessionLifecycle, getSessionLifecycle } from "./auth/session-lifecycle";
import { installSessionCrossTab } from "./auth/session-cross-tab";
import { QueryClient } from "@tanstack/react-query";
import { logAuth, type SignOutReason } from "./auth/auth-logger";
// Better Auth client now lives in @dvnt/auth (PROMPT 0 §3); web plumbing stays here.
import { authClient as baseAuthClient } from "@dvnt/auth";
import { useAuthStore } from "./stores/auth-store";
import {
  createAccountTokenCache,
  withAccountTokenInvalidation,
} from "./auth/account-token-cache";

// Subscribe lazily: auth-store imports this module during its own creation.
let observingTokenOwner = false;
const tokenCache = createAccountTokenCache({
  getIdentity: () => {
    if (!observingTokenOwner) {
      observingTokenOwner = true;
      useAuthStore.subscribe(() => tokenCache.observeIdentity());
    }
    return useAuthStore.getState().user;
  },
  getSession: () => baseAuthClient.getSession(),
  onError: (error) => logAuth("AUTH_REFRESH_FAIL", { error: String(error) }),
  onSessionBoundary: publishSessionBoundary,
});

// Cookie changes in another tab must never leave this tab's cached token alive.
// Revalidate through Better Auth; never adopt another tab's supplied identity.
if (typeof window !== "undefined") {
  const target = window as Window & { __dvntSessionBoundaryCleanup?: () => void };
  target.__dvntSessionBoundaryCleanup?.();
  target.__dvntSessionBoundaryCleanup = installSessionCrossTab({
  target: window,
  subscribe: subscribeSessionLifecycle,
  revalidate: () => {
    const lifecycle = getSessionLifecycle();
    if (!lifecycle.ready) return;
    // Returning from a file picker is not an account change. Only a failed
    // identity check cancels editor work; successful same-account focus does not.
    void tokenCache.getToken(true).then((token) => {
      if (!token && getSessionLifecycle().epoch === lifecycle.epoch) {
        publishSessionBoundary({ ready: true });
        void reconcileCacheOwner();
      }
    });
  },
  invalidate: () => {
    tokenCache.invalidate();
    publishSessionBoundary({ ready: getSessionLifecycle().ready });
    void reconcileCacheOwner();
  },
  });
}

// Both named methods and authClient.signIn.* pass through the same boundary.
export const authClient = withAccountTokenInvalidation(baseAuthClient, tokenCache);
export const { signIn, signUp, signOut, useSession, getSession } = authClient;

type BetterAuthRecoveryClient = typeof authClient & {
  // Newer Better Auth (the client bundles 1.6.x) renamed forget-password ->
  // request-password-reset. The auth edge function only exposes
  // /request-password-reset, so the deprecated forgetPassword alias 404s.
  requestPasswordReset?: (args: { email: string; redirectTo: string }) => Promise<{ error?: { message?: string } | null }>;
  forgetPassword?: (args: { email: string; redirectTo: string }) => Promise<{ error?: { message?: string } | null }>;
  resetPassword?: (args: { newPassword: string; token?: string }) => Promise<{ error?: { message?: string } | null }>;
  sendVerificationEmail?: (args: { email: string; callbackURL?: string }) => Promise<{ error?: { message?: string } | null }>;
  verifyEmail?: (args: { query: { token: string } }) => Promise<{ data?: { status?: boolean } | null; error?: { message?: string } | null }>;
};

const recoveryClient = authClient as BetterAuthRecoveryClient;

// SSR-safe: `window` is undefined during Next's server render.
export const AUTH_RECOVERY_REDIRECT =
  typeof window !== "undefined"
    ? `${window.location.origin}/auth/reset-password`
    : "/auth/reset-password";

export async function requestPasswordReset(email: string) {
  // Prefer the current method (/request-password-reset, which the edge
  // function serves); fall back to the legacy alias for older servers.
  const fn = recoveryClient.requestPasswordReset ?? recoveryClient.forgetPassword;
  if (!fn) throw new Error("Password reset not available");
  const redirectTo = typeof window !== "undefined"
    ? `${window.location.origin}${authPathWithReturn('/auth/reset-password', readReturnToFromUrl(''))}`
    : AUTH_RECOVERY_REDIRECT;
  return fn({ email, redirectTo });
}

export async function submitPasswordReset(newPassword: string, token?: string) {
  if (!recoveryClient.resetPassword) throw new Error("Password reset not available");
  // Web reset is TOKEN-BASED: the email link carries ?token= and we complete
  // the reset with it directly (no session cookie, which Better Auth sets on the
  // Supabase domain — not the app domain).
  return recoveryClient.resetPassword(
    token ? { newPassword, token } : { newPassword },
  );
}

/** Token-based email verification (web) — completes with the ?token= from the
 *  email link instead of relying on a cross-domain session cookie. */
export async function submitEmailVerification(token: string) {
  if (!recoveryClient.verifyEmail) throw new Error("Email verification not available");
  return recoveryClient.verifyEmail({ query: { token } });
}

export async function resendVerificationEmail(email: string) {
  if (!recoveryClient.sendVerificationEmail) throw new Error("Email verification not available");
  // Without a callbackURL the emitted link 302s to "/" on the Supabase
  // origin after verifying — a dead page. Point it at this app's own
  // verify screen so the click lands back on a working page.
  const callbackURL =
    typeof window !== "undefined"
      ? `${window.location.origin}${authPathWithReturn('/auth/verify-email', readReturnToFromUrl(''))}`
      : "https://dvntapp.live/auth/verify-email";
  return recoveryClient.sendVerificationEmail({ email, callbackURL });
}

let globalQueryClient: QueryClient | null = null;
export function setQueryClient(client: QueryClient) { globalQueryClient = client; }
export function getQueryClient(): QueryClient | null { return globalQueryClient; }

// The Next app's client is created inside its provider and never passes
// through setQueryClient, so sign-out must also reach the one the provider
// published. Same slot as @dvnt/api's activeQueryClient; read here by key
// because this adapter is also loaded standalone, without package resolution.
const PROVIDER_QUERY_CLIENT_SLOT = Symbol.for("dvnt.activeQueryClient");
function isQueryClient(value: unknown): value is QueryClient {
  return typeof value === "object" && value !== null
    && typeof Reflect.get(value, "clear") === "function"
    && typeof Reflect.get(value, "cancelQueries") === "function";
}
function providerQueryClient(): QueryClient | null {
  const value: unknown = Reflect.get(globalThis, PROVIDER_QUERY_CLIENT_SLOT);
  return isQueryClient(value) ? value : null;
}

export function clearAllCachedData() {
  const clients = new Set<QueryClient>();
  for (const client of [globalQueryClient, providerQueryClient()]) if (client) clients.add(client);
  for (const client of clients) {
    // Cancel first so a response already in flight for the previous account
    // cannot land in the cache after it has been emptied.
    void client.cancelQueries();
    client.clear();
  }
  // Last: removing the snapshot while the previous account's queries were
  // still in memory let the persister write them back on its next save.
  try { localStorage.removeItem('dvnt-query-cache'); } catch {}
}

// A different account can arrive without a sign-out in between (another tab
// signed in, or a sign-in over a live session). Its first screens must not be
// served the previous account's cache.
//
// `undefined` means the account is not known right now (a sign-in in flight,
// a token refresh, another tab's signal): nothing changes. `null` means the
// server confirmed there is no session: the account this tab cached for has
// signed out somewhere else, and its queries must not stay in memory for the
// persister to write back under the key the next account hydrates from.
let lastSignedInAuthId: string | undefined;
export function observeAccountForCache(authId: string | null | undefined): void {
  if (authId === undefined || authId === "") return;
  const previous = lastSignedInAuthId;
  lastSignedInAuthId = authId ?? undefined;
  if (previous !== undefined && previous !== authId) clearAllCachedData();
}
subscribeSessionLifecycle(() => observeAccountForCache(getSessionLifecycle().authId));

/**
 * Asks the server whose session this tab's cookie is now. Another tab's
 * signal carries no identity, so it cannot say whether that tab signed out,
 * signed in as someone else or only refreshed a token. A failed request
 * proves nothing and leaves the cache alone.
 */
export async function reconcileCacheOwner(): Promise<void> {
  const cachedFor = lastSignedInAuthId;
  if (cachedFor === undefined) return;
  let authId: string | null;
  try {
    const result = await baseAuthClient.getSession();
    if (result.error) return;
    authId = result.data?.user?.id ?? null;
  } catch {
    return;
  }
  // A sign-in in this tab while the request was out already settled the owner.
  if (lastSignedInAuthId !== cachedFor) return;
  observeAccountForCache(authId);
}

export async function handleSignOut(reason: SignOutReason = "USER_REQUESTED") {
  logAuth("AUTH_SIGNOUT_TRIGGERED", { reason });
  // Withdraw while this sign-in's credentials still exist. Never block local
  // sign-out indefinitely when offline; the helper preserves denial intent.
  try {
    const { revokeLocationOnSignOut } = await import("./location/revoke-location-on-signout");
    await revokeLocationOnSignOut();
  } catch { /* Session deletion and stale-point expiry remain server safeguards. */ }

  invalidateTokenCache();
  try { await signOut(); } catch (e) { console.warn("[Auth] Server sign-out failed:", e); }
  clearAllCachedData();
}

// Account-scoped single-flight + expiry cache. Invalidated promises cannot
// return a token, refill the cache, or clear a newer account's in-flight fetch.
export function getAuthToken(): Promise<string | null> {
  return tokenCache.getToken();
}

export function invalidateTokenCache() {
  tokenCache.invalidate();
}

/** Reconcile a completed external sign-in before syncing its app profile. */
export function resumeAuthSession(): Promise<boolean> {
  return tokenCache.resumeSession();
}

export interface AppUser {
  id: string; authId?: string; email: string; username: string; name: string;
  avatar?: string; bio?: string; website?: string; links?: string[]; location?: string;
  hashtags?: string[]; isVerified: boolean; postsCount: number; followersCount: number;
  followingCount: number; gender?: string; pronouns?: string;
  sexuality?: string[]; eventAudience?: string;
}
