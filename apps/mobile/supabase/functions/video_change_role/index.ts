/**
 * Edge Function: video_change_role
 * Host can manage co-hosts and the audio-only speaker stage
 * Broadcasts role_changed event via Supabase realtime
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifySessionDetailed } from "../_shared/verify-session.ts";
import { resolveRoomMemberTarget } from "../_shared/room-member-handle.ts";
import { consumeDbRateLimit } from "../_shared/db-rate-limit.ts";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ChangeRoleSchema = z.object({
  roomId: z.string().uuid(),
  targetUserId: z.string().min(1),
  newRole: z.enum(["co-host", "participant", "speaker", "listener"]),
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

Deno.serve(async (req: any) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return errorResponse("validation_error", "Method not allowed");
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return errorResponse("unauthorized", "Missing or invalid Authorization header");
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

    const actorId = sessionResult.userId;

    // Parse input
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse("validation_error", "Invalid JSON body");
    }

    const parsed = ChangeRoleSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse("validation_error", parsed.error.errors[0].message);
    }

    const { roomId, newRole } = parsed.data;

    // Shared across isolates: a role change notifies every client in the room.
    const rl = await consumeDbRateLimit(supabase, actorId, "lynk_change_role", 20, 60);
    if (rl.error) console.error("[video_change_role] Rate limit check failed:", rl.error);
    if (!rl.allowed) {
      return errorResponse("rate_limited", "Too many role changes. Try again in a minute.");
    }
    // A `member:<id>` handle names an anonymous member; it is resolved to the
    // auth id below, after the room is known. Responses echo the handle.
    const targetHandle = parsed.data.targetUserId;
    let targetUserId = targetHandle;

    // Cannot change your own role
    if (actorId === targetUserId) {
      return errorResponse("validation_error", "Cannot change your own role");
    }

    // Check room exists and is open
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
      return errorResponse("validation_error", "Cannot change your own role");
    }

    const stageChange = newRole === "speaker" || newRole === "listener";
    // Both procedures verify the active host and serialize with admission.
    // Audio stage permission never grants moderator privileges.
    const { data: result, error: changeError } = stageChange
      ? await supabase.rpc("lynk_set_audio_speaker", {
        p_room_id: internalRoomId,
        p_actor_id: actorId,
        p_target_id: targetUserId,
        p_allow: newRole === "speaker",
      })
      : await supabase.rpc("lynk_change_role_atomic", {
        p_room_id: internalRoomId,
        p_actor_id: actorId,
        p_target_id: targetUserId,
        p_new_role: newRole,
      });
    if (changeError) {
      console.error("[video_change_role] Role change failed:", changeError.message);
      return errorResponse("internal_error", "Failed to change role");
    }
    if (!result?.ok) {
      switch (result?.reason) {
        case "room_ended":
          return errorResponse("conflict", "Room is no longer open");
        case "not_host":
          return errorResponse("forbidden", "Only the host can change roles");
        case "not_audio_room":
          return errorResponse("validation_error", "Speaking permission only applies to audio Lynks");
        case "not_stage_guest":
          return errorResponse("validation_error", "Only a listener or speaker can change audio stage roles");
        case "target_is_host":
          return errorResponse("forbidden", "Cannot change the host's role");
        case "self_target":
          return errorResponse("validation_error", "Cannot change your own role");
        case "cohost_taken":
          return errorResponse("conflict", "This Lynk already has a co-host");
        case "target_not_member":
        case "target_not_active":
          return errorResponse("not_found", "User is not an active member of this room");
        case "room_not_found":
          return errorResponse("not_found", "Room not found");
        default:
          return errorResponse("internal_error", "Failed to change role");
      }
    }

    const role = result.newRole ?? newRole;
    if (!result.changed) {
      return jsonResponse({
        ok: true,
        data: { changed: false, role, message: "User already has this role" },
      });
    }

    // Broadcast role_changed event
    await supabase.from("video_room_events").insert({
      room_id: internalRoomId,
      type: "role_changed",
      actor_id: actorId,
      target_id: targetUserId,
      payload: { oldRole: result.oldRole, newRole: role },
    });

    console.log(
      `[video_change_role] ${targetUserId} role changed to ${role} in room ${roomId} by ${actorId}`,
    );

    return jsonResponse({
      ok: true,
      data: { changed: true, targetUserId: targetHandle, role },
    });
  } catch (err) {
    console.error("[video_change_role] Unexpected error:", err);
    return errorResponse("internal_error", "An unexpected error occurred");
  }
});
