import { createHash, timingSafeEqual } from "node:crypto";
import { testSeats, type TestAdmission, type TestSeat } from "./contract.ts";

const inviteFormat = /^[A-Za-z0-9_-]{43}$/; // 32 bytes from a CSPRNG, base64url.
const maxWindow = 30 * 60_000;
const identifier = /^[A-Za-z0-9_-]{1,128}$/;
type Env = Record<string, string | undefined>;
type SeatConfig = {
  seat: TestSeat;
  peerId: string;
  inviteDigest: string;
  peerToken: string;
};
interface TestConfig {
  fishjamId: string;
  origin: string;
  expiresAt: number;
  seats: SeatConfig[];
}

export function privateGroupConfig(env: Env, now = Date.now()): TestConfig | null {
  // Even setting the test variable on a production deployment cannot enable it.
  const preview = env.VERCEL_ENV === "preview";
  const local = !env.VERCEL_ENV && env.NODE_ENV === "development";
  if ((!preview && !local) || !env.DVNT_PRIVATE_LYNK_GROUP_TEST) return null;
  try {
    const c = JSON.parse(env.DVNT_PRIVATE_LYNK_GROUP_TEST);
    if (typeof c !== "object" || c === null || typeof c.fishjamId !== "string" || !identifier.test(c.fishjamId) ||
        !Number.isSafeInteger(c.expiresAt) || c.expiresAt <= now || c.expiresAt > now + maxWindow ||
        !Array.isArray(c.seats) || c.seats.length !== 3) return null;
    const configuredOrigin = preview && env.VERCEL_URL ? "https://" + env.VERCEL_URL : c.origin;
    if (typeof configuredOrigin !== "string" || (preview && !env.VERCEL_URL)) return null;
    const origin = new URL(configuredOrigin);
    if (origin.origin !== configuredOrigin || (preview && (origin.protocol !== "https:" || origin.host !== env.VERCEL_URL)) ||
        (local && (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) ||
          !["http:", "https:"].includes(origin.protocol)))) return null;
    const seenSeats = new Set<TestSeat>();
    const seenIds = new Set<string>(), seenTokens = new Set<string>(), seenDigests = new Set<string>();
    for (const entry of c.seats) {
      if (!entry || !testSeats.includes(entry.seat) || seenSeats.has(entry.seat) ||
          typeof entry.peerId !== "string" || !identifier.test(entry.peerId) || seenIds.has(entry.peerId) ||
          typeof entry.peerToken !== "string" || !/^[A-Za-z0-9_.~+\/=-]{16,4096}$/.test(entry.peerToken) || seenTokens.has(entry.peerToken) ||
          typeof entry.inviteDigest !== "string" || !/^[a-f0-9]{64}$/.test(entry.inviteDigest) || seenDigests.has(entry.inviteDigest)) return null;
      seenSeats.add(entry.seat);
      seenIds.add(entry.peerId);
      seenTokens.add(entry.peerToken);
      seenDigests.add(entry.inviteDigest);
    }
    return { fishjamId: c.fishjamId, origin: origin.origin, expiresAt: c.expiresAt, seats: c.seats };
  } catch {
    return null;
  }
}

export function redeemPrivateSeat(config: TestConfig, code: unknown): TestAdmission | null {
  if (typeof code !== "string" || !inviteFormat.test(code)) return null;
  const digest = createHash("sha256").update(code).digest();
  // Check all three digests; never return another participant's token or code.
  let match: SeatConfig | undefined;
  for (const seat of config.seats) {
    if (timingSafeEqual(digest, Buffer.from(seat.inviteDigest, "hex"))) match = seat;
  }
  return match ? {
    fishjamId: config.fishjamId,
    expiresAt: config.expiresAt,
    peerToken: match.peerToken,
    seat: match.seat,
    peers: config.seats.map(({ seat, peerId }) => ({ seat, peerId })),
  } : null;
}

const replyHeaders = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow" };

export async function admitPrivateGroup(
  request: Request, env: Env, now = Date.now(),
): Promise<Response> {
  const fail = () => Response.json({ error: "Test invite unavailable" }, { status: 404, headers: replyHeaders });
  const config = privateGroupConfig(env, now);
  if (!config || request.method !== "POST" || request.headers.get("origin") !== config.origin ||
      new URL(request.url).origin !== config.origin || request.headers.get("content-type") !== "application/json" ||
      request.headers.get("sec-fetch-site") === "cross-site" || !request.body) return fail();
  const reader = request.body.getReader();
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  try {
    let bytes = 0;
    let body = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 256) { await reader.cancel(); return fail(); }
      body += utf8.decode(value, { stream: true });
    }
    const parsed = JSON.parse(body + utf8.decode());
    if (!parsed || Object.keys(parsed).length !== 1) return fail();
    const admission = redeemPrivateSeat(config, parsed.code);
    return admission ? Response.json(admission, { headers: replyHeaders }) : fail();
  } catch {
    return fail();
  }
}
