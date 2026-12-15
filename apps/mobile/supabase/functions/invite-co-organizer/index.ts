/**
 * invite-co-organizer Edge Function
 *
 * POST /invite-co-organizer
 * Body shapes:
 *   { action: "invite", event_id, username, role }
 *   { action: "accept",  invite_id }
 *   { action: "decline", invite_id }
 *   { action: "revoke",  invite_id }
 *
 * Permission model:
 *   - 'invite' / 'revoke' require the caller to be the event owner OR
 *     a co-organizer with role='admin'. Only the owner can grant or
 *     revoke 'admin' role.
 *   - 'accept' / 'decline' require the caller to be the invite recipient.
 *
 * Notifications mirror the transfer-ticket pattern: push + in-app feed
 * entry on each action. Best-effort — never blocks the action.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import webpush from "npm:web-push@3.6.7";
import {
  verifySession,
  corsHeaders,
  optionsResponse,
} from "../_shared/verify-session.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const VALID_ROLES = new Set(["scanner", "editor", "admin"]);

function json(data: unknown, status = 200, req?: Request) {
  const headers = req
    ? { ...corsHeaders(req), "Content-Type": "application/json" }
    : { "Content-Type": "application/json" };
  return new Response(JSON.stringify(data), { status, headers });
}

async function lookupAppUser(
  supabase: any,
  authId: string,
  requiredRead = false,
): Promise<{
  id: number;
  username: string | null;
  avatar: string | null;
} | null> {
  const { data, error } = await supabase
    .from("users")
    .select("id, username, avatar_id(url)")
    .eq("auth_id", authId)
    .maybeSingle();
  if (requiredRead && error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    username: data.username ?? null,
    avatar:
      (Array.isArray((data as any).avatar_id)
        ? (data as any).avatar_id[0]?.url
        : (data as any).avatar_id?.url) ?? null,
  };
}

/** Retire the exact actionable notification, not other event/actor activity. */
async function clearAcceptedInviteNotification(
  supabase: any, inviteId: string, recipientId: number, inviterId: number,
): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .delete()
    .eq("recipient_id", recipientId)
    .eq("actor_id", inviterId)
    .eq("type", "event_co_organizer_invited")
    .eq("entity_type", "event")
    .eq("entity_id", inviteId);
  if (error) throw error;
}

// Browser subscriptions are user-controlled rows. Do not allow an arbitrary
// network destination or an internal URL through the staff push sender.
function parseStaffWebSubscription(raw: unknown): { endpoint: string; keys: { p256dh: string; auth: string } } | null {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  try {
    const { endpoint, keys } = JSON.parse(raw);
    if (typeof endpoint !== "string" || !keys ||
        typeof keys.p256dh !== "string" || !/^[A-Za-z0-9_-]{87}={0,1}$/.test(keys.p256dh) ||
        typeof keys.auth !== "string" || !/^[A-Za-z0-9_-]{22}={0,2}$/.test(keys.auth)) return null;
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
        !/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+push\.apple\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)$/.test(url.hostname)) return null;
    return { endpoint: url.href, keys: { p256dh: keys.p256dh, auth: keys.auth } };
  } catch {
    return null;
  }
}

async function notify(
  supabase: any,
  params: {
    recipientIntId: number;
    senderIntId: number;
    senderUsername: string | null;
    senderAvatar: string | null;
    title: string;
    body: string;
    notificationType: string;
    entityId: string;
    eventId: number;
  },
): Promise<void> {
  try {
    await supabase.from("notifications").insert({
      recipient_id: params.recipientIntId,
      actor_id: params.senderIntId,
      type: params.notificationType,
      entity_type: "event",
      entity_id: params.entityId,
    });

    const { data: tokens, error: tokenError } = await supabase
      .from("push_tokens")
      .select("token, platform")
      .eq("user_id", params.recipientIntId);
    if (tokenError) throw tokenError;
    if (!Array.isArray(tokens) || tokens.length === 0) return;

    const data = {
      type: params.notificationType,
      senderId: String(params.senderIntId),
      senderUsername: params.senderUsername ?? undefined,
      senderAvatar: params.senderAvatar ?? undefined,
      entityType: "event_co_organizer",
      entityId: params.entityId,
      eventId: String(params.eventId),
      url: `https://dvntapp.live/e/${params.eventId}`,
    };
    // Keep the previous Expo payload for valid native destinations. A browser
    // subscription is structured JSON, not an Expo token. VoIP is call-only.
    const expo = tokens.filter((row) =>
      row?.platform !== "web" && row?.platform !== "ios_voip" &&
      typeof row?.token === "string" && /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{1,256}\]$/.test(row.token),
    );
    const subscriptions = tokens.filter((row) => row?.platform === "web")
      .map((row) => parseStaffWebSubscription(row?.token)).filter((sub) => sub !== null);
    const sendExpo = async () => {
      if (!expo.length) return;
      const messages = expo.map((row) => ({
        to: row.token, title: params.title, body: params.body,
        data, sound: "default", channelId: "default",
      }));
      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("Expo push unavailable");
    };
    const sendWeb = async () => {
      if (!subscriptions.length) return;
      const { data: keys, error } = await supabase.from("web_push_keys")
        .select("public_key, private_key, subject").eq("id", 1).maybeSingle();
      if (error || !keys?.public_key || !keys?.private_key || !keys?.subject) {
        throw new Error("Web push unavailable");
      }
      const payload = JSON.stringify({
        title: params.title, body: params.body,
        // Activity is where staff can act on a pending invitation.
        data: { ...data, url: "/feed/activity" },
      });
      const outcomes = await Promise.allSettled(subscriptions.map((subscription) =>
        webpush.sendNotification(subscription, payload, {
          TTL: 86400, timeout: 5000,
          vapidDetails: { subject: keys.subject, publicKey: keys.public_key, privateKey: keys.private_key },
        }),
      ));
      if (outcomes.some((outcome) => outcome.status === "rejected")) {
        throw new Error("One or more web push deliveries failed");
      }
    };
    const outcomes = await Promise.allSettled([sendExpo(), sendWeb()]);
    if (outcomes.some((outcome) => outcome.status === "rejected")) {
      console.warn("[invite-co-organizer] push failed (non-fatal)");
    }
  } catch {
    // Never log subscription endpoints, keys, or provider errors containing recipients.
    console.warn("[invite-co-organizer] notify failed (non-fatal)");
  }
}

async function getManagerRole(
  supabase: any,
  eventId: number,
  authId: string,
): Promise<"owner" | "admin" | null> {
  const { data: event } = await supabase
    .from("events")
    .select("host_id")
    .eq("id", eventId)
    .maybeSingle();
  if (!event) return null;
  if (String(event.host_id) === String(authId)) return "owner";
  const { data: coOrg } = await supabase
    .from("event_co_organizers")
    .select("role, accepted")
    .eq("event_id", eventId)
    .eq("user_id", authId)
    .eq("accepted", true)
    .eq("role", "admin")
    .maybeSingle();
  return coOrg ? "admin" : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return optionsResponse();
  if (req.method !== "POST")
    return json({ error: "Method not allowed" }, 405, req);

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
    });

    const authId = await verifySession(supabase, req);
    if (!authId) return json({ error: "Unauthorized" }, 401, req);

    const rl = checkRateLimit(authId, "invite-co-organizer", {
      maxRequests: 30,
      windowMs: 60_000,
    });
    if (!rl.allowed) {
      return json({ error: "Too many requests" }, 429, req);
    }

    let body: {
      action?: string;
      event_id?: number;
      username?: string;
      role?: string;
      invite_id?: string;
    } = {};
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400, req);
    }

    // ───────────── INVITE / ADD ─────────────
    // "invite" creates a pending row the recipient must accept.
    // "add" (picker flow) adds them immediately — accepted: true — and
    // notifies them they've been added. Same authorization, same role
    // rules; the notification is the recipient's record of the grant.
    if (body.action === "invite" || body.action === "add") {
      const autoAccept = body.action === "add";
      const eventId = Number(body.event_id);
      const username =
        typeof body.username === "string"
          ? body.username.trim().toLowerCase()
          : "";
      const role = typeof body.role === "string" ? body.role : "";
      if (!Number.isFinite(eventId) || eventId <= 0 || !username || !role) {
        return json(
          { error: "event_id, username, role required" },
          400,
          req,
        );
      }
      if (!VALID_ROLES.has(role)) {
        return json(
          { error: "role must be scanner, editor, or admin" },
          400,
          req,
        );
      }

      const managerRole = await getManagerRole(supabase, eventId, authId);
      if (!managerRole) {
        return json({ error: "Not authorized to manage staff" }, 403, req);
      }
      if (role === "admin" && managerRole !== "owner") {
        return json(
          { error: "Only the event owner can grant admin role" },
          403,
          req,
        );
      }

      // Resolve an exact username, then make sure it belongs to an existing
      // account. A profile left behind after account removal is not enough.
      const handlePattern = username.replace(/[\\%_]/g, "\\$&");
      const { data: profile, error: profileError } = await supabase
        .from("users")
        .select("auth_id, username")
        .ilike("username", handlePattern)
        .maybeSingle();
      if (profileError) return json({ error: "Could not look up that account" }, 503, req);
      if (!profile?.auth_id || profile.username?.toLowerCase() !== username) {
        return json({ error: "User not found" }, 404, req);
      }
      const { data: recipient, error: accountError } = await supabase
        .from("user")
        .select("id")
        .eq("id", profile.auth_id)
        .maybeSingle();
      if (accountError) return json({ error: "Could not look up that account" }, 503, req);
      if (!recipient) return json({ error: "User not found" }, 404, req);
      if (recipient.id === authId) {
        return json({ error: "You're already on this event" }, 400, req);
      }

      const { data: ownerCheck } = await supabase
        .from("events")
        .select("host_id, title")
        .eq("id", eventId)
        .maybeSingle();
      if (ownerCheck && String(ownerCheck.host_id) === String(recipient.id)) {
        return json(
          { error: "This user is already the event owner" },
          400,
          req,
        );
      }

      const { data: existing } = await supabase
        .from("event_co_organizers")
        .select("id, accepted")
        .eq("event_id", eventId)
        .eq("user_id", recipient.id)
        .maybeSingle();

      let inviteId: string;
      let reinvited = false;
      if (existing) {
        if (existing.accepted) {
          return json(
            { error: "This user already has a role on this event" },
            409,
            req,
          );
        }
        const { error: updErr } = await supabase
          .from("event_co_organizers")
          .update({ role, invited_by: authId, accepted: autoAccept })
          .eq("id", existing.id);
        if (updErr) return json({ error: "Failed to re-invite" }, 500, req);
        inviteId = existing.id;
        reinvited = true;
      } else {
        const { data: created, error: insertErr } = await supabase
          .from("event_co_organizers")
          .insert({
            event_id: eventId,
            user_id: recipient.id,
            role,
            invited_by: authId,
            accepted: autoAccept,
          })
          .select("id")
          .single();
        if (insertErr || !created) {
          return json({ error: "Failed to create invite" }, 500, req);
        }
        inviteId = created.id;
      }

      const inviter = await lookupAppUser(supabase, authId);
      const inviteeApp = await lookupAppUser(supabase, recipient.id);
      if (inviter && inviteeApp) {
        const senderHandle = inviter.username
          ? `@${inviter.username}`
          : "An event host";
        await notify(supabase, {
          recipientIntId: inviteeApp.id,
          senderIntId: inviter.id,
          senderUsername: inviter.username,
          senderAvatar: inviter.avatar,
          title: autoAccept ? "Added to event staff" : "Event staff invite",
          body: autoAccept
            ? `${senderHandle} added you to ${ownerCheck?.title || "their event"} as ${role}.`
            : `${senderHandle} invited you to ${ownerCheck?.title || "their event"} as ${role}.`,
          notificationType: autoAccept
            ? "event_staff_added"
            : "event_co_organizer_invited",
          // entity_type is "event", so entity_id must be the event id —
          // except for the pending invite, whose activity row needs the
          // invite uuid for the accept/decline buttons.
          entityId: autoAccept ? String(eventId) : inviteId,
          eventId,
        });
      }

      return json(
        { ok: true, invite_id: inviteId, reinvited, added: autoAccept },
        200,
        req,
      );
    }

    // ───────────── ACCEPT / DECLINE ─────────────
    if (body.action === "accept" || body.action === "decline") {
      const inviteId =
        typeof body.invite_id === "string" ? body.invite_id : "";
      if (!inviteId) return json({ error: "invite_id required" }, 400, req);

      const { data: invite, error: inviteErr } = await supabase
        .from("event_co_organizers")
        .select("id, event_id, user_id, role, invited_by, accepted")
        .eq("id", inviteId)
        .maybeSingle();
      if (inviteErr) return json({ error: "Could not verify invite. Try again." }, 503, req);
      if (!invite) return json({ error: "Invite not found" }, 404, req);
      if (String(invite.user_id) !== String(authId)) {
        return json({ error: "Not your invite" }, 403, req);
      }
      if (body.action === "accept") {
        let changed = false;
        if (!invite.accepted) {
          // Bind acceptance to the exact pending offer seen by this recipient.
          // A revoke or changed offer must not be acknowledged as an acceptance.
          let update = supabase.from("event_co_organizers")
            .update({ accepted: true })
            .eq("id", inviteId)
            .eq("event_id", invite.event_id)
            .eq("user_id", authId)
            .eq("role", invite.role)
            .eq("accepted", false);
          update = invite.invited_by ? update.eq("invited_by", invite.invited_by) : update.is("invited_by", null);
          const { data: updated, error: updErr } = await update.select("id").maybeSingle();
          // An admin or editor of a ticketed Sneaky Lynk event co-hosts its
          // Lynk and takes a seat out of the room seat cap; when tickets fill
          // every other seat, sneaky_lynk_cohost_seat_guard refuses the
          // acceptance.
          if (updErr?.code === "23514" && String(updErr.message).startsWith("event_seats_sold")) {
            return json({
              error: "Every seat for this Sneaky Lynk event is sold or held, so there’s no seat for a co-host. Ask the host to change your role to scanner.",
              reason: "event_seats_sold",
            }, 409, req);
          }
          if (updErr) return json({ error: "Failed to accept. Try again." }, 503, req);
          if (!updated) {
            return json({ error: "Invite changed. Refresh your activity and try again." }, 409, req);
          }
          changed = true;
        }

        let accepter;
        let inviterApp;
        let cleanup: "cleared" | "unresolved" | "retry" = "retry";
        try {
          accepter = await lookupAppUser(supabase, authId, true);
          inviterApp = invite.invited_by
            ? await lookupAppUser(supabase, invite.invited_by, true)
            : null;
          if (accepter && inviterApp) {
            await clearAcceptedInviteNotification(supabase, inviteId, accepter.id, inviterApp.id);
            cleanup = "cleared";
          } else {
            // The numeric actor and recipient IDs are required to identify
            // this notification. A missing profile is not proof it is gone.
            cleanup = "unresolved";
          }
        } catch {
          // Membership is already committed. A retry runs the same narrowly
          // scoped cleanup without re-granting access or notifying twice.
          console.warn("[invite-co-organizer] Could not clear accepted invite activity");
        }
        if (changed && accepter && inviterApp) {
          const handle = accepter.username ? `@${accepter.username}` : "Your invitee";
          await notify(supabase, {
            recipientIntId: inviterApp.id,
            senderIntId: accepter.id,
            senderUsername: accepter.username,
            senderAvatar: accepter.avatar,
            title: "Staff invite accepted",
            body: `${handle} accepted your ${invite.role} invite.`,
            notificationType: "event_co_organizer_accepted",
            entityId: inviteId,
            eventId: invite.event_id,
          });
        }
        if (cleanup === "unresolved") {
          return json({ error: "Staff access was accepted, but the notification couldn’t be safely matched. Refresh Activity and try again." }, 409, req);
        }
        if (cleanup === "retry") {
          return json({ error: "Staff access was accepted, but the notification couldn’t be cleared. Tap Accept again to retry." }, 503, req);
        }
        return json(changed ? { ok: true } : { ok: true, alreadyAccepted: true }, 200, req);
      } else {
        await supabase
          .from("event_co_organizers")
          .delete()
          .eq("id", inviteId)
          .eq("accepted", false);
      }

      const accepter = await lookupAppUser(supabase, authId);
      const inviterApp = invite.invited_by
        ? await lookupAppUser(supabase, invite.invited_by)
        : null;
      if (accepter && inviterApp) {
        const handle = accepter.username
          ? `@${accepter.username}`
          : "Your invitee";
        await notify(supabase, {
          recipientIntId: inviterApp.id,
          senderIntId: accepter.id,
          senderUsername: accepter.username,
          senderAvatar: accepter.avatar,
          title: "Staff invite declined",
          body: `${handle} declined your ${invite.role} invite.`,
          notificationType: "event_co_organizer_declined",
          entityId: inviteId,
          eventId: invite.event_id,
        });
      }

      return json({ ok: true }, 200, req);
    }

    // ───────────── REVOKE ─────────────
    if (body.action === "revoke") {
      const inviteId =
        typeof body.invite_id === "string" ? body.invite_id : "";
      if (!inviteId) return json({ error: "invite_id required" }, 400, req);

      const { data: invite } = await supabase
        .from("event_co_organizers")
        .select("id, event_id, user_id, role")
        .eq("id", inviteId)
        .maybeSingle();
      if (!invite) return json({ error: "Invite not found" }, 404, req);

      const managerRole = await getManagerRole(
        supabase,
        invite.event_id,
        authId,
      );
      if (!managerRole) {
        return json({ error: "Not authorized to manage staff" }, 403, req);
      }
      if (invite.role === "admin" && managerRole !== "owner") {
        return json(
          { error: "Only the event owner can revoke admin role" },
          403,
          req,
        );
      }

      const { error: delErr } = await supabase
        .from("event_co_organizers")
        .delete()
        .eq("id", inviteId);
      if (delErr) return json({ error: "Failed to revoke" }, 500, req);

      const revoker = await lookupAppUser(supabase, authId);
      const revokedApp = await lookupAppUser(supabase, invite.user_id);
      if (revoker && revokedApp) {
        const handle = revoker.username
          ? `@${revoker.username}`
          : "An event host";
        await notify(supabase, {
          recipientIntId: revokedApp.id,
          senderIntId: revoker.id,
          senderUsername: revoker.username,
          senderAvatar: revoker.avatar,
          title: "Event staff access removed",
          body: `${handle} removed your ${invite.role} access.`,
          notificationType: "event_co_organizer_revoked",
          entityId: inviteId,
          eventId: invite.event_id,
        });
      }

      return json({ ok: true }, 200, req);
    }

    return json({ error: "Invalid action" }, 400, req);
  } catch (err: any) {
    console.error("[invite-co-organizer] Unexpected:", err);
    return json({ error: err.message || "Internal error" }, 500, req);
  }
});
