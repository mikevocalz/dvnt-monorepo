/**
 * Edge Function: lynk-cohost-invite
 *
 *   { action: "invite",  roomId, targetUserId }
 *   { action: "accept",  inviteId }
 *   { action: "decline", inviteId }
 *   { action: "list" }   the caller's own pending invites
 *
 * Why this exists: `video_change_role` flips someone's role underneath them.
 * That is right for a moderator demoting a speaker, and wrong for asking someone
 * to co-host — being handed responsibility is a thing you agree to. It also only
 * reaches someone already in the room and looking at it; there was nothing to
 * accept later and nothing that survived closing the app.
 *
 * Modelled on `invite-co-organizer`, which does the same for events and already
 * proved the shape: a pending row + a notification + a push, then an accept that
 * performs the privileged write.
 *
 * Authorization lives here, with the service role, because this app uses
 * Better-Auth: `auth.uid()` is null inside Postgres, so RLS cannot express
 * "the host of this room" or "the person invited". Clients cannot read the
 * table at all (20261210180000_sneaky_lynk_event_seats.sql revoked the old
 * public SELECT, which exposed who invited whom); "list" returns only the
 * caller's own pending invites.
 *
 * A co-host on a ticketed Sneaky Lynk event takes a seat out of the room seat
 * cap. When tickets fill every other seat, the seat guard refuses the invite
 * or acceptance with a check_violation whose message starts "event_seats_sold".
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { verifySessionDetailed } from "../_shared/verify-session.ts";
import { resolveEventRoomAccess } from "../_shared/event-access.ts";
import { parseMemberHandle } from "../_shared/room-member-handle.ts";
import { resolveVerifiedAdmission, admissionRefusal } from "../_shared/verified-admission.ts";
import { resolveCreatorStanding, creatorStandingRefusal } from "../_shared/creator-standing.ts";
import { consumeDbRateLimit } from "../_shared/db-rate-limit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-auth-token, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation_error"
  | "rate_limited"
  | "internal_error";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
function errorResponse(code: ErrorCode, message: string, reason?: string): Response {
  console.error(`[Edge:lynk-cohost-invite] ${code} - ${message}`);
  return jsonResponse({ ok: false, error: { code, message, ...(reason ? { reason } : {}) } });
}

/** The seat guard's refusal (sneaky_lynk_cohost_seat_guard). */
function isEventSeatsSold(error: { code?: string; message?: string } | null): boolean {
  return error?.code === "23514" && String(error.message ?? "").startsWith("event_seats_sold");
}
const EVENT_SEATS_SOLD_MESSAGE = "Every seat for this event is sold or held, so there's no seat for a co-host";

/** Best-effort notification + push. Never fails the mutation it follows: the
 *  role change is the truth, the notification is how someone hears about it. */
async function notify(
  supabase: any,
  opts: {
    recipientAuthId: string;
    actorAuthId: string;
    type: string;
    roomId: number;
    title: string;
    body: string;
    inviteId?: number;
  },
) {
  try {
    // `notifications` is keyed by the users table's INTEGER id, while room
    // membership is keyed by the Better-Auth id. Resolve across.
    const { data: people } = await supabase
      .from("users")
      .select("id, auth_id, username")
      .in("auth_id", [opts.recipientAuthId, opts.actorAuthId]);
    const recipient = people?.find(
      (u: any) => u.auth_id === opts.recipientAuthId,
    );
    const actor = people?.find((u: any) => u.auth_id === opts.actorAuthId);
    if (!recipient) return;

    await supabase.from("notifications").insert({
      recipient_id: recipient.id,
      actor_id: actor?.id ?? null,
      type: opts.type,
      entity_type: "lynk_room",
      entity_id: String(opts.roomId),
      entity_payload: {
        roomId: opts.roomId,
        inviteId: opts.inviteId ?? null,
        actorUsername: actor?.username ?? null,
      },
    });

    const { data: tokens } = await supabase
      .from("push_tokens")
      .select("token")
      .eq("user_id", recipient.id);
    if (!tokens?.length) return;

    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        tokens.map((t: { token: string }) => ({
          to: t.token,
          title: opts.title,
          body: opts.body,
          sound: "default",
          channelId: "default",
          data: {
            type: opts.type,
            entityType: "lynk_room",
            roomId: String(opts.roomId),
            inviteId: opts.inviteId ? String(opts.inviteId) : undefined,
          },
        })),
      ),
    });
  } catch (err) {
    console.error("[Edge:lynk-cohost-invite] notify failed (non-fatal):", err);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return errorResponse("validation_error", "Method not allowed");
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      {
        global: {
          headers: {
            Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`,
          },
        },
      },
    );

    const session = await verifySessionDetailed(supabase, req);
    if (!session.ok) {
      return errorResponse(
        "unauthorized",
        session.reason === "expired"
          ? "Session expired"
          : "Invalid or expired session",
      );
    }
    const callerId = session.userId;

    let body: {
      action?: string;
      roomId?: string | number;
      targetUserId?: string;
      inviteId?: number;
    };
    try {
      body = await req.json();
    } catch {
      return errorResponse("validation_error", "Invalid JSON body");
    }

    // ── list ────────────────────────────────────────────────────────────────
    if (body.action === "list") {
      const { data: rows, error } = await supabase
        .from("lynk_cohost_invites")
        .select("id, room_id, inviter_id, status, created_at, video_rooms(uuid, title, status, created_at, ends_at)")
        .eq("invitee_id", callerId)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) {
        console.error("[Edge:lynk-cohost-invite] list:", error.message);
        return errorResponse("internal_error", "Couldn't load co-host invitations");
      }
      return jsonResponse({ ok: true, data: { invites: rows ?? [] } });
    }

    // ── invite ──────────────────────────────────────────────────────────────
    if (body.action === "invite") {
      const { roomId, targetUserId } = body;
      if (!roomId || !targetUserId) {
        return errorResponse(
          "validation_error",
          "roomId and targetUserId are required",
        );
      }
      if (targetUserId === callerId) {
        return errorResponse("validation_error", "You are already the host");
      }
      // An anonymous member reaches the client only as `member:<id>`. The
      // invite row stores invitee_id and the inviter can read it back, so
      // resolving the handle here would hand the host the member's auth id.
      if (parseMemberHandle(String(targetUserId)) !== null) {
        return errorResponse(
          "validation_error",
          "Anonymous members can't be invited to co-host",
        );
      }

      // Rooms are addressed by uuid on the client and by integer id in the DB.
      const { data: room } = await supabase
        .from("video_rooms")
        .select("id, status")
        .eq(
          typeof roomId === "number" || /^\d+$/.test(String(roomId))
            ? "id"
            : "uuid",
          roomId,
        )
        .maybeSingle();
      if (!room) return errorResponse("not_found", "Room not found");
      if (room.status !== "open") {
        return errorResponse("conflict", "That Lynk is no longer open");
      }

      const { data: caller } = await supabase
        .from("video_room_members")
        .select("role, status")
        .eq("room_id", room.id)
        .eq("user_id", callerId)
        .maybeSingle();
      if (!caller || caller.status !== "active" || caller.role !== "host") {
        return errorResponse(
          "forbidden",
          "Only the host can invite a co-host",
        );
      }

      // Every invite sends a push, so the limit is shared across isolates.
      const rl = await consumeDbRateLimit(supabase, callerId, "lynk_cohost_invite", 10, 600);
      if (rl.error) console.error("[Edge:lynk-cohost-invite] rate limit check:", rl.error);
      if (!rl.allowed) {
        return errorResponse("rate_limited", "Too many co-host invites. Try again in a few minutes.");
      }

      // One co-host per room, and a pending invite holds the co-host seat.
      // Both are checked under the room lock (lynk_invite_cohost_atomic,
      // migration 20261210023309_lynk_seat_model.sql).
      const { data: invite, error } = await supabase.rpc(
        "lynk_invite_cohost_atomic",
        { p_room_id: room.id, p_inviter_id: callerId, p_invitee_id: String(targetUserId) },
      );
      if (isEventSeatsSold(error)) {
        return errorResponse("conflict", EVENT_SEATS_SOLD_MESSAGE, "event_seats_sold");
      }
      if (error) {
        console.error("[Edge:lynk-cohost-invite] invite:", error.message);
        return errorResponse("internal_error", "Couldn't send that invite");
      }
      if (!invite?.ok) {
        switch (invite?.reason) {
          case "already_invited":
            return errorResponse("conflict", "They already have a pending invite to this Lynk");
          case "cohost_taken":
            return errorResponse("conflict", "This Lynk already has a co-host");
          case "room_full":
            return errorResponse("conflict", "That Lynk is full, so there is no seat to hold for a co-host");
          case "member_banned":
            return errorResponse("forbidden", "They can't join this Lynk");
          case "already_host":
            return errorResponse("validation_error", "They are already the host");
          case "not_host":
            return errorResponse("forbidden", "Only the host can invite a co-host");
          case "room_ended":
            return errorResponse("conflict", "That Lynk is no longer open");
          case "room_not_found":
            return errorResponse("not_found", "Room not found");
          default:
            return errorResponse("internal_error", "Couldn't send that invite");
        }
      }

      await notify(supabase, {
        recipientAuthId: targetUserId,
        actorAuthId: callerId,
        type: "lynk_cohost_invited",
        roomId: room.id,
        inviteId: invite.inviteId,
        title: "Invitation to co-host",
        body: "You've been asked to co-host a Lynk. Tap to join.",
      });

      return jsonResponse({
        ok: true,
        data: { inviteId: invite.inviteId, replacedInviteIds: invite.replacedInviteIds ?? [] },
      });
    }

    // ── accept / decline ────────────────────────────────────────────────────
    if (body.action === "accept" || body.action === "decline") {
      const inviteId = Number(body.inviteId);
      if (!Number.isInteger(inviteId)) {
        return errorResponse("validation_error", "inviteId is required");
      }

      const { data: invite } = await supabase
        .from("lynk_cohost_invites")
        .select("id, room_id, inviter_id, invitee_id, status")
        .eq("id", inviteId)
        .maybeSingle();
      if (!invite) return errorResponse("not_found", "Invite not found");

      // Only the person invited may answer. A foreign id is a not-found, never
      // a 403 that confirms the invite exists.
      if (invite.invitee_id !== callerId) {
        return errorResponse("not_found", "Invite not found");
      }
      if (invite.status !== "pending") {
        return errorResponse("conflict", `Invite already ${invite.status}`);
      }

      const { data: room } = await supabase
        .from("video_rooms")
        .select("id, uuid, status, room_kind, created_at, ends_at")
        .eq("id", invite.room_id)
        .maybeSingle();
      if (!room || room.status !== "open") {
        // Mark it resolved so a dead invite stops sitting in the list.
        await supabase
          .from("lynk_cohost_invites")
          .update({ status: "declined", responded_at: new Date().toISOString() })
          .eq("id", inviteId);
        return errorResponse("conflict", "That Lynk has ended");
      }

      if (body.action === "decline") {
        await supabase
          .from("lynk_cohost_invites")
          .update({ status: "declined", responded_at: new Date().toISOString() })
          .eq("id", inviteId);
        await notify(supabase, {
          recipientAuthId: invite.inviter_id,
          actorAuthId: callerId,
          type: "lynk_cohost_declined",
          roomId: room.id,
          title: "Co-host invite declined",
          body: "They can't co-host right now.",
        });
        return jsonResponse({ ok: true, data: { status: "declined" } });
      }

      // Accepting an invitation grants a seat AND a privileged role. Recheck
      // adult admission at execution time; a pending invite is not permission
      // to bypass later verification or age-policy changes.
      const admission = await resolveVerifiedAdmission(supabase, callerId);
      if (admission.state === "blocked") {
        const refusal = admissionRefusal(admission);
        return errorResponse("forbidden", refusal.message);
      }
      // A room co-host invite is not an event ticket, event staff role, or
      // permission to enter before the event host starts. Acceptance allocates
      // an active privileged seat, so apply the same linked-event gate as join.
      // Refusals leave the invitation pending for an eligible later retry.
      const eventAccess = await resolveEventRoomAccess(supabase, room, callerId);
      if (!eventAccess.ok) {
        return errorResponse(eventAccess.code, eventAccess.message);
      }
      // An invite can grant a hosting role, so suspension/pausing must apply
      // here just as it does to room creation and hosting reconnects.
      const standing = await resolveCreatorStanding(supabase, callerId);
      if (standing.state === "refused") {
        return errorResponse("forbidden", creatorStandingRefusal(standing).message);
      }

      // The room's parent row is locked by this RPC and the ordinary join
      // path, preventing invite acceptance from exceeding the final seat.
      // Accept, join, role change and invitation status update commit together.
      const { data: accepted, error: memberError } = await supabase.rpc(
        "lynk_accept_cohost_atomic",
        { p_invite_id: inviteId, p_user_id: callerId },
      );
      if (isEventSeatsSold(memberError)) {
        return errorResponse("conflict", EVENT_SEATS_SOLD_MESSAGE, "event_seats_sold");
      }
      if (memberError) {
        console.error("[Edge:lynk-cohost-invite] admission:", memberError.message);
        return errorResponse("internal_error", "Couldn't join as co-host");
      }
      if (!accepted?.ok) {
        if (accepted?.reason === "room_full")
          return errorResponse("conflict", "That Lynk is full");
        if (accepted?.reason === "room_ended")
          return errorResponse("conflict", "That Lynk has ended");
        if (accepted?.reason === "member_banned")
          return errorResponse("forbidden", "You cannot join this room");
        if (accepted?.reason === "invite_resolved")
          return errorResponse("conflict", "This invitation has already been answered");
        if (accepted?.reason === "cohost_taken")
          return errorResponse("conflict", "This Lynk already has a co-host. Your invitation is still pending");
        if (accepted?.reason === "inviter_unavailable")
          return errorResponse("conflict", "The original host is no longer able to invite co-hosts");
        return errorResponse("not_found", "Invite not found");
      }

      // The room listens on this channel; an accepted invite has to look like
      // any other role change to clients already in the room.
      await supabase.from("video_room_events").insert({
        room_id: room.id,
        type: "role_changed",
        target_id: callerId,
        payload: { newRole: "co-host", via: "invite" },
      });

      await notify(supabase, {
        recipientAuthId: invite.inviter_id,
        actorAuthId: callerId,
        type: "lynk_cohost_accepted",
        roomId: room.id,
        title: "Co-host accepted",
        body: "They're joining as a co-host.",
      });

      return jsonResponse({
        ok: true,
        data: { status: "accepted", roomId: room.uuid, role: "co-host" },
      });
    }

    return errorResponse(
      "validation_error",
      "action must be invite, accept, decline or list",
    );
  } catch (err) {
    console.error("[Edge:lynk-cohost-invite] unexpected:", err);
    return errorResponse("internal_error", "Something went wrong");
  }
});
