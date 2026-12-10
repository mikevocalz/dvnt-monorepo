/**
 * DVNT-owned ingress for Fishjam WebRTC signaling (Sneaky Lynk rooms, web and app).
 *
 * Some ISP DNS filters (seen on Optimum, Dec 2026) answer `fishjam.io` with a
 * block proxy, so the browser's peer socket closes with 1006 and the room has
 * no video. The browser connects here instead; this forwards the WebSocket to
 * Fishjam untouched. The peer token travels inside the socket, so nothing
 * secret is in the URL, and nothing is logged.
 */
const PROVIDER = "https://fishjam.io";
const PATH = /^\/api\/v1\/connect\/([a-zA-Z0-9_-]{1,128})\/socket\/peer\/websocket$/;
const error = (status) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function forwardSignaling(request, env, upstream = fetch) {
  const origin = request.headers.get("Origin");
  const url = new URL(request.url);
  const allowed = new Set((env.ALLOWED_ORIGINS ?? "").split(",").map((value) => value.trim()).filter(Boolean));
  // The app's WebSocket (React Native: OkHttp on Android, SocketRocket on iOS)
  // sends this host's own origin when none is set. This host serves no pages,
  // so no third-party site can run a browser script from that origin.
  allowed.add(url.origin);
  if (!origin || !allowed.has(origin)) return error(403);
  if (request.method !== "GET") return error(405);
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return error(426);
  const match = PATH.exec(url.pathname);
  // Only DVNT's own Fishjam app; this is not an open relay.
  if (!match || match[1] !== env.FISHJAM_APP_ID || url.search) return error(404);
  const headers = { Upgrade: "websocket", Origin: origin };
  const offers = request.headers.get("Sec-WebSocket-Protocol");
  if (offers) headers["Sec-WebSocket-Protocol"] = offers;
  try {
    const response = await upstream(new URL(url.pathname, PROVIDER), { headers, redirect: "manual" });
    // Hand back the native socket so frames pass through without JS copying.
    if (response.status === 101 && response.webSocket) return response;
    return error(response.status === 401 || response.status === 403 ? response.status : 502);
  } catch {
    return error(502);
  }
}

export default { fetch: (request, env) => forwardSignaling(request, env) };
