/**
 * Edge Function: video_join_room
 * Joins a user to a video room and mints a Fishjam token
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { provisionCallMedia } from "../_shared/call-media.ts";
import { resolveEventRoomAccess } from "../_shared/event-access.ts";
import { isEventLynkHost } from "../_shared/event-lynk-host.ts";
import { startEventLynk } from "../_shared/event-lynk-start.ts";
import { verifySessionDetailed } from "../_shared/verify-session.ts";
import { isLynkRtcPublisher, LYNK_RTC_TRANSPORT, provisionLynkRtc } from "../_shared/lynk-rtc-media.ts";
import { resolveVerifiedAdmission, admissionRefusal } from "../_shared/verified-admission.ts";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";
import { CALL_HUMAN_CAPACITY } from "../_shared/call-capacity.ts";
import { admitEventCohostWithSeatRecovery, admitWithSeatRecovery } from "../_shared/lynk-seat-recovery.ts";
import {
  creatorStandingRefusal,
  resolveCreatorStanding,
} from "../_shared/creator-standing.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/**
 * `platform` is the CLIENT-DECLARED runtime (React Native `Platform.OS`). It
 * gates app-only rooms.
 *
 * Acknowledged limit: a modified client can send "ios" from a browser, and
 * there is no server-side way to prove otherwise — a browser presents no
 * attestable device identity, and the Fishjam peer token is minted before any
 * media flows. The gate therefore targets HONEST browsers: it stops the normal
 * web viewer, the shared link, and the casually curious. It is not an
 * anti-tamper control, and nothing in the product may describe it as one.
 *
 * Unknown/absent values are treated as non-web so older clients that predate
 * this field keep joining (they are all native or web builds that will be
 * updated; failing them closed would break existing rooms).
 */
const JoinRoomSchema = z.object({
  roomId: z.string().uuid(),
  anonymous: z.boolean().optional().default(false),
  platform: z.string().max(32).optional(),
  mediaTransportVersion: z.literal(1).optional(),
});

type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "validation_error"
  | "internal_error";

interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: {
    code: ErrorCode;
    message: string;
    /**
     * Structured detail payload — populated for error reasons where
     * the client renders a rich surface (e.g. capacity). Never contains
     * secrets; safe to display directly. Consumers should treat
     * unknown keys as forward-compatible additions.
     */
    detail?: Record<string, unknown>;
  };
}

function jsonResponse<T>(data: ApiResponse<T>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(
  code: ErrorCode,
  message: string,
  detail?: Record<string, unknown>,
): Response {
  return jsonResponse(
    { ok: false, error: { code, message, ...(detail ? { detail } : {}) } },
    200,
  );
}

function generateJti(): string {
  return crypto.randomUUID();
}

function shouldRecreateRoomForPeerFailure(status: number): boolean {
  return status === 401 || status === 404 || status >= 500;
}

function normalizeAnonLabel(label?: string | null): string | null {
  if (!label) return null;
  const match = label.match(/anon(?:\s+lynk)?\s+(\d+)/i);
  if (match) return `Anon ${match[1]}`;
  return label;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return errorResponse("validation_error", "Method not allowed");
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return errorResponse(
        "unauthorized",
        "Missing or invalid Authorization header",
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const fishjamAppId = Deno.env.get("FISHJAM_APP_ID")!;
    const fishjamApiKey = Deno.env.get("FISHJAM_API_KEY")!;
    const fishjamBaseUrl = `https://fishjam.io/api/v1/connect/${fishjamAppId}`;

    const supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${supabaseServiceKey}` } },
    });

    // Verify Better Auth session via shared helper
    const sessionResult = await verifySessionDetailed(supabase, req);
    if (!sessionResult.ok) {
      if (sessionResult.reason === "expired") {
        return errorResponse("unauthorized", "Session expired");
      }
      return errorResponse("unauthorized", "Invalid or expired session");
    }

    const userId = sessionResult.userId;

    // Verified-only admission. A client that skips the banner is still refused.
    const admission = await resolveVerifiedAdmission(supabase, userId);
    if (admission.state === "blocked") {
      const refusal = admissionRefusal(admission);
      return errorResponse("forbidden", refusal.message, { reason: refusal.reason });
    }

    // Parse input
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse("validation_error", "Invalid JSON body");
    }

    const parsed = JoinRoomSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse("validation_error", parsed.error.errors[0].message);
    }

    const { roomId, platform, mediaTransportVersion } = parsed.data;
    let { anonymous } = parsed.data;
    const isWebClient = platform === "web";

    // Rate limit check
    const { data: canJoin } = await supabase.rpc("check_rate_limit", {
      p_user_id: userId,
      p_action: "join",
      p_room_id: roomId,
      p_max_attempts: 10,
      p_window_seconds: 60,
    });

    if (!canJoin) {
      return errorResponse(
        "rate_limited",
        "Too many join attempts. Try again later.",
      );
    }

    await supabase.rpc("record_rate_limit", {
      p_user_id: userId,
      p_action: "join",
      p_room_id: roomId,
    });

    // Check room exists and is open (lookup by uuid)
    const { data: room, error: roomError } = await supabase
      .from("video_rooms")
      .select("*")
      .eq("uuid", roomId)
      .single();

    if (roomError || !room) {
      return errorResponse("not_found", "Room not found");
    }

    if (room.status !== "open") {
      return errorResponse("conflict", "Room is no longer open");
    }

    const isCall = room.room_kind === "call";
    if (isCall) anonymous = false;

    // ── App-only gate ────────────────────────────────────────────────────────
    // The ONLY enforced capture protection. Everything the web room does
    // (blackout, watermark, shortcut blocking) is deterrence; here we simply
    // never mint a token, so there is nothing for a browser to render.
    //
    // Placed before the ban/capacity/membership checks so a rejected web
    // client learns only "this room is app-only" and nothing about the room's
    // roster. `app_only` may be absent on a database that has not run
    // 20260805120000_video_rooms_app_only.sql yet — `=== true` treats that as
    // "not app-only" rather than throwing.
    if (!isCall && room.app_only === true && isWebClient) {
      console.log(
        `[video_join_room] Rejected web join to app-only room ${roomId}`,
      );
      return errorResponse(
        "forbidden",
        "This Lynk is app-only",
        // Typed sub-reason, transported the same way `room_full` is (see
        // classifySneakyLynkError, which prefers detail.reason over message
        // matching). Kept out of the ErrorCode union so existing consumers of
        // that contract are unaffected.
        { reason: "ROOM_APP_ONLY" },
      );
    }

    // Every media transport enforces current admission and schedule before tokens.
    const eventAccess = await resolveEventRoomAccess(supabase, room, userId);
    if (!eventAccess.ok) {
      return errorResponse(eventAccess.code, eventAccess.message, eventAccess.detail);
    }
    // Accepted event admin/editor co-organizers may start this event's Lynk
    // without a pre-existing room role. They must still satisfy current
    // creator standing before receiving a seat or media token.
    const isEventHost = !!eventAccess.event &&
      await isEventLynkHost(supabase, eventAccess.event, userId);
    room.ends_at = eventAccess.endsAt;
    // A server deadline is authoritative for both Lynks and personal/group
    // calls. Calls receive their deadline only after the first invited
    // participant successfully connects, so ringing time never consumes the
    // five-minute session.
    if (room.ends_at && Date.parse(room.ends_at) <= Date.now()) {
      return errorResponse(
        "conflict",
        isCall ? "This call has ended" : "This Lynk's session has ended",
        { reason: "session_expired" },
      );
    }

    const internalRoomId = room.id;
    const useRtc = room.media_transport === LYNK_RTC_TRANSPORT;

    let memberRole = "participant";
    let anonLabel: string | null = null;
    if (isCall) {
      const result = await provisionCallMedia({
        supabaseUrl,
        serviceKey: supabaseServiceKey,
        fishjamBaseUrl,
        fishjamApiKey,
        roomId,
        userId,
      });
      if (!result.ok) {
        const reason = result.reason;
        const code = reason === "not_found"
          ? "not_found"
          : reason === "call_full" || reason === "call_ended" ||
              reason === "call_join_pending"
          ? "conflict"
          : reason === "media_unavailable"
          ? "internal_error"
          : "forbidden";
        const message = reason === "call_full"
          ? "This call is full"
          : reason === "call_ended"
          ? "This call has ended"
          : reason === "call_join_pending"
          ? "A call connection is in progress. Try again."
          : reason === "media_unavailable"
          ? "The call could not connect. Try again."
          : reason === "not_found"
          ? "Call not found"
          : "You cannot join this call";
        return errorResponse(code, message, {
          reason,
          ...(reason === "call_full"
            ? { max: result.max ?? CALL_HUMAN_CAPACITY, current: result.current }
            : {}),
        });
      }
      return jsonResponse({
        ok: true,
        data: {
          room: {
            id: room.uuid,
            internalId: room.id,
            title: room.title,
            appOnly: false,
            endsAt: result.endsAt ?? room.ends_at ?? null,
            // Server clock at response time. Clients derive a clock offset
            // from it so a phone whose clock runs fast does not hang up
            // early against endsAt.
            serverNow: new Date().toISOString(),
            fishjamRoomId: result.fishjamRoomId,
          },
          token: result.token,
          peer: result.peer,
          user: result.user,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        },
      });
    } else {
      // Check if user is banned
      const { data: isBanned } = await supabase.rpc(
        "is_user_banned_from_room",
        {
          p_user_id: userId,
          p_room_id: internalRoomId,
        },
      );

      if (isBanned) {
        return errorResponse("forbidden", "You are banned from this room");
      }

      // Check existing membership before private access and capacity gates.
      // Existing members can rejoin invite-only rooms after disconnects; banned
      // users are still blocked below.
      const { data: existingMember } = await supabase
        .from("video_room_members")
        .select("*")
        .eq("room_id", internalRoomId)
        .eq("user_id", userId)
        .single();

      if (useRtc && existingMember?.status === "kicked") {
        return errorResponse("forbidden", "You were removed from this room");
      }
      if (existingMember?.status === "banned") {
        return errorResponse("forbidden", "You are banned from this room");
      }

      const isHostOrCoHost = userId === room.created_by ||
        existingMember?.role === "host" ||
        existingMember?.role === "co-host" || isEventHost;

      // ── Creator standing ───────────────────────────────────────────────────
      // Refusing room CREATION is not enough on its own: a creator suspended
      // after opening a Lynk would otherwise keep hosting it across every
      // reconnect. The gate closes the host chair, not the door — a suspended
      // creator can still join someone else's Lynk as a participant, and
      // personal calls (handled in the isCall branch above) are untouched.
      if (isHostOrCoHost) {
        const standing = await resolveCreatorStanding(supabase, userId);
        if (standing.state === "refused") {
          const refusal = creatorStandingRefusal(standing);
          return errorResponse("forbidden", refusal.message, {
            reason: refusal.reason,
            code: refusal.code,
          });
        }
      }

      if (!room.is_public && !eventAccess.linked) {
        const hasPriorAccess = !!existingMember &&
          existingMember.status !== "banned" &&
          existingMember.status !== "kicked";

        let hasInvite = false;
        if (!isHostOrCoHost && !hasPriorAccess) {
          const { data: invite } = await supabase
            .from("video_room_invites")
            .select("id")
            .eq("room_id", internalRoomId)
            .eq("user_id", userId)
            .maybeSingle();
          hasInvite = !!invite;
        }

        if (!isHostOrCoHost && !hasPriorAccess && !hasInvite) {
          return errorResponse(
            "forbidden",
            "This private Lynk is invite-only",
            {
              reason: "invite_only",
            },
          );
        }
      }

      // Session expiry — the duration twin of the capacity gate below. `ends_at`
      // is written by video_create_room from the server-resolved plan; NULL means
      // unlimited. Before this existed the free tier's 5 minutes lived only in the
      // client's RoomTimer, so a client that did not run the countdown ran the
      // room forever.
      //
      // Structured like `room_full` so the client can render an upgrade surface
      // rather than a bare error, and reuse the flow it already has.
      if (room.ends_at && new Date(room.ends_at) <= new Date()) {
        return errorResponse("conflict", "This Lynk's session has ended", {
          reason: "session_expired",
          endsAt: room.ends_at,
          isHost: userId === room.created_by,
        });
      }

      if (useRtc && (eventAccess.linked || !isWebClient || mediaTransportVersion !== 1)) {
        return errorResponse("conflict", "Open this Lynk in the latest DVNT web app", { reason: "room_media_upgrade" });
      }

      // Capacity, membership and anonymous identity are ONE database
      // transaction. The old count → insert → recount flow permitted two
      // concurrent joins to claim the last seat and reuse "Anon N".
      // Already-admitted reconnects retain their role and anonymous identity.
      // A full room first gives back seats held by guests who vanished without
      // leaving, then is asked once more.
      // An accepted admin/editor co-organizer of the room's event takes the
      // co-host seat held for them (lynk_admit_event_cohost_atomic). The
      // owner and everyone else use ordinary admission.
      const { data: admittedMember, error: admitError } = isEventHost && userId !== room.created_by
        ? await admitEventCohostWithSeatRecovery(supabase, {
          p_room_id: internalRoomId,
          p_user_id: userId,
        })
        : await admitWithSeatRecovery(
          supabase,
          {
            p_room_id: internalRoomId,
            p_user_id: userId,
            p_anonymous: anonymous,
          },
        );
      if (admitError) {
        console.error("[video_join_room] Atomic admission failed:", admitError.message);
        return errorResponse("internal_error", "Could not join this room. Try again.");
      }
      if (!admittedMember?.ok) {
        switch (admittedMember?.reason) {
          case "room_full":
            return errorResponse("conflict", "Room is full", {
              reason: "room_full",
              current: admittedMember.current,
              max: admittedMember.max,
              isHost: userId === room.created_by,
            });
          case "room_ended":
            return errorResponse("conflict", "This Lynk's session has ended", {
              reason: "session_expired",
              endsAt: room.ends_at,
              isHost: userId === room.created_by,
            });
          case "room_not_found":
            return errorResponse("not_found", "Room not found");
          case "member_banned":
            return errorResponse("forbidden", "You are banned from this room");
          case "cohost_taken":
            return errorResponse("conflict", "The co-host seat is taken. Join with a ticket.", {
              reason: "cohost_taken",
            });
          case "event_seats_sold":
            return errorResponse("conflict", "Every seat for this event is sold or held, so there's no co-host seat.", {
              reason: "event_seats_sold",
            });
          default:
            return errorResponse("internal_error", "Could not join this room. Try again.");
        }
      }

      memberRole = admittedMember.memberRole || "participant";
      anonymous = admittedMember.isAnonymous === true;
      anonLabel = anonymous ? normalizeAnonLabel(admittedMember.anonLabel) : null;
    }

    if (useRtc) {
      if (isCall || !isLynkRtcPublisher(memberRole)) {
        return errorResponse("forbidden", "This room does not grant publishing access");
      }
      const lookup = anonymous ? null : await supabase.from("users")
        .select("username, avatar:avatar_id(url)").eq("auth_id", userId).maybeSingle();
      const profile = lookup?.data;
      const profileAvatar = Array.isArray(profile?.avatar) ? profile.avatar[0] : profile?.avatar;
      const grant = await provisionLynkRtc({
        baseUrl: fishjamBaseUrl,
        apiKey: fishjamApiKey,
        rpc: (name, args) => supabase.rpc(name, args).abortSignal(AbortSignal.timeout(4_000)),
        roomId: roomId,
        userId,
        maxParticipants: room.max_participants,
        stillVerified: async () => {
          const currentSession = await verifySessionDetailed(supabase, req);
          if (!currentSession.ok || currentSession.userId !== userId) return false;
          if ((await resolveVerifiedAdmission(supabase, userId)).state === "blocked") return false;
          return !["host", "co-host"].includes(memberRole) ||
            (await resolveCreatorStanding(supabase, userId)).state !== "refused";
        },
      });
      if (!grant.ok) {
        if (grant.reason === "forbidden") return errorResponse("forbidden", "Room access changed");
        return errorResponse("conflict", "Video is not ready. Try joining again.", {
          reason: grant.reason === "pending" ? "room_media_pending" : "media_unavailable",
        });
      }
      return jsonResponse({
        ok: true,
        data: {
          room: {
            id: room.uuid || room.id,
            internalId: room.id,
            title: room.title,
            sweetSpicyMode: room.sweet_spicy_mode || "sweet",
            appOnly: false,
            endsAt: room.ends_at ?? null,
            fishjamRoomId: grant.roomId,
            fishjamAppId,
            hasVideo: true,
            isPublic: room.is_public === true,
            topic: room.topic || "",
            description: room.description || "",
            mediaTransport: LYNK_RTC_TRANSPORT,
          },
          token: grant.token,
          peer: { id: grant.peerId, role: grant.role },
          user: {
            id: userId,
            username: anonymous ? anonLabel : profile?.username ?? "Guest",
            displayName: anonymous ? anonLabel : profile?.username ?? "Guest",
            avatar: anonymous ? null : profileAvatar?.url ?? null,
            isAnonymous: anonymous,
            anonLabel,
          },
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      });
    }

    // Reuse existing Fishjam room if one exists; only create a new one if needed.
    // CRITICAL: Creating a new room on every join puts each participant in a
    // separate Fishjam room, breaking all calls with peer_join_failed.
    let fishjamRoomId: string | null = room.fishjam_room_id || null;

    async function createFishjamRoom(): Promise<string> {
      const fishjamRoomUrl = `${fishjamBaseUrl}/room`;
      console.log(
        "[video_join_room] Creating Fishjam room at:",
        fishjamRoomUrl,
      );
      const createRoomRes = await fetch(fishjamRoomUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fishjamApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          maxPeers: room.max_participants,
          videoCodec: "h264",
        }),
      });

      if (!createRoomRes.ok) {
        const errText = await createRoomRes.text();
        console.error(
          "[video_join_room] Fishjam room creation failed:",
          createRoomRes.status,
          errText,
        );
        throw new Error(
          `Fishjam room creation failed (${createRoomRes.status}): ${
            errText.slice(0, 200)
          }`,
        );
      }

      const fishjamRoom = await createRoomRes.json();
      const newRoomId = fishjamRoom.data.room.id;
      console.log("[video_join_room] Fishjam room created:", newRoomId);

      // Persist Fishjam room ID so subsequent joiners reuse it
      await supabase
        .from("video_rooms")
        .update({ fishjam_room_id: newRoomId })
        .eq("id", internalRoomId);

      return newRoomId;
    }

    // Create Fishjam room only if one doesn't exist yet
    if (!fishjamRoomId) {
      try {
        fishjamRoomId = await createFishjamRoom();
      } catch (e: any) {
        return errorResponse("internal_error", e.message);
      }
    } else {
      console.log(
        "[video_join_room] Reusing existing Fishjam room:",
        fishjamRoomId,
      );
    }

    // Create peer in Fishjam and get token
    const jti = generateJti();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    // Fetch the joiner's profile BEFORE peer creation so we can pass
    // metadata (username, displayName, avatar, role, userId) to Fishjam.
    // Without this metadata, other peers see empty strings for this
    // joiner's name and fall back to "Guest" — which is what users
    // reported for hosts in particular. Fetched once here, reused at
    // the bottom of the function for the userPayload response.
    let joinerProfile: {
      username?: string | null;
      displayName?: string | null;
      avatar?: string | null;
    } = {};
    if (!(anonymous && anonLabel)) {
      const { data: profile } = await supabase
        .from("users")
        .select("username, avatar:avatar_id(url)")
        .eq("auth_id", userId)
        .single();
      const avatar = Array.isArray(profile?.avatar)
        ? profile.avatar[0]
        : profile?.avatar;
      joinerProfile = {
        username: profile?.username ?? null,
        displayName: profile?.username ?? null,
        avatar: avatar?.url ?? null,
      };
    }

    const peerMetadata = anonymous && anonLabel
      ? {
        userId,
        username: anonLabel,
        displayName: anonLabel,
        avatar: null,
        role: memberRole,
        isAnonymous: true,
        anonLabel,
      }
      : {
        userId,
        username: joinerProfile.username,
        displayName: joinerProfile.displayName,
        avatar: joinerProfile.avatar,
        role: memberRole,
        isAnonymous: false,
        anonLabel: null,
      };

    const createFishjamPeer = (targetRoomId: string) =>
      fetch(`${fishjamBaseUrl}/room/${targetRoomId}/peer`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fishjamApiKey}`,
          "Content-Type": "application/json",
        },
        // NO `metadata` KEY. Fishjam's peer endpoint rejects it outright now:
        //   {"type":"webrtc"}                     -> 201
        //   {"type":"webrtc","options":{...}}     -> 201
        //   {"type":"webrtc","metadata":{...}}    -> 400 "Invalid request structure"
        // (probed directly against the live API, throwaway room, both platforms
        // were failing on this.) It used to be accepted, which is why this line
        // read the way it did — a silent breaking change on their side.
        //
        // Nothing is lost by dropping it: the CLIENT already sends the same
        // fields as peerMetadata on joinRoom (use-video-call.ts — userId,
        // username, avatar), which is where Fishjam wants peer metadata set.
        // This body was redundant even before it became fatal.
        body: JSON.stringify({ type: "webrtc" }),
      });

    let addPeerRes = await createFishjamPeer(fishjamRoomId);

    // 401/404 means the persisted Fishjam room is stale. 5xx is treated the
    // same way because we've seen peer creation fail against a corrupt room
    // while room creation still succeeds; recreating the room lets new joins recover.
    if (shouldRecreateRoomForPeerFailure(addPeerRes.status)) {
      console.warn(
        `[video_join_room] Fishjam peer returned ${addPeerRes.status} — recreating room and retrying`,
      );
      if (fishjamRoomId) {
        try {
          await fetch(`${fishjamBaseUrl}/room/${fishjamRoomId}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${fishjamApiKey}` },
          });
        } catch (deleteErr) {
          console.warn(
            "[video_join_room] Failed to delete stale Fishjam room before recreate:",
            deleteErr,
          );
        }
      }
      try {
        fishjamRoomId = await createFishjamRoom();
      } catch (e: any) {
        return errorResponse("internal_error", e.message);
      }

      addPeerRes = await createFishjamPeer(fishjamRoomId);
    }

    if (!addPeerRes.ok) {
      const errText = await addPeerRes.text();
      console.error(
        "[video_join_room] Fishjam peer creation failed:",
        addPeerRes.status,
        errText,
      );
      return errorResponse(
        "internal_error",
        `Fishjam peer failed (${addPeerRes.status}): ${errText.slice(0, 200)}`,
      );
    }

    const peerData = await addPeerRes.json();
    const { peer, token: fishjamToken } = peerData.data;

    // Store token for revocation tracking
    const { error: tokenError } = await supabase
      .from("video_room_tokens")
      .insert({
        room_id: internalRoomId,
        user_id: userId,
        token_jti: jti,
        expires_at: expiresAt.toISOString(),
      });

    if (tokenError) {
      console.error(
        "[video_join_room] Token storage error:",
        tokenError.message,
      );
    }

    // Log event
    await supabase.from("video_room_events").insert({
      room_id: internalRoomId,
      type: "member_joined",
      actor_id: userId,
      payload: { role: memberRole, peerId: peer.id },
    });

    // A host joining their own event room starts it, the way a Zoom meeting
    // starts when the host joins. Same host rule and same lifecycle change as
    // event-lynk-room "start", idempotent. It runs after the join has
    // succeeded, so a failure here is logged and never costs the host a seat.
    if (!isCall && eventAccess.event) {
      try {
        if (isEventHost) {
          const started = await startEventLynk(supabase, eventAccess.event, userId);
          if (!started.ok) {
            console.warn(`[video_join_room] host join did not start event ${eventAccess.event.id}: ${started.reason}`);
          }
        }
      } catch (startErr) {
        console.error("[video_join_room] host join start failed:", (startErr as Error).message);
      }
    }

    // Build user payload for the response. For the anon case we use the
    // anon label; otherwise reuse the profile we already fetched before
    // peer creation (we pass it as Fishjam metadata so remote peers
    // resolve a real username instead of falling back to "Guest").
    let userPayload: Record<string, any>;
    if (anonymous && anonLabel) {
      userPayload = {
        id: userId,
        username: anonLabel,
        displayName: anonLabel,
        avatar: null,
        isAnonymous: true,
        anonLabel,
      };
    } else {
      userPayload = {
        id: userId,
        username: joinerProfile.username,
        displayName: joinerProfile.displayName,
        avatar: joinerProfile.avatar,
        isAnonymous: false,
        anonLabel: null,
      };
    }

    console.log(
      `[video_join_room] User ${userId} joined room ${roomId} (anon=${anonymous})`,
    );

    return jsonResponse({
      ok: true,
      data: {
        room: {
          id: room.uuid || room.id,
          internalId: room.id,
          title: room.title,
          ...(isCall
            ? {}
            : { sweetSpicyMode: room.sweet_spicy_mode || "sweet" }),
          // Exposed so a joined client can reflect the setting (e.g. a host
          // badge). The disclosure chip does NOT read it — that is driven by
          // live presence, and an app-only room simply never has a web peer.
          appOnly: room.app_only === true,
          // The server's session deadline. NULL = unlimited. The client's
          // RoomTimer counts down to THIS rather than deriving a limit from
          // created_at plus a constant it holds itself — same fact, one owner.
          // Distinct from `expiresAt` below, which is the Fishjam token's life.
          endsAt: isCall ? null : room.ends_at ?? null,
          fishjamRoomId,
        },
        token: fishjamToken,
        peer: {
          id: peer.id,
          role: memberRole,
        },
        user: userPayload,
        expiresAt: expiresAt.toISOString(),
      },
    });
  } catch (err) {
    console.error("[video_join_room] Unexpected error:", err);
    return errorResponse("internal_error", "An unexpected error occurred");
  }
});
