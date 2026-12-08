import type { RelayGrant } from "./moq-relay-authorization";

const DVNT_RELAY = "https://relay.dvntapp.live/moq";
const FISHJAM = "https://relay.fishjam.io";

// Never send an authorization grant to a URL supplied by the browser, a query
// parameter, or an arbitrary environment string. The hostname is DVNT-owned.
export function firstJoinRelayGrant(
  grant: RelayGrant | null,
  enabled: boolean,
  browser: { userAgent: string; maxTouchPoints: number; hasWebTransport: boolean },
): RelayGrant | null {
  if (!grant || !enabled) return grant;
  // The pinned MoQ SDK disables QUIC on iOS and WebKit, even if those browsers
  // expose the constructor. Preserve the direct QUIC path on desktop Chromium.
  const appleMobile = /iPhone|iPad|iPod/i.test(browser.userAgent)
    || (/Macintosh/i.test(browser.userAgent) && browser.maxTouchPoints > 1);
  const desktopWebKit = /AppleWebKit/i.test(browser.userAgent)
    && !/Chrome|Chromium|Edg|OPR|Android/i.test(browser.userAgent);
  if (browser.hasWebTransport && !appleMobile && !desktopWebKit) return grant;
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
