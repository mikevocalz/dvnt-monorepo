/**
 * Edge Function: rsvp-issue-guest
 *
 * Issues free-RSVP ticket(s) to a GUEST (no account) after rsvp-verify confirmed
 * their contact. Validates the HMAC grant from rsvp-verify (so issuance can't be
 * driven without a verified email), then calls issue_guest_rsvp_tickets (capacity
 * + per-guest cap serialized in SQL) and emails the ticket links.
 *
 *   POST { grant, event_id, quantity?, guest_name?, attendee_names?[],
 *          username?, full_name?, phone? }
 *   -> { ok, order_id, count, tickets: [{ guest_lookup_token, order_index, ... }] }
 *
 * username/full_name/phone: all three or none. With them the guest gets a
 * restricted profile for the grant's email (_shared/checkout-profile.ts).
 *
 * Deno env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
 *           RESEND_FROM_EMAIL, TICKET_HMAC_SECRET, PUBLIC_SITE_URL.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import {
  sendResendEmail,
  ticketConfirmation,
} from "../_shared/send-resend-email.ts";
import { isSneakyLynkEvent } from "../_shared/event-access.ts";
import { isSalesClosed } from "../_shared/sales-cutoff.ts";
import { unwrapWebTicketContactRequest, isWebTicketContactRequest, parseCheckoutProfileFields, parseWebGuestTicketContact } from "../_shared/checkout-profile-fields.ts";
import { provisionCheckoutProfile } from "../_shared/checkout-profile.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// I6: fail CLOSED — no hardcoded fallback secret. A public default would let
// anyone forge grants and mint tickets. Unset env = reject every request.
// RSVP_GRANT_SECRET is dedicated to this grant so rotating it never touches
// the QR-signing key that hmac-qr shares with TICKET_HMAC_SECRET.
const GRANT_SECRET = Deno.env.get("RSVP_GRANT_SECRET") ||
  Deno.env.get("TICKET_HMAC_SECRET") || "";
const SITE_URL = (Deno.env.get("PUBLIC_SITE_URL") || "https://dvntapp.live").replace(/\/$/, "");

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
function err(code: string, message: string, status = 200): Response {
  return json({ ok: false, error: { code, message } }, status);
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
function bytesToB64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(GRANT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return bytesToB64url(new Uint8Array(sig));
}
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function verifyGrant(
  grant: string,
): Promise<{ event_id: number; destination: string; exp: number } | null> {
  const dot = grant.lastIndexOf(".");
  if (dot < 0) return null;
  const body = grant.slice(0, dot);
  const sig = grant.slice(dot + 1);
  if (!timingSafeEqual(await hmac(body), sig)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(body)));
    if (typeof payload?.exp !== "number" || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!GRANT_SECRET) {
    console.error(
      "[rsvp-issue-guest] RSVP_GRANT_SECRET/TICKET_HMAC_SECRET not set — rejecting request",
    );
    return err("misconfigured", "Server misconfigured.", 500);
  }
  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );
    const body = unwrapWebTicketContactRequest(await req.json().catch(() => ({})));
    if (body.action === "contact_capability") {
      const { error } = await supabase.from("web_ticket_order_contacts").select("order_id").limit(0);
      if (error) return err("checkout_unavailable", "Ticket checkout is updating. Please retry.", 503);
      return json({ ok: true, webTicketContactVersion: 1 });
    }
    const eventId = Number(body.event_id);
    const quantity = Math.max(1, Math.min(10, Number(body.quantity) || 1));
    const guestName = body.guest_name ? String(body.guest_name) : null;
    const attendeeNames: string[] | null = Array.isArray(body.attendee_names)
      ? body.attendee_names.map((n: unknown) => (n == null ? "" : String(n)))
      : null;

    const grantRaw = String(body.grant || "");
    const grant = await verifyGrant(grantRaw);
    if (!grant) return err("invalid_grant", "Verification expired. Confirm your email again.", 401);
    if (grant.event_id !== eventId)
      return err("grant_mismatch", "Verification doesn't match this event.", 401);
    // The email is the one the grant proved, never a body field.
    const webContact = isWebTicketContactRequest(body.checkout_contact_version, req.headers.get("origin"), Deno.env.get("DVNT_REQUIRE_WEB_TICKET_CONTACT") === "true") ||
        Object.prototype.hasOwnProperty.call(body, "guest_username")
      ? parseWebGuestTicketContact({ email: grant.destination, username: body.guest_username, phone: body.guest_phone }) : null;
    if (webContact && !webContact.ok) return err(webContact.code, webContact.message, 400);
    const profile = webContact ? { ok: true as const, fields: null }
      : parseCheckoutProfileFields({ ...body, guest_email: grant.destination });
    if (!profile.ok) return err(profile.code, profile.message);

    // Idempotency: the grant's hash is the order's dedupe key — a
    // double-tap Confirm or a retried request with the same grant returns
    // the SAME order's tickets instead of minting a second set.
    const grantHashBuf = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(grantRaw),
    );
    const idempotencyKey = "rsvp:" + [...new Uint8Array(grantHashBuf)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    // RSVP cutoff: 30 min before event end — Tap to Pay is the only
    // exception after that. The event row is also reused for the email below.
    const { data: ev } = await supabase
      .from("events")
      .select("title, date, location, flyer_image_url, dominant_color, end_date, start_date, location_type, lynk_room_id")
      .eq("id", eventId)
      .single();
    if (ev && isSneakyLynkEvent(ev)) return err("sign_in_required", "Sign in to get tickets for this Sneaky Lynk.", 401);
    if (isSalesClosed(ev)) return err("sales_closed", "Ticket sales have ended for this event.");

    const { data, error } = await supabase.rpc(
      webContact ? "issue_guest_rsvp_with_contact" : "issue_guest_rsvp_tickets", {
      ...(webContact ? { p_guest_username: webContact.username, p_guest_phone: webContact.phone } : {}),
      p_event_id: eventId,
      p_guest_email: grant.destination,
      p_guest_name: guestName,
      p_attendee_names: attendeeNames,
      p_quantity: quantity,
      p_idempotency_key: idempotencyKey,
    });
    if (error) {
      console.error("[rsvp-issue-guest] rpc error:", error);
      return err("internal_error", "Could not issue your RSVP.", 500);
    }
    const result = typeof data === "string" ? JSON.parse(data) : data;
    if (result?.error) return err(result.error, "Couldn't RSVP: " + result.error);
    // Idempotent replay (same grant re-submitted): return the existing
    // tickets but do NOT re-send the email — issuance emails are once.
    const isIdempotentReplay = result?.idempotent === true;

    // Email the ticket(s) — one delivery, each with its own no-login view link.
    const tickets: {
      guest_lookup_token: string;
      order_index: number;
      order_count: number;
      attendee_name: string | null;
    }[] = result.tickets || [];
    const evTitle = ev?.title ?? "your event";
    const dateLine = ev?.date
      ? new Date(ev.date).toLocaleString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : null;

    const created = !isIdempotentReplay && profile.fields
      ? await provisionCheckoutProfile(supabase, profile.fields, "[rsvp-issue-guest]")
      : null;

    if (!isIdempotentReplay) await sendResendEmail({
      to: grant.destination,
      ...ticketConfirmation({
        eventTitle: evTitle,
        flyerUrl: ev?.flyer_image_url ?? null,
        dominantColor: ev?.dominant_color ?? null,
        dateLine,
        location: ev?.location ?? null,
        toEmail: grant.destination,
        guestNudge: true,
        profileUsername: created?.status === "created" ? created.username : null,
        greeting: `Your RSVP for ${evTitle} is confirmed. Open your ticket${
          tickets.length > 1 ? "s" : ""
        } below — each has its own QR for the door.`,
        tickets: tickets.map((t) => ({
          tier: "free",
          lookupUrl: `${SITE_URL}/public/tickets/guest/${t.guest_lookup_token}`,
          note: t.attendee_name,
        })),
      }),
    });

    return json({
      ok: true,
      ...(webContact ? { webTicketContactVersion: 1 } : {}),
      order_id: result.order_id,
      count: result.count,
      tickets,
    });
  } catch (e) {
    console.error("[rsvp-issue-guest]", e);
    return err("internal_error", "Unexpected server error.", 500);
  }
});
