/**
 * Transparent, project-scoped MoQ WebSocket ingress. Fishjam remains the
 * authorization and media endpoint. Do not log URLs or terminate frames here.
 */
const PROVIDER = "https://relay.fishjam.io";
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const PROTOCOLS = /^[a-zA-Z0-9._-]+(?:\s*,\s*[a-zA-Z0-9._-]+)*$/;
const error = (status) => new Response(null, {
  status, headers: { "cache-control": "no-store" },
});

export async function forwardRelay(request, env, upstream = fetch) {
  const providerProject = env.FISHJAM_PROJECT_ID;
  if (!providerProject || !PROJECT_ID.test(providerProject)) return error(503);
  const origin = request.headers.get("Origin");
  const allowed = new Set((env.ALLOWED_ORIGINS ?? "").split(",").map((value) => value.trim()));
  if (!origin || !allowed.has(origin)) return error(403);
  if (request.method !== "GET") return error(405);
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return error(426);
  const url = new URL(request.url);
  if (url.pathname !== "/moq") return error(404);
  const [credential, extra] = url.searchParams.entries();
  if (!credential || extra || credential[0] !== "jwt" ||
    credential[1].length > 4096 || !JWT.test(credential[1])) return error(400);
  const offers = request.headers.get("Sec-WebSocket-Protocol");
  if (!offers || offers.length > 2048 || !PROTOCOLS.test(offers) ||
    !offers.split(",").some((offer) => /^qmux-(?:01|00)(?:\.|$)/.test(offer.trim()))) {
    return error(400);
  }
  const target = new URL("/" + providerProject, PROVIDER);
  target.searchParams.set("jwt", credential[1]);
  let response;
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 4500);
  try {
    response = await upstream(target, {
      redirect: "manual",
      headers: { Upgrade: "websocket", Origin: origin, "Sec-WebSocket-Protocol": offers },
      signal: controller.signal,
    });
  } catch {
    return error(502);
  } finally {
    clearTimeout(deadline);
  }
  // Return the native WebSocket response intact: this preserves the
  // negotiated protocol and passes frames without reading them in JS.
  if (response.status === 101 && response.webSocket) return response;
  if (response.status === 401 || response.status === 403) return error(response.status);
  return error(502);
}

export default { fetch: (request, env) => forwardRelay(request, env) };
