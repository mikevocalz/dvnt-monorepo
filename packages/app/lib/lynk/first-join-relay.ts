import type { RelayGrant } from "./moq-relay-authorization";

const DVNT_RELAY = "https://relay.dvntapp.live/moq";
const FISHJAM = "https://relay.fishjam.io";

type BrowserHints = { userAgent: string; maxTouchPoints: number; hasWebTransport: boolean };
type Snapshot<T> = { peek(): T; subscribe(onChange: () => void): () => void };

// Never send an authorization grant to a URL supplied by the browser, a query
// parameter, or an arbitrary environment string. The hostname is DVNT-owned.
export function firstJoinRelayGrant(
  grant: RelayGrant | null,
  enabled: boolean,
  browser: BrowserHints,
  directUnavailable = false,
): RelayGrant | null {
  if (!grant || !enabled) return grant;
  // The pinned MoQ SDK disables QUIC on iOS and WebKit, even if those browsers
  // expose the constructor. Preserve the direct QUIC path on desktop Chromium.
  const appleMobile = /iPhone|iPad|iPod/i.test(browser.userAgent)
    || (/Macintosh/i.test(browser.userAgent) && browser.maxTouchPoints > 1);
  const desktopWebKit = /AppleWebKit/i.test(browser.userAgent)
    && !/Chrome|Chromium|Edg|OPR|Android/i.test(browser.userAgent);
  if (!directUnavailable && browser.hasWebTransport && !appleMobile && !desktopWebKit) return grant;
  let direct: URL;
  try { direct = new URL(grant.relayUrl); } catch { return grant; }
  if (direct.origin !== FISHJAM || direct.username || direct.password || direct.hash ||
    !grant.fishjamId || direct.pathname !== "/" + grant.fishjamId) return grant;
  const [jwt, extra] = direct.searchParams.entries();
  if (!jwt || extra || jwt[0] !== "jwt" || jwt[1].length > 4096 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jwt[1])) return grant;
  const alternate = new URL(DVNT_RELAY);
  alternate.searchParams.set("jwt", jwt[1]);
  return { ...grant, relayUrl: alternate.href };
}

/** Scope a route decision to one admitted browser peer. A healthy direct
 * connection never gets a second dial. If the direct path makes no progress,
 * the same signed grant goes to the fixed first-party ingress once. A terminal
 * SDK rejection, expired grant or scope change cannot authorize a failover. */
export function createFirstJoinRelayRouting(options: {
  enabled: boolean;
  browser: BrowserHints;
  status: Snapshot<string>;
  terminalError: Snapshot<unknown>;
  authorize(grant: RelayGrant | null, scope: string): void;
  now?: () => number;
  schedule?: (run: () => void, afterMs: number) => () => void;
  directGraceMs?: number;
}) {
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? ((run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  });
  const graceMs = options.directGraceMs ?? 2500;
  let active = true;
  let grant: RelayGrant | null = null;
  let owner = "";
  let identity = "";
  let alt = false;
  let generation = 0;
  let cancelProbe: (() => void) | undefined;

  const cancel = () => { generation++; cancelProbe?.(); cancelProbe = undefined; };
  const canSwitch = () => active && grant !== null && !alt &&
    Date.parse(grant.expiresAt) > now() && !options.terminalError.peek() &&
    options.status.peek() !== "connected" &&
    firstJoinRelayGrant(grant, options.enabled, options.browser, true) !== grant;
  const observe = () => {
    if (!canSwitch()) { cancel(); return; }
    if (cancelProbe) return;
    const scheduledGeneration = ++generation;
    cancelProbe = schedule(() => {
      if (scheduledGeneration !== generation) return;
      cancelProbe = undefined;
      if (!canSwitch()) return;
      alt = true;
      options.authorize(firstJoinRelayGrant(grant, options.enabled, options.browser, true), owner);
    }, graceMs);
  };
  const stopStatus = options.status.subscribe(observe);
  const stopError = options.terminalError.subscribe(observe);
  return {
    authorize(next: RelayGrant | null, scope: string) {
      if (!active) return;
      const nextIdentity = next ? JSON.stringify([scope, next.fishjamId, next.intent, next.namespace, next.path, next.peerId, next.role]) : "";
      if (nextIdentity !== identity) { cancel(); alt = false; }
      grant = next;
      owner = scope;
      identity = nextIdentity;
      const selected = firstJoinRelayGrant(next, options.enabled, options.browser, alt);
      alt = selected !== next;
      options.authorize(selected, scope);
      observe();
    },
    close() {
      active = false;
      cancel();
      stopStatus();
      stopError();
      grant = null;
    },
  };
}
