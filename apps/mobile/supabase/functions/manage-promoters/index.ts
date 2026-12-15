/**
 * manage-promoters Edge Function (WS-4 promoter economy)
 *
 * POST /manage-promoters
 *   { action: "list",        event_id }
 *   { action: "add",         event_id, display_name?, username?, rev_share_bps, code?, invite_email? }
 *   { action: "update",      promoter_id, rev_share_bps?, status?, display_name? }
 *   { action: "remove",      promoter_id }
 *   { action: "leaderboard", event_id }
 *
 * Permission: caller must be the event owner or an accepted 'admin'
 * co-organizer (mirrors get-event-staff / invite-co-organizer).
 * All writes go through the service role — clients only ever read their
 * own rows via RLS.
 *
 * Distinct from boosts (event_spotlight_campaigns): a promoter is an
 * event-scoped code holder earning a locked bps share of orders they
 * drive. rev_share_bps edits only affect FUTURE orders — past orders
 * keep the bps locked in promoter_attributions.
 *
 * "leaderboard" ranks promoters by net ledger earnings (sum of signed
 * promoter_ledger_entries.amount_cents) so the analytics surface
 * matches the ledger exactly — no client re-math beyond formatting.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import {
  verifySession,
  corsHeaders,
  optionsResponse,
} from "../_shared/verify-session.ts";
import { withSentry } from "../_shared/sentry.ts";
import { sendResendEmail, promoterInvite } from "../_shared/send-resend-email.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

// Case is kept as typed (T06: "Tre151Share" stays "Tre151Share"). Matching is
// case-insensitive everywhere it matters: the unique index is
// (event_id, upper(code)), checkout uses ilike, attribution compares UPPER().
const CODE_RE = /^[A-Za-z0-9_-]{2,32}$/;
const VALID_UPDATE_STATUSES = new Set(["active", "paused"]);

// Host-typed invite address for a name-only promoter. Deliberately plain:
// one @, a dot in the domain, no whitespace, within the RFC 5321 length cap.
const INVITE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVITE_EMAIL_MAX = 254;
// Per organizer, through the DB-backed check_rate_limit / record_rate_limit
// RPCs (record_rate_limit prunes rows older than an hour, so the window can't
// be longer than that).
const INVITE_EMAIL_ACTION = "promoter-invite-email";
const INVITE_EMAIL_LIMIT = 20;
const INVITE_EMAIL_WINDOW_SECONDS = 3600;

function json(data: unknown, status = 200, req?: Request) {
  const headers = req
    ? { ...corsHeaders(req), "Content-Type": "application/json" }
    : { "Content-Type": "application/json" };
  return new Response(JSON.stringify(data), { status, headers });
}

/** Owner or accepted admin co-organizer — else null. */
async function callerRoleForEvent(
  supabase: any,
  eventId: number,
  authId: string,
): Promise<"owner" | "admin" | null> {
  const { data: event } = await supabase
    .from("events")
    .select("id, host_id")
    .eq("id", eventId)
    .maybeSingle();
  if (!event) return null;
  if (String(event.host_id) === String(authId)) return "owner";
  const { data: coOrg } = await supabase
    .from("event_co_organizers")
    .select("id")
    .eq("event_id", eventId)
    .eq("user_id", authId)
    .eq("accepted", true)
    .eq("role", "admin")
    .maybeSingle();
  return coOrg ? "admin" : null;
}

/** Crockford-ish 8-char code — no ambiguous 0/O/1/I. */
function generateCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

interface PromoterRow {
  id: string;
  event_id: number;
  user_id: string | null;
  display_name: string;
  code: string;
  rev_share_bps: number;
  customer_discount_bps: number;
  promoter_commission_bps: number;
  status: string;
  created_at: string;
}

/**
 * Tell the linked promoter they've been added (in-app + Expo push).
 * Non-fatal by design: the event_promoters row is the source of truth,
 * the notification is the courtesy copy.
 */
async function notifyPromoterAdded(
  supabase: any,
  params: {
    recipientAuthId: string;
    actorAuthId: string;
    eventId: number;
    eventTitle: string | null;
    promoterId: string;
    code: string;
  },
): Promise<void> {
  try {
    const { data: recipient } = await supabase
      .from("users")
      .select("id")
      .eq("auth_id", params.recipientAuthId)
      .maybeSingle();
    const { data: actor } = await supabase
      .from("users")
      .select("id, username")
      .eq("auth_id", params.actorAuthId)
      .maybeSingle();
    if (!recipient?.id || !actor?.id) return;

    await supabase.from("notifications").insert({
      recipient_id: recipient.id,
      actor_id: actor.id,
      type: "event_promoter_added",
      entity_type: "event",
      entity_id: String(params.eventId),
      entity_payload: { promoter_id: params.promoterId },
    });

    const { data: tokens } = await supabase
      .from("push_tokens")
      .select("token")
      .eq("user_id", recipient.id);
    if (!tokens?.length) return;

    const senderHandle = actor.username ? `@${actor.username}` : "An event host";
    const messages = tokens.map((t: { token: string }) => ({
      to: t.token,
      title: "You're a promoter",
      body:
        `${senderHandle} added you as a promoter for ` +
        `${params.eventTitle || "their event"}. Your code: ${params.code}.`,
      data: {
        type: "event_promoter_added",
        entityType: "event",
        entityId: String(params.eventId),
        promoterId: params.promoterId,
        eventId: String(params.eventId),
        // Lands on the promoter dashboard — payout setup is the first thing
        // a newly-added promoter needs to do.
        url: `https://dvntapp.live/feed/events/${params.eventId}/promoter`,
      },
      sound: "default",
      channelId: "default",
    }));
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(messages),
    });
  } catch (err) {
    console.warn("[manage-promoters] notify failed (non-fatal):", err);
  }
}

export type InviteEmailStatus =
  | "sent"
  | "no_account"
  | "no_email"
  | "not_configured"
  | "failed";

/**
 * Send the promoterInvite template to `to`. Never throws: the promoter row is
 * already written, so a mail failure is reported in the response and the
 * logs, not as a failed add.
 */
async function deliverPromoterInvite(
  supabase: any,
  to: string,
  params: { actorAuthId: string; eventId: number; eventTitle: string | null; code: string },
): Promise<InviteEmailStatus> {
  try {
    const { data: actor } = await supabase
      .from("users")
      .select("username")
      .eq("auth_id", params.actorAuthId)
      .maybeSingle();

    const messageId = await sendResendEmail({
      to,
      ...promoterInvite({
        eventId: params.eventId,
        eventTitle: params.eventTitle,
        hostHandle: actor?.username ? `@${actor.username}` : null,
        code: params.code,
      }),
    });
    // sendResendEmail returns null without sending when RESEND_API_KEY is unset.
    return messageId ? "sent" : "not_configured";
  } catch (err) {
    console.error("[manage-promoters] invite email failed (non-fatal):", err);
    return "failed";
  }
}

/**
 * Email the linked promoter their invitation (T07). The address comes from
 * the Better Auth `user` row for the promoter's auth id, never from the
 * request.
 */
async function sendPromoterInviteEmail(
  supabase: any,
  params: {
    recipientAuthId: string;
    actorAuthId: string;
    eventId: number;
    eventTitle: string | null;
    code: string;
  },
): Promise<InviteEmailStatus> {
  try {
    const { data: account, error: accountError } = await supabase
      .from("user")
      .select("id, email")
      .eq("id", params.recipientAuthId)
      .maybeSingle();
    if (accountError) {
      console.error("[manage-promoters] invite email lookup failed:", accountError);
      return "failed";
    }
    const to = typeof account?.email === "string" ? account.email.trim() : "";
    if (!to || !to.includes("@")) return "no_email";
    return await deliverPromoterInvite(supabase, to, params);
  } catch (err) {
    console.error("[manage-promoters] invite email failed (non-fatal):", err);
    return "failed";
  }
}

Deno.serve(withSentry("manage-promoters", async (req: Request) => {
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

    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400, req);
    }
    const action = String(body.action || "");

    // ── reusable promoter library (organizer-scoped) ─────────────
    if (action === "library-list") {
      const { data: entries, error: libraryError } = await supabase
        .from("promoter_library_entries")
        .select("id, promoter_auth_id, display_name, preferred_code, customer_discount_bps, promoter_commission_bps, created_at, updated_at")
        .eq("organizer_auth_id", authId)
        .order("updated_at", { ascending: false });
      if (libraryError) {
        console.error("[manage-promoters] library list failed:", libraryError);
        return json({ error: "Could not load promoter library" }, 500, req);
      }

      const authIds = (entries || []).map((entry: any) => entry.promoter_auth_id);
      const usersByAuth = new Map<string, any>();
      if (authIds.length > 0) {
        const { data: users } = await supabase
          .from("users")
          .select("auth_id, username, first_name, last_name, avatar_id(url)")
          .in("auth_id", authIds);
        for (const user of users || []) usersByAuth.set(user.auth_id, user);
      }

      return json({
        ok: true,
        entries: (entries || []).map((entry: any) => {
          const user = usersByAuth.get(entry.promoter_auth_id);
          const avatarRaw = user?.avatar_id;
          return {
            id: entry.id,
            promoterAuthId: entry.promoter_auth_id,
            username: user?.username ?? null,
            displayName:
              entry.display_name ||
              [user?.first_name, user?.last_name].filter(Boolean).join(" ") ||
              user?.username ||
              "Promoter",
            avatarUrl:
              (Array.isArray(avatarRaw) ? avatarRaw[0]?.url : avatarRaw?.url) ??
              null,
            preferredCode: entry.preferred_code,
            customerDiscountBps: entry.customer_discount_bps,
            promoterCommissionBps: entry.promoter_commission_bps,
            createdAt: entry.created_at,
            updatedAt: entry.updated_at,
          };
        }),
      }, 200, req);
    }

    if (action === "library-save") {
      const username =
        typeof body.username === "string"
          ? body.username.trim().toLowerCase().replace(/^@/, "")
          : "";
      let promoterAuthId =
        typeof body.promoter_auth_id === "string"
          ? body.promoter_auth_id.trim()
          : "";
      let displayName =
        typeof body.display_name === "string" ? body.display_name.trim() : "";

      // Resolve by username or by auth id, but always through a users row.
      // A raw promoter_auth_id from the client is never written unchecked.
      if (username || promoterAuthId) {
        const { data: target } = await supabase
          .from("users")
          .select("auth_id, username, first_name, last_name")
          .eq(username ? "username" : "auth_id", username || promoterAuthId)
          .maybeSingle();
        if (!target?.auth_id) {
          return json(
            { error: username ? `No user @${username}` : "No such user" },
            404,
            req,
          );
        }
        promoterAuthId = target.auth_id;
        if (!displayName) {
          displayName =
            [target.first_name, target.last_name].filter(Boolean).join(" ").trim() ||
            target.username ||
            "Promoter";
        }
      }

      if (!promoterAuthId) {
        return json({ error: "username or promoter_auth_id required" }, 400, req);
      }

      const preferredCode =
        typeof body.preferred_code === "string" &&
        body.preferred_code.trim().length > 0
          ? body.preferred_code.trim()
          : null;
      if (preferredCode && !CODE_RE.test(preferredCode)) {
        return json(
          { error: "preferred_code must be 2–32 letters, numbers, - or _" },
          400,
          req,
        );
      }

      const customerDiscountBps = Number(body.customer_discount_bps ?? 0);
      const promoterCommissionBps = Number(body.promoter_commission_bps ?? 0);
      for (const [name, value] of [
        ["customer_discount_bps", customerDiscountBps],
        ["promoter_commission_bps", promoterCommissionBps],
      ] as const) {
        if (!Number.isInteger(value) || value < 0 || value > 10000) {
          return json({ error: `${name} must be an integer 0–10000` }, 400, req);
        }
      }

      const { data: saved, error: saveError } = await supabase
        .from("promoter_library_entries")
        .upsert(
          {
            organizer_auth_id: authId,
            promoter_auth_id: promoterAuthId,
            display_name: (displayName || "Promoter").slice(0, 80),
            preferred_code: preferredCode,
            customer_discount_bps: customerDiscountBps,
            promoter_commission_bps: promoterCommissionBps,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "organizer_auth_id,promoter_auth_id" },
        )
        .select("id")
        .single();
      if (saveError || !saved) {
        console.error("[manage-promoters] library save failed:", saveError);
        return json({ error: "Could not save promoter" }, 500, req);
      }
      return json({ ok: true, id: saved.id }, 200, req);
    }

    if (action === "library-remove") {
      const libraryId = String(body.library_id || "");
      if (!libraryId) return json({ error: "library_id required" }, 400, req);
      const { error: removeLibraryError } = await supabase
        .from("promoter_library_entries")
        .delete()
        .eq("id", libraryId)
        .eq("organizer_auth_id", authId);
      if (removeLibraryError) {
        return json({ error: "Could not remove saved promoter" }, 500, req);
      }
      return json({ ok: true }, 200, req);
    }

    // ── Resolve the event + permission gate ─────────────────────
    // list/add/leaderboard carry event_id; update/remove carry
    // promoter_id (event derived from the row).
    let eventId: number | null = null;
    let promoter: PromoterRow | null = null;

    const PROMOTER_SELECT =
      "id, event_id, user_id, display_name, code, rev_share_bps, customer_discount_bps, promoter_commission_bps, status, created_at";

    if (action === "update" || action === "remove") {
      const promoterId = String(body.promoter_id || "");
      if (!promoterId) return json({ error: "promoter_id required" }, 400, req);
      const { data } = await supabase
        .from("event_promoters")
        .select(PROMOTER_SELECT)
        .eq("id", promoterId)
        .maybeSingle();
      if (!data) return json({ error: "Promoter not found" }, 404, req);
      promoter = data as PromoterRow;
      eventId = promoter.event_id;
    } else {
      eventId = Number(body.event_id);
      if (!Number.isFinite(eventId) || eventId <= 0) {
        return json({ error: "event_id required" }, 400, req);
      }
    }

    const callerRole = await callerRoleForEvent(supabase, eventId!, authId);
    if (!callerRole) {
      return json({ error: "Not authorized to manage promoters" }, 403, req);
    }

    // ── list ────────────────────────────────────────────────────
    if (action === "list") {
      const { data: promoters } = await supabase
        .from("event_promoters")
        .select(PROMOTER_SELECT)
        .eq("event_id", eventId)
        .neq("status", "removed")
        .order("created_at", { ascending: true });

      const rows = (promoters || []) as PromoterRow[];
      const promoterIds = rows.map((p) => p.id);

      // Linked-account metadata (one query)
      const linkedIds = rows.map((p) => p.user_id).filter(Boolean) as string[];
      const userByAuthId = new Map<string, any>();
      if (linkedIds.length > 0) {
        const { data: userRows } = await supabase
          .from("users")
          .select("auth_id, username, first_name, last_name, avatar_id(url)")
          .in("auth_id", linkedIds);
        for (const u of userRows || []) userByAuthId.set(u.auth_id, u);
      }

      // Attribution stats: attributed orders + gross (organizer-side
      // subtotal of paid-ish orders) in one query.
      const orderStats = new Map<
        string,
        { orders: number; grossCents: number }
      >();
      if (promoterIds.length > 0) {
        const { data: attrs } = await supabase
          .from("promoter_attributions")
          .select("promoter_id, orders(status, subtotal_cents)")
          .in("promoter_id", promoterIds);
        for (const a of attrs || []) {
          const orderRaw = (a as any).orders;
          const order = Array.isArray(orderRaw) ? orderRaw[0] : orderRaw;
          if (!order) continue;
          const counted = [
            "paid",
            "refunded",
            "partially_refunded",
          ].includes(String(order.status));
          if (!counted) continue;
          const prev = orderStats.get(a.promoter_id) || {
            orders: 0,
            grossCents: 0,
          };
          prev.orders += 1;
          prev.grossCents += Number(order.subtotal_cents) || 0;
          orderStats.set(a.promoter_id, prev);
        }
      }

      // Ledger stats: net earned (signed sum) in one query.
      const earnedByPromoter = new Map<string, number>();
      if (promoterIds.length > 0) {
        const { data: ledger } = await supabase
          .from("promoter_ledger_entries")
          .select("promoter_id, amount_cents")
          .in("promoter_id", promoterIds);
        for (const l of ledger || []) {
          earnedByPromoter.set(
            l.promoter_id,
            (earnedByPromoter.get(l.promoter_id) || 0) +
              (Number(l.amount_cents) || 0),
          );
        }
      }

      const out = rows.map((p) => {
        const u = p.user_id ? userByAuthId.get(p.user_id) : null;
        const avatarRaw = u?.avatar_id;
        const stats = orderStats.get(p.id) || { orders: 0, grossCents: 0 };
        return {
          id: p.id,
          eventId: p.event_id,
          userId: p.user_id,
          displayName: p.display_name,
          username: u?.username ?? null,
          avatarUrl:
            (Array.isArray(avatarRaw) ? avatarRaw[0]?.url : avatarRaw?.url) ??
            null,
          code: p.code,
          revShareBps: p.rev_share_bps,
          customerDiscountBps: p.customer_discount_bps,
          promoterCommissionBps: p.promoter_commission_bps,
          status: p.status,
          attributedOrders: stats.orders,
          grossCents: stats.grossCents,
          earnedCents: earnedByPromoter.get(p.id) || 0,
          createdAt: p.created_at,
        };
      });

      return json({ ok: true, promoters: out, callerRole }, 200, req);
    }

    // ── add ─────────────────────────────────────────────────────
    if (action === "add") {
      const customerDiscountBps = body.customer_discount_bps !== undefined
        ? Number(body.customer_discount_bps)
        : 0;
      const promoterCommissionBps = body.promoter_commission_bps !== undefined
        ? Number(body.promoter_commission_bps)
        : Number(body.rev_share_bps);

      if (
        !Number.isInteger(customerDiscountBps) ||
        customerDiscountBps < 0 ||
        customerDiscountBps > 10000
      ) {
        return json(
          { error: "customer_discount_bps must be an integer 0–10000" },
          400,
          req,
        );
      }
      if (
        !Number.isInteger(promoterCommissionBps) ||
        promoterCommissionBps < 0 ||
        promoterCommissionBps > 10000
      ) {
        return json(
          { error: "promoter_commission_bps must be an integer 0–10000" },
          400,
          req,
        );
      }

      // Linked promoter (by @username) or external (name-only).
      const username =
        typeof body.username === "string"
          ? body.username.trim().toLowerCase().replace(/^@/, "")
          : "";
      let userId: string | null = null;
      let displayName =
        typeof body.display_name === "string" ? body.display_name.trim() : "";

      if (username) {
        const { data: recipient } = await supabase
          .from("users")
          .select("auth_id, username, first_name, last_name")
          .eq("username", username)
          .maybeSingle();
        if (!recipient?.auth_id) {
          return json({ error: `No user @${username}` }, 404, req);
        }
        userId = recipient.auth_id;
        if (!displayName) {
          displayName =
            [recipient.first_name, recipient.last_name]
              .filter(Boolean)
              .join(" ")
              .trim() ||
            recipient.username ||
            `@${username}`;
        }
        // One active promoter row per linked user per event.
        const { data: existing } = await supabase
          .from("event_promoters")
          .select("id")
          .eq("event_id", eventId)
          .eq("user_id", userId)
          .neq("status", "removed")
          .maybeSingle();
        if (existing) {
          return json(
            { error: "This user is already a promoter for this event" },
            409,
            req,
          );
        }
      }

      if (!displayName) {
        return json(
          { error: "display_name or username required" },
          400,
          req,
        );
      }
      if (displayName.length > 80) displayName = displayName.slice(0, 80);

      // Name-only promoter: the host may give an address for the invite. It
      // is used for this one send and not stored (event_promoters has no
      // private column for it). Ignored for a linked promoter, whose address
      // always comes from their account. The address is never looked up, so
      // the response can't reveal whether it belongs to a DVNT account.
      let inviteEmailTo = "";
      if (!userId && body.invite_email !== undefined && body.invite_email !== null) {
        const raw = typeof body.invite_email === "string" ? body.invite_email.trim() : null;
        if (raw === null || (raw && (raw.length > INVITE_EMAIL_MAX || !INVITE_EMAIL_RE.test(raw)))) {
          return json({ error: "Enter a valid email address" }, 400, req);
        }
        inviteEmailTo = raw;
      }
      if (inviteEmailTo) {
        // Checked before the insert so a refused send leaves nothing behind.
        // A failed check reads as "not allowed": fail closed.
        const { data: allowed, error: limitError } = await supabase.rpc("check_rate_limit", {
          p_user_id: authId,
          p_action: INVITE_EMAIL_ACTION,
          p_room_id: null,
          p_max_attempts: INVITE_EMAIL_LIMIT,
          p_window_seconds: INVITE_EMAIL_WINDOW_SECONDS,
        });
        if (limitError) console.error("[manage-promoters] invite rate check failed:", limitError);
        if (allowed !== true) {
          return json(
            { error: "Too many invite emails. Add them without an email or try again in an hour." },
            429,
            req,
          );
        }
      }

      // Code: caller-supplied (validated) or generated. Retry on the
      // per-event uniq index for generated codes.
      const suppliedCode =
        typeof body.code === "string"
          ? body.code.trim()
          : "";
      if (suppliedCode && !CODE_RE.test(suppliedCode)) {
        return json(
          { error: "Code must be 2–32 letters, numbers, - or _" },
          400,
          req,
        );
      }

      let inserted: PromoterRow | null = null;
      let lastError: any = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const code = suppliedCode || generateCode();
        const { data, error } = await supabase
          .from("event_promoters")
          .insert({
            event_id: eventId,
            user_id: userId,
            display_name: displayName,
            code,
            rev_share_bps: promoterCommissionBps,
            customer_discount_bps: customerDiscountBps,
            promoter_commission_bps: promoterCommissionBps,
            status: "active",
          })
          .select(PROMOTER_SELECT)
          .single();
        if (!error && data) {
          inserted = data as PromoterRow;
          break;
        }
        lastError = error;
        if (error?.code === "23505") {
          if (suppliedCode) {
            return json(
              { error: "That code is already in use for this event" },
              409,
              req,
            );
          }
          continue; // regenerate and retry
        }
        break;
      }
      if (!inserted) {
        console.error("[manage-promoters] insert failed:", lastError);
        return json({ error: "Could not add promoter" }, 500, req);
      }

      // Insert-only: ON CONFLICT (organizer_auth_id, promoter_auth_id) DO
      // NOTHING. An existing library entry holds the host's saved code and
      // rates; adding the promoter to one event must not overwrite them.
      // Edits to a saved entry go through library-save.
      if (userId && body.save_to_library !== false) {
        const { error: librarySaveError } = await supabase
          .from("promoter_library_entries")
          .upsert(
            {
              organizer_auth_id: authId,
              promoter_auth_id: userId,
              display_name: displayName,
              preferred_code: suppliedCode || null,
              customer_discount_bps: customerDiscountBps,
              promoter_commission_bps: promoterCommissionBps,
              updated_at: new Date().toISOString(),
            },
            {
              onConflict: "organizer_auth_id,promoter_auth_id",
              ignoreDuplicates: true,
            },
          );
        if (librarySaveError) {
          console.warn("[manage-promoters] library autosave failed (non-fatal):", librarySaveError);
        }
      }

      // Linked promoter → they've been added to the event; tell them.
      // The event_promoters row is the truth; this is the courtesy copy.
      // A name-only promoter has no account and so no address to mail.
      let inviteEmail: InviteEmailStatus = "no_account";
      if (!userId && inviteEmailTo) {
        const { error: recordError } = await supabase.rpc("record_rate_limit", {
          p_user_id: authId,
          p_action: INVITE_EMAIL_ACTION,
          p_room_id: null,
        });
        if (recordError) console.error("[manage-promoters] invite rate record failed:", recordError);
        const { data: ev } = await supabase
          .from("events")
          .select("title")
          .eq("id", eventId)
          .maybeSingle();
        inviteEmail = await deliverPromoterInvite(supabase, inviteEmailTo, {
          actorAuthId: authId,
          eventId: eventId!,
          eventTitle: ev?.title ?? null,
          code: inserted.code,
        });
        if (inviteEmail !== "sent") {
          console.warn(`[manage-promoters] invite email not sent for promoter ${inserted.id}: ${inviteEmail}`);
        }
      }
      if (userId) {
        const { data: ev } = await supabase
          .from("events")
          .select("title")
          .eq("id", eventId)
          .maybeSingle();
        await notifyPromoterAdded(supabase, {
          recipientAuthId: userId,
          actorAuthId: authId,
          eventId: eventId!,
          eventTitle: ev?.title ?? null,
          promoterId: inserted.id,
          code: inserted.code,
        });
        inviteEmail = await sendPromoterInviteEmail(supabase, {
          recipientAuthId: userId,
          actorAuthId: authId,
          eventId: eventId!,
          eventTitle: ev?.title ?? null,
          code: inserted.code,
        });
        if (inviteEmail !== "sent") {
          console.warn(`[manage-promoters] invite email not sent for promoter ${inserted.id}: ${inviteEmail}`);
        }
      }

      return json(
        {
          ok: true,
          promoter: {
            id: inserted.id,
            eventId: inserted.event_id,
            userId: inserted.user_id,
            displayName: inserted.display_name,
            username: username || null,
            avatarUrl: null,
            code: inserted.code,
            revShareBps: inserted.rev_share_bps,
            customerDiscountBps: inserted.customer_discount_bps,
            promoterCommissionBps: inserted.promoter_commission_bps,
            status: inserted.status,
            attributedOrders: 0,
            grossCents: 0,
            earnedCents: 0,
            createdAt: inserted.created_at,
          },
          inviteEmail,
        },
        200,
        req,
      );
    }

    // ── update (bps / pause-resume / rename) ────────────────────
    if (action === "update") {
      const patch: Record<string, unknown> = {};
      if (body.rev_share_bps !== undefined) {
        const bps = Number(body.rev_share_bps);
        if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
          return json(
            { error: "rev_share_bps must be an integer 0–10000" },
            400,
            req,
          );
        }
        patch.rev_share_bps = bps;
        patch.promoter_commission_bps = bps;
      }
      if (body.customer_discount_bps !== undefined) {
        const bps = Number(body.customer_discount_bps);
        if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
          return json(
            { error: "customer_discount_bps must be an integer 0–10000" },
            400,
            req,
          );
        }
        patch.customer_discount_bps = bps;
      }
      if (body.promoter_commission_bps !== undefined) {
        const bps = Number(body.promoter_commission_bps);
        if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
          return json(
            { error: "promoter_commission_bps must be an integer 0–10000" },
            400,
            req,
          );
        }
        patch.promoter_commission_bps = bps;
        patch.rev_share_bps = bps; // keep legacy column in sync
      }
      if (body.status !== undefined) {
        const status = String(body.status);
        if (!VALID_UPDATE_STATUSES.has(status)) {
          return json({ error: "status must be active or paused" }, 400, req);
        }
        patch.status = status;
      }
      if (body.display_name !== undefined) {
        const name = String(body.display_name).trim().slice(0, 80);
        if (!name) return json({ error: "display_name empty" }, 400, req);
        patch.display_name = name;
      }
      if (Object.keys(patch).length === 0) {
        return json({ error: "Nothing to update" }, 400, req);
      }
      if (promoter!.status === "removed") {
        return json({ error: "Promoter was removed" }, 409, req);
      }

      const { error: updateError } = await supabase
        .from("event_promoters")
        .update(patch)
        .eq("id", promoter!.id);
      if (updateError) {
        console.error("[manage-promoters] update failed:", updateError);
        return json({ error: "Could not update promoter" }, 500, req);
      }
      return json({ ok: true }, 200, req);
    }

    // ── remove (soft — history + ledger survive) ────────────────
    if (action === "remove") {
      const { error: removeError } = await supabase
        .from("event_promoters")
        .update({ status: "removed" })
        .eq("id", promoter!.id);
      if (removeError) {
        console.error("[manage-promoters] remove failed:", removeError);
        return json({ error: "Could not remove promoter" }, 500, req);
      }
      return json({ ok: true }, 200, req);
    }

    // ── leaderboard — ranked by NET ledger earnings ─────────────
    // Single ledger query; ranking matches the ledger exactly.
    if (action === "leaderboard") {
      const { data: ledger } = await supabase
        .from("promoter_ledger_entries")
        .select("promoter_id, amount_cents")
        .eq("event_id", eventId);

      const netByPromoter = new Map<string, number>();
      for (const l of ledger || []) {
        netByPromoter.set(
          l.promoter_id,
          (netByPromoter.get(l.promoter_id) || 0) +
            (Number(l.amount_cents) || 0),
        );
      }
      if (netByPromoter.size === 0) {
        return json({ ok: true, leaderboard: [] }, 200, req);
      }

      const { data: promoterRows } = await supabase
        .from("event_promoters")
        .select("id, display_name, code, status, user_id")
        .in("id", Array.from(netByPromoter.keys()));
      const rowById = new Map<string, any>();
      for (const p of promoterRows || []) rowById.set(p.id, p);

      const leaderboard = Array.from(netByPromoter.entries())
        .map(([promoterId, earnedCents]) => {
          const p = rowById.get(promoterId);
          return {
            promoterId,
            displayName: p?.display_name ?? "Promoter",
            code: p?.code ?? "",
            status: p?.status ?? "active",
            earnedCents,
          };
        })
        .sort((a, b) => b.earnedCents - a.earnedCents);

      return json({ ok: true, leaderboard }, 200, req);
    }

    return json({ error: "Unknown action" }, 400, req);
  } catch (err: any) {
    console.error("[manage-promoters] Unexpected:", err);
    return json({ error: err.message || "Internal error" }, 500, req);
  }
}));
