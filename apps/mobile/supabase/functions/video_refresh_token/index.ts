/**
 * Edge Function: video_refresh_token
 * Refreshes a Fishjam token for an active room member
 * Only allowed if: membership active, not banned, no kick/ban since last token, token not revoked
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { resolveEventRoomAccess } from "../_shared/event-access.ts";
import { verifySessionDetailed } from "../_shared/verify-session.ts";
import { LYNK_RTC_TRANSPORT } from "../_shared/lynk-rtc-media.ts";
import { resolveVerifiedAdmission, admissionRefusal } from "../_shared/verified-admission.ts";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const RefreshTokenSchema = z.object({
  roomId: z.string().uuid(),
  currentJti: z.string().optional(), // Current token JTI for validation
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
  error?: { code: ErrorCode; message: string; detail?: Record<string, unknown> };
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
  _status?: number,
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
        401,
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const fishjamAppId = Deno.env.get("FISHJAM_APP_ID")!;
    const fishjamApiKey = Deno.env.get("FISHJAM_API_KEY")!;
    const fishjamBaseUrl = `https://fishjam.io/api/v1/connect/${fishjamAppId}`;

    const supabase = createClient(supabaseUrl, supabaseServiceKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${supabaseServiceKey}` } } });

    // Verify Better Auth session via shared helper
    const sessionResult = await verifySessionDetailed(supabase, req);
    if (!sessionResult.ok) {
      if (sessionResult.reason === "expired") {
        return errorResponse("unauthorized", "Session expired");
      }
      return errorResponse("unauthorized", "Invalid or expired session");
    }

    const userId = sessionResult.userId;

    // Verified-only admission, the same gate video_join_room applies at line
    // 141. A client that skips the banner is still refused.
    const admission = await resolveVerifiedAdmission(supabase, userId);
    if (admission.state === "blocked") {
      const refusal = admissionRefusal(admission);
      return errorResponse("forbidden", refusal.message, 403, { reason: refusal.reason });
    }

    // Parse input
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse("validation_error", "Invalid JSON body");
    }

    const parsed = RefreshTokenSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(
        "validation_error",
        parsed.error.errors[0].message,
        400,
      );
    }

    const { roomId, currentJti } = parsed.data;

    // Rate limit check
    const { data: canRefresh } = await supabase.rpc("check_rate_limit", {
      p_user_id: userId,
      p_action: "token_refresh",
      p_room_id: roomId,
      p_max_attempts: 30,
      p_window_seconds: 60,
    });

    if (!canRefresh) {
      return errorResponse(
        "rate_limited",
        "Too many refresh attempts. Try again later.",
        429,
      );
    }

    await supabase.rpc("record_rate_limit", {
      p_user_id: userId,
      p_action: "token_refresh",
      p_room_id: roomId,
    });

    // Check room exists and is open — look up by uuid
    const { data: room, error: roomError } = await supabase
      .from("video_rooms")
      .select("*")
      .eq("uuid", roomId)
      .single();

    if (roomError || !room) {
      return errorResponse("not_found", "Room not found");
    }

    const internalRoomId = room.id;

    if (room.status !== "open") {
      return errorResponse("conflict", "Room is no longer open");
    }

    const eventAccess = await resolveEventRoomAccess(supabase, room, userId);
    if (!eventAccess.ok) return errorResponse(eventAccess.code, eventAccess.message);
    if (eventAccess.endsAt && Date.parse(eventAccess.endsAt) <= Date.now()) {
      return errorResponse("conflict", "This Lynk's session has ended");
    }

    // Check membership is active
    const { data: member } = await supabase
      .from("video_room_members")
      .select("*")
      .eq("room_id", internalRoomId)
      .eq("user_id", userId)
      .single();

    if (!member || member.status !== "active") {
      return errorResponse(
        "forbidden",
        "You are not an active member of this room",
        403,
      );
    }

    // Check if user is banned
    const { data: isBanned } = await supabase.rpc("is_user_banned_from_room", {
      p_user_id: userId,
      p_room_id: internalRoomId,
    });

    if (isBanned) {
      return errorResponse("forbidden", "You are banned from this room");
    }

    // Lynk peers are minted only by video_join_room, after admission and inside
    // the seat lease (provisionLynkRtc); this covers legacy MoQ Lynks that still
    // hold a fishjam_room_id. A reconnect rejoins there.
    if (room.media_transport === LYNK_RTC_TRANSPORT || room.room_kind === "lynk") {
      return errorResponse("conflict", "Rejoin this Lynk to reconnect");
    }

    // If currentJti provided, check it's not revoked
    if (currentJti) {
      const { data: existingToken, error: tokenLookupError } = await supabase
        .from("video_room_tokens")
        .select("*")
        .eq("room_id", internalRoomId)
        .eq("token_jti", currentJti)
        .eq("user_id", userId)
        .single();

      if (tokenLookupError || !existingToken || existingToken.is_revoked === true || existingToken.revoked_at) {
        return errorResponse("forbidden", "Your session has been revoked");
      }
    }

    // Event Lynks deliver moderation by opaque room handle.
    const { data: roomEventHandle } = await supabase.rpc("event_lynk_event_handle", {
      p_room_id: internalRoomId, p_user_id: userId,
    });
    const moderationTargets = typeof roomEventHandle === "string" && roomEventHandle !== userId
      ? [userId, roomEventHandle] : [userId];
    // Check for any kick/ban events since last token
    const { data: recentKickBan } = await supabase
      .from("video_room_events")
      .select("*")
      .eq("room_id", internalRoomId)
      .in("target_id", moderationTargets)
      .in("type", ["member_kicked", "member_banned", "eject"])
      .order("created_at", { ascending: false })
      .limit(1)
      .single();

    if (recentKickBan) {
      // Check if this event is newer than the user's current active token
      const { data: latestToken, error: latestTokenError } = await supabase
        .from("video_room_tokens")
        .select("*")
        .eq("room_id", internalRoomId)
        .eq("user_id", userId)
        .eq("is_revoked", false)
        .order("issued_at", { ascending: false })
        .limit(1)
        .single();

      if (latestTokenError || !latestToken) {
        return errorResponse("forbidden", "Could not verify your current session");
      }

      if (
        latestToken &&
        new Date(recentKickBan.created_at) > new Date(latestToken.issued_at)
      ) {
        return errorResponse(
          "forbidden",
          "Your session has been terminated",
          403,
        );
      }
    }

    // Fail closed if old credentials cannot be revoked in the live schema.
    const { error: revokeError } = await supabase
      .from("video_room_tokens")
      .update({ is_revoked: true, revoked_at: new Date().toISOString() })
      .eq("room_id", internalRoomId)
      .eq("user_id", userId)
      .eq("is_revoked", false);
    if (revokeError) {
      return errorResponse("internal_error", "Could not refresh your session. Please retry.");
    }

    // Create new peer token in Fishjam
    const jti = generateJti();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    const addPeerRes = await fetch(
      `${fishjamBaseUrl}/room/${room.fishjam_room_id}/peer`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fishjamApiKey}`,
          "Content-Type": "application/json",
        },
        // NO `metadata` KEY — Fishjam rejects it now with
        // 400 "Invalid request structure". Same breaking change that broke
        // video_join_room; probed directly against the live API:
        //   {"type":"webrtc"}                  -> 201
        //   {"type":"webrtc","options":{...}}  -> 201
        //   {"type":"webrtc","metadata":{...}} -> 400
        // Peer metadata is set client-side on joinRoom (use-video-call.ts).
        body: JSON.stringify({
          type: "webrtc",
          options: {
            enableSimulcast: true,
          },
        }),
      },
    );

    if (!addPeerRes.ok) {
      const errText = await addPeerRes.text();
      console.error(
        "[video_refresh_token] Fishjam peer creation failed:",
        errText,
      );
      return errorResponse("internal_error", "Failed to refresh token");
    }

    const peerData = await addPeerRes.json();
    const { peer, token: fishjamToken } = peerData.data;

    // Store new token
    await supabase.from("video_room_tokens").insert({
      room_id: internalRoomId,
      user_id: userId,
      token_jti: jti,
      expires_at: expiresAt.toISOString(),
    });

    // Log event
    await supabase.from("video_room_events").insert({
      room_id: internalRoomId,
      type: "token_issued",
      actor_id: userId,
      payload: { jti, peerId: peer.id },
    });

    console.log(
      `[video_refresh_token] Token refreshed for user ${userId} in room ${roomId}`,
    );

    return jsonResponse({
      ok: true,
      data: {
        token: fishjamToken,
        peer: {
          id: peer.id,
          role: member.role,
        },
        expiresAt: expiresAt.toISOString(),
      },
    });
  } catch (err) {
    console.error("[video_refresh_token] Unexpected error:", err);
    return errorResponse("internal_error", "An unexpected error occurred");
  }
});
