/**
 * Edge Function: video_ban_user
 * Bans a user from a video room (persistent removal)
 * Revokes tokens, updates membership, and broadcasts eject event
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifySessionDetailed } from "../_shared/verify-session.ts";
import { LYNK_RTC_TRANSPORT, revokeLynkRtcPeer } from "../_shared/lynk-rtc-media.ts";
import { resolveRoomMemberTarget } from "../_shared/room-member-handle.ts";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BanUserSchema = z.object({
  roomId: z.string().uuid(),
  targetUserId: z.string().min(1),
  reason: z.string().max(500).optional(),
  durationMinutes: z.number().int().min(1).max(525600).optional(), // Max 1 year, null = permanent
});

type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation_error"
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

    const actorId = sessionResult.userId;

    // Parse input
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse("validation_error", "Invalid JSON body");
    }

    const parsed = BanUserSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(
        "validation_error",
        parsed.error.errors[0].message,
        400,
      );
    }

    const { roomId, reason, durationMinutes } = parsed.data;
    // A `member:<id>` handle names an anonymous member; it is resolved to the
    // auth id below, after the room is known. Responses echo the handle.
    const targetHandle = parsed.data.targetUserId;
    let targetUserId = targetHandle;

    // Cannot ban yourself
    if (actorId === targetUserId) {
      return errorResponse("validation_error", "Cannot ban yourself");
    }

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

    const resolvedTarget = await resolveRoomMemberTarget(
      supabase,
      internalRoomId,
      targetHandle,
    );
    if (!resolvedTarget) {
      return errorResponse("not_found", "User is not a member of this room");
    }
    targetUserId = resolvedTarget;
    if (actorId === targetUserId) {
      return errorResponse("validation_error", "Cannot ban yourself");
    }

    if (room.status !== "open") {
      return errorResponse("conflict", "Room is no longer open");
    }

    // Check actor has permission to ban
    const { data: canModerate } = await supabase.rpc("can_user_moderate_room", {
      p_user_id: actorId,
      p_room_id: internalRoomId,
    });

    if (!canModerate) {
      return errorResponse(
        "forbidden",
        "You do not have permission to ban users",
        403,
      );
    }

    // Check target's role
    const { data: targetRole } = await supabase.rpc("get_user_room_role", {
      p_user_id: targetUserId,
      p_room_id: internalRoomId,
    });

    // Cannot ban the host
    if (targetRole === "host") {
      return errorResponse("forbidden", "Cannot ban the room host");
    }

    // Get actor's role to check hierarchy
    const { data: actorRole } = await supabase.rpc("get_user_room_role", {
      p_user_id: actorId,
      p_room_id: internalRoomId,
    });

    // Moderators cannot ban other moderators
    if (actorRole === "moderator" && targetRole === "moderator") {
      return errorResponse(
        "forbidden",
        "Moderators cannot ban other moderators",
        403,
      );
    }

    // Calculate expiry
    const expiresAt = durationMinutes
      ? new Date(Date.now() + durationMinutes * 60 * 1000).toISOString()
      : null;

    // 1. Create or update ban record
    const { error: banError } = await supabase.from("video_room_bans").upsert(
      {
        room_id: internalRoomId,
        user_id: targetUserId,
        banned_by: actorId,
        reason,
        expires_at: expiresAt,
        created_at: new Date().toISOString(),
      },
      {
        onConflict: "room_id,user_id",
      },
    );

    if (banError) {
      console.error("[video_ban_user] Ban insert error:", banError.message);
      return errorResponse("internal_error", "Failed to ban user");
    }

    // 2. Update member status to banned
    const { error: updateError } = await supabase
      .from("video_room_members")
      .update({
        status: "banned",
        left_at: new Date().toISOString(),
        hand_raised: false,
      })
      .eq("room_id", internalRoomId)
      .eq("user_id", targetUserId);

    if (updateError) {
      console.error(
        "[video_ban_user] Member update error:",
        updateError.message,
      );
    }

    // 3. Revoke all active tokens
    await supabase
      .from("video_room_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("room_id", internalRoomId)
      .eq("user_id", targetUserId)
      .is("revoked_at", null);

    // 4. Remove peer from Fishjam room
    let rtcRevocationFailed = false;
    if (room.media_transport === LYNK_RTC_TRANSPORT) {
      // Read the authoritative mapping after the membership update. A peer
      // committed during moderation is still removed; a subsequent grant is denied.
      const [member, currentRoom] = await Promise.all([
        supabase.from("video_room_members").select("rtc_peer_id")
          .eq("room_id", internalRoomId).eq("user_id", targetUserId).maybeSingle(),
        supabase.from("video_rooms").select("fishjam_room_id").eq("id", internalRoomId).maybeSingle(),
      ]);
      rtcRevocationFailed = !!(member.error || currentRoom.error) ||
        !await revokeLynkRtcPeer({ baseUrl: fishjamBaseUrl, apiKey: fishjamApiKey },
          currentRoom.data?.fishjam_room_id, member.data?.rtc_peer_id);
    } else if (room.fishjam_room_id) {
      try {
        const peersRes = await fetch(
          `${fishjamBaseUrl}/room/${room.fishjam_room_id}`,
          {
            headers: { Authorization: `Bearer ${fishjamApiKey}` },
          },
        );

        if (peersRes.ok) {
          const roomData = await peersRes.json();
          const peers = roomData.data.room.peers || [];
          const targetPeer = peers.find(
            (p: any) => p.metadata?.userId === targetUserId,
          );

          if (targetPeer) {
            await fetch(
              `${fishjamBaseUrl}/room/${room.fishjam_room_id}/peer/${targetPeer.id}`,
              {
                method: "DELETE",
                headers: { Authorization: `Bearer ${fishjamApiKey}` },
              },
            );
          }
        }
      } catch (err) {
        console.error("[video_ban_user] Fishjam peer removal error:", err);
      }
    }

    // 5. Insert eject event (triggers realtime broadcast)
    await supabase.from("video_room_events").insert({
      room_id: internalRoomId,
      type: "eject",
      actor_id: actorId,
      target_id: targetUserId,
      payload: { action: "ban", reason, expiresAt },
    });

    // Also insert member_banned for audit
    await supabase.from("video_room_events").insert({
      room_id: internalRoomId,
      type: "member_banned",
      actor_id: actorId,
      target_id: targetUserId,
      payload: { reason, expiresAt },
    });

    console.log(
      `[video_ban_user] User ${targetUserId} banned from room ${roomId} by ${actorId}`,
    );

    if (rtcRevocationFailed) {
      return errorResponse("internal_error", "Room access revoked; video disconnect could not be confirmed");
    }

    return jsonResponse({
      ok: true,
      data: {
        banned: true,
        targetUserId,
        roomId,
        expiresAt,
      },
    });
  } catch (err) {
    console.error("[video_ban_user] Unexpected error:", err);
    return errorResponse("internal_error", "An unexpected error occurred");
  }
});
