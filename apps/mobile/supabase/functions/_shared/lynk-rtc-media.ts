/** Server-owned conference media. No client metadata is trusted for identity. */
export const LYNK_RTC_TRANSPORT = "fishjam-webrtc";

const publisherRoles = new Set(["host", "co-host", "speaker", "participant"]);
export const isLynkRtcPublisher = (role: unknown): role is string =>
  typeof role === "string" && publisherRoles.has(role);
/** Every Sneaky Lynk runs on the conference; calls keep their own media path. */
export const canCreateLynkRtc = (room: { roomKind: string }) => room.roomKind === "lynk";

type RpcResponse = { data: unknown; error: unknown };
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<RpcResponse>;
type ProviderOptions = { baseUrl: string; apiKey: string; request?: typeof fetch };
type Claim = { ok: boolean; reason?: string; role?: string; roomId?: string; previousPeerId?: string };
// Fishjam emits opaque identifiers longer than a UUID (observed 143–147 chars).
// Keep them safe as a single URL path segment: no separators, whitespace or escapes.
const providerId = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 1 && value.length <= 512 && !/[^A-Za-z0-9_-]/.test(value);

function provider(options: ProviderOptions, path: string, method: string, body?: Record<string, unknown>) {
  return (options.request ?? fetch)(options.baseUrl + path, {
    method,
    redirect: "error",
    headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(4_000),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

export async function revokeLynkRtcPeer(options: ProviderOptions, roomId: unknown, peerId: unknown) {
  if (peerId == null) return true; // no issued grant
  if (!providerId(roomId) || !providerId(peerId)) return false;
  try {
    const response = await provider(options, `/room/${roomId}/peer/${peerId}`, "DELETE");
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}

export async function closeLynkRtcRoom(options: ProviderOptions, roomId: unknown) {
  if (roomId == null) return true;
  if (!providerId(roomId)) return false;
  try {
    const response = await provider(options, `/room/${roomId}`, "DELETE");
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}

export async function provisionLynkRtc(params: ProviderOptions & {
  rpc: Rpc; roomId: string; userId: string; maxParticipants: number;
  stillVerified: () => Promise<boolean>;
  /** Test seam: production bounds a burst of simultaneous joins. */
  wait?: () => Promise<void>;
}) {
  const fail = (reason: string) => ({ ok: false as const, reason });
  const leaseId = crypto.randomUUID();
  const ownership = { p_room_uuid: params.roomId, p_user_id: params.userId, p_lease_id: leaseId };
  let held = false;
  let committed = false;
  let peerId: string | undefined;
  let roomId: string | undefined;
  try {
    const deadline = Date.now() + 10_000;
    let claim: Claim;
    do {
      const res = await params.rpc("claim_lynk_rtc_media", ownership);
      if (res.error || !res.data) return fail("media_unavailable");
      claim = res.data as Claim;
      if (claim.reason !== "pending") break;
      if (Date.now() >= deadline) return fail("pending");
      await (params.wait ?? (() => new Promise<void>(resolve => setTimeout(resolve, 125 + Math.random() * 175))))();
    } while (true);
    if (!claim.ok) return fail(claim.reason ?? "forbidden");
    held = true;
    if (!isLynkRtcPublisher(claim.role)) return fail("forbidden");
    if (claim.roomId != null && !providerId(claim.roomId)) return fail("media_unavailable");
    roomId = claim.roomId;
    if (!roomId) {
      // The room row is already held to the room seat cap by the
      // clamp_lynk_room_seats trigger, so maxPeers never exceeds it.
      if (!Number.isInteger(params.maxParticipants) || params.maxParticipants < 2) {
        return fail("media_unavailable");
      }
      const created = await provider(params, "/room", "POST", {
        roomType: "conference", maxPeers: params.maxParticipants, videoCodec: "h264",
      });
      if (!created.ok) {
        console.warn("[lynk-rtc] Conference creation refused", created.status);
        return fail("media_unavailable");
      }
      const body = await created.json();
      if (!providerId(body.data?.room?.id)) {
        console.warn("[lynk-rtc] Conference response contained no usable room identifier");
        return fail("media_unavailable");
      }
      roomId = body.data.room.id as string;
      const bound = await params.rpc("bind_lynk_rtc_room", { ...ownership, p_fishjam_room_id: roomId });
      // Never delete on an ambiguous timeout: another admitted participant may
      // already own that room. Definite refusal can only delete our new room.
      if (bound.error) return fail("media_unavailable");
      if (bound.data !== true) {
        await closeLynkRtcRoom(params, roomId);
        return fail("media_unavailable");
      }
    }
    if (!await revokeLynkRtcPeer(params, roomId, claim.previousPeerId)) return fail("media_unavailable");
    const peer = await provider(params, `/room/${roomId}/peer`, "POST", { type: "webrtc", options: {} });
    // 401, 404 and 5xx all fail this join only. Never destroy the shared room.
    if (!peer.ok) {
      console.warn("[lynk-rtc] Peer creation refused", peer.status);
      return fail("media_unavailable");
    }
    const body = await peer.json();
    if (!providerId(body.data?.peer?.id)) return fail("media_unavailable");
    peerId = body.data.peer.id;
    const token = body.data?.token;
    if (typeof token !== "string" || token.length === 0) return fail("media_unavailable");
    if (!await params.stillVerified()) return fail("forbidden");
    const stored = await params.rpc("commit_lynk_rtc_peer", {
      ...ownership, p_fishjam_room_id: roomId, p_peer_id: peerId,
    });
    if (stored.error || !isLynkRtcPublisher(stored.data)) return fail("forbidden");
    committed = true;
    return { ok: true as const, roomId, peerId, token, role: stored.data };
  } catch {
    return fail("media_unavailable");
  } finally {
    if (!committed && peerId && roomId && !await revokeLynkRtcPeer(params, roomId, peerId)) {
      console.error("[lynk-rtc] Unissued peer cleanup failed");
    }
    if (held) {
      try {
        await params.rpc("release_lynk_rtc_media", ownership);
      } catch {
        console.error("[lynk-rtc] Lease release failed; lease will expire");
      }
    }
  }
}
