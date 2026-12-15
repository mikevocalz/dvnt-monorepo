/**
 * Edge Function: video_leave_room
 * Marks a user as "left" in a video room, decrements participant_count,
 * and auto-ends the room if no active participants remain.
 *
 * In a Lynk room, only a leave that changed a membership row does any of
 * that. A repeat leave, or a leave from someone who was not active, returns
 * before touching counts, events, tokens or the room's open/ended state.
 */

import { closeLynkRtcRoom, LYNK_RTC_TRANSPORT, revokeLynkRtcPeer } from "../_shared/lynk-rtc-media.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { verifySessionDetailed } from "../_shared/verify-session.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const LeaveRoomSchema = z.object({
  roomId: z.string().uuid(),
});

type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation_error"
  | "rate_limited"
  | "internal_error";

interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: ErrorCode; message: string };
}

function jsonResponse<T>(data: ApiResponse<T>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(code: ErrorCode, message: string): Response {
  return jsonResponse({ ok: false, error: { code, message } }, 200);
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

    // Parse input
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse("validation_error", "Invalid JSON body");
    }

    const parsed = LeaveRoomSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(
        "validation_error",
        parsed.error.errors[0].message,
      );
    }

    const { roomId } = parsed.data;

    // Look up room by uuid
    const { data: room, error: roomError } = await supabase
      .from("video_rooms")
      .select("*")
      .eq("uuid", roomId)
      .single();

    if (roomError || !room) {
      return errorResponse("not_found", "Room not found");
    }

    // Personal calls share this function and keep their earlier behaviour;
    // the seat model (docs/adr/006-lynk-seat-model.md) covers Lynk rooms.
    const isCall = room.room_kind === "call";

    // Leaving is one call per session. A client retrying on a timer hits the
    // in-memory limit, the same helper lynk-room-comment uses.
    if (!isCall) {
      const rl = checkRateLimit(`${userId}:${roomId}`, "video_leave_room", {
        maxRequests: 10,
        windowMs: 60_000,
      });
      if (!rl.allowed) {
        return errorResponse("rate_limited", "Too many leave requests. Try again shortly.");
      }
    }

    if (room.status === "ended") {
      // Room already ended — nothing to do
      return jsonResponse({ ok: true, data: { left: true, roomEnded: true } });
    }

    const internalRoomId = room.id;

    // Mark this user's membership as "left"
    const rtc = room.media_transport === LYNK_RTC_TRANSPORT;
    const leave = supabase
      .from("video_room_members")
      .update({
        status: "left",
        left_at: new Date().toISOString(),
        hand_raised: false,
      })
      .eq("room_id", internalRoomId)
      .eq("user_id", userId)
      .eq("status", "active");

    const { data: left, error: leaveError } = await leave
      .select("id, rtc_peer_id")
      .maybeSingle();
    if (leaveError) {
      console.error(
        "[video_leave_room] Member update error:",
        leaveError.message,
      );
    }
    if (leaveError && !isCall) {
      return errorResponse("internal_error", "Could not leave the room. Try again.");
    }
    const provider = {
      baseUrl: `https://fishjam.io/api/v1/connect/${Deno.env.get("FISHJAM_APP_ID")}`,
      apiKey: Deno.env.get("FISHJAM_API_KEY") ?? "",
    };
    // Revoke the caller's media peer and record it, so a retry can tell a
    // revoked peer from one whose revoke failed.
    const revokePeer = async (memberId: number, peerId: string): Promise<boolean> => {
      const mediaRoom = await supabase.from("video_rooms").select("fishjam_room_id")
        .eq("id", internalRoomId).maybeSingle();
      if (mediaRoom.error || !await revokeLynkRtcPeer(
        provider, mediaRoom.data?.fishjam_room_id, peerId,
      )) return false;
      const { error: ackError } = await supabase.from("video_room_members")
        .update({ rtc_revoked_at: new Date().toISOString() })
        .eq("id", memberId).eq("rtc_peer_id", peerId);
      return !ackError;
    };

    if (!left && !isCall) {
      // No active membership changed, so nobody left: no recount, no event,
      // no token revocation and no auto-end. The one thing a retry still does
      // is finish a media revoke that failed on the first leave.
      if (rtc) {
        const { data: prior, error: priorError } = await supabase
          .from("video_room_members")
          .select("id, status, rtc_peer_id, rtc_revoked_at")
          .eq("room_id", internalRoomId)
          .eq("user_id", userId)
          .maybeSingle();
        if (priorError) {
          return errorResponse("internal_error", "Video disconnect could not be confirmed");
        }
        if (prior?.status === "left" && prior.rtc_peer_id && !prior.rtc_revoked_at &&
            !await revokePeer(prior.id, prior.rtc_peer_id)) {
          return errorResponse("internal_error", "Video disconnect could not be confirmed");
        }
      }
      return jsonResponse({
        ok: true,
        data: {
          left: false,
          roomEnded: false,
          remainingParticipants: room.participant_count ?? 0,
        },
      });
    }
    let rtcRevocationFailed = false;
    if (rtc && left?.rtc_peer_id) {
      rtcRevocationFailed = !await revokePeer(left.id, left.rtc_peer_id);
    }
    // Recompute participant_count from actual active members
    const { data: activeCount } = await supabase.rpc(
      "count_active_participants",
      { p_room_id: internalRoomId },
    );

    const newCount = activeCount ?? 0;

    const { count: activeHostCount, error: activeHostCountError } =
      await supabase
        .from("video_room_members")
        .select("id", { count: "exact", head: true })
        .eq("room_id", internalRoomId)
        .eq("status", "active")
        .in("role", ["host", "co-host"]);

    if (activeHostCountError) {
      console.error(
        "[video_leave_room] Active host count error:",
        activeHostCountError.message,
      );
    }

    // Update participant_count
    await supabase
      .from("video_rooms")
      .update({ participant_count: newCount })
      .eq("id", internalRoomId);

    // Insert member_left event
    await supabase.from("video_room_events").insert({
      room_id: internalRoomId,
      type: "member_left",
      actor_id: userId,
      payload: { remainingParticipants: newCount },
    });

    // Revoke this user's active tokens
    await supabase
      .from("video_room_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("room_id", internalRoomId)
      .eq("user_id", userId)
      .is("revoked_at", null);

    // Auto-end the room if no active participants remain
    let roomEnded = false;
    let endReason =
      newCount === 0
        ? "all_participants_left"
        : !activeHostCountError && (activeHostCount ?? 0) === 0
          ? "no_active_host"
          : null;
    // A Sneaky Lynk event room is never auto-ended before its scheduled end:
    // the host can restart it in the same room, ticket holders keep their
    // seats, and the lifecycle sweep ends it on schedule (or refunds a short
    // session). An unreadable answer keeps the room open; the sweep is the
    // backstop.
    if (endReason && !isCall) {
      const { data: heldOpen, error: heldError } = await supabase.rpc(
        "lynk_event_room_held_open",
        { p_room_id: internalRoomId },
      );
      if (heldError || heldOpen === true) {
        if (heldError) console.error("[video_leave_room] Event schedule check failed:", heldError.message);
        endReason = null;
      }
    }

    if (endReason) {
      const end = supabase
        .from("video_rooms")
        .update({
          status: "ended",
          ended_at: new Date().toISOString(),
          participant_count: 0,
        })
        .eq("id", internalRoomId)
        .eq("status", "open"); // CAS guard

      // Only the call whose update moved the room from open to ended reports
      // the end and writes room_ended; a concurrent leave sees no row.
      const { data: ended, error: endError } = await end
        .select("id, fishjam_room_id")
        .maybeSingle();
      if (!endError && ended) {
        roomEnded = true;
        if (rtc) rtcRevocationFailed = !await closeLynkRtcRoom(provider, ended?.fishjam_room_id);

        // Insert room_ended event
        await supabase.from("video_room_events").insert({
          room_id: internalRoomId,
          type: "room_ended",
          actor_id: userId,
          payload: { reason: endReason },
        });

        console.log(
          `[video_leave_room] Room ${roomId} auto-ended (${endReason})`,
        );
      }
    }

    console.log(
      `[video_leave_room] User ${userId} left room ${roomId} (remaining: ${newCount})`,
    );

    if (rtc && (leaveError || rtcRevocationFailed)) {
      return errorResponse("internal_error", "Video disconnect could not be confirmed");
    }
    return jsonResponse({
      ok: true,
      data: { left: true, roomEnded, remainingParticipants: newCount },
    });
  } catch (err) {
    console.error("[video_leave_room] Unexpected error:", err);
    return errorResponse("internal_error", "An unexpected error occurred");
  }
});
