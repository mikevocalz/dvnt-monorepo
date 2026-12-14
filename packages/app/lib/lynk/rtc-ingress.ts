/**
 * Where both Sneaky Lynk clients open Fishjam signalling.
 *
 * With EXPO_PUBLIC_LYNK_RTC_ORIGIN set, the web room and the app pass
 * `<origin>/api/v1/connect/<appId>` as the Fishjam id, so the peer socket goes
 * to the DVNT ingress (infra/lynk-rtc-ingress) instead of fishjam.io. Fishjam's
 * ts-client treats an http(s) id as the connect base (`utils/fishjamUrl.js`,
 * `resolveFishjamUrl`). The peer token from video_join_room travels inside the
 * socket, never in the URL.
 */

/**
 * Returns the ingress origin, or undefined when the value is unset or is not a
 * bare https origin. A path, query, fragment or credentials would change the
 * socket URL the ingress accepts, so such a value falls back to the direct
 * Fishjam route instead of producing a socket the ingress refuses.
 */
export function lynkRtcIngressOrigin(raw: string | undefined | null): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:") return undefined;
  if (url.username || url.password || url.search || url.hash) return undefined;
  if (url.pathname !== "/" && url.pathname !== "") return undefined;
  return url.origin;
}

export function lynkConnectBase(appId: string, rawIngress: string | undefined | null): string {
  const origin = lynkRtcIngressOrigin(rawIngress);
  return origin ? `${origin}/api/v1/connect/${appId}` : appId;
}

/**
 * The build's configured ingress. Next (`env` in apps/web/next.config.ts) and
 * Metro replace this exact expression with a string literal, so it must not sit
 * behind a `typeof process` check: in a browser bundle with no `process` global
 * that check stays false and the room would go straight to fishjam.io. When
 * nothing inlined it and `process` is absent, the read throws and the direct
 * route is used.
 */
export function configuredLynkRtcIngress(): string | undefined {
  try {
    return process.env.EXPO_PUBLIC_LYNK_RTC_ORIGIN;
  } catch {
    return undefined;
  }
}
