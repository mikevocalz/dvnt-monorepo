import { prepareSettlementCheckout, settlementStripeParams, settlementProviderObject, finalizeSettlementCheckout, SettlementCheckoutError, legacyCheckoutIdempotencyKey, legacyCheckoutAlreadySaved, claimLegacyCheckoutAttempt, completeLegacyCheckoutAttempt } from "../_shared/settlement-checkout.ts";
import { canAccessEvent } from "../_shared/event-access.ts";
/**
 * Ticket Checkout Edge Function
 *
 * POST /ticket-checkout
 * Body:
 *   Authenticated:
 *     { event_id, ticket_type_id, quantity, promo_code? }
 *   Guest:
 *     { event_id, ticket_type_id, quantity, promo_code?,
 *       guest_email, guest_name?, username?, full_name?, phone? }
 *
 * username/full_name/phone: all three or none. With them, a guest buyer gets
 * a restricted profile once the ticket is issued (_shared/checkout-profile.ts).
 *
 * Creates a Stripe Checkout Session with:
 *   - Destination charge to the connected organizer account
 *   - application_fee_amount = 5% + $1 per ticket (DVNT platform fee)
 *   - Deep link success/cancel URLs
 *
 * Guest path: when no Better Auth session is present BUT a valid
 * `guest_email` is supplied, the request is accepted as a guest
 * checkout. The ticket row stores the email (no user_id) and the
 * webhook emails a QR + magic-link to the buyer via Resend.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { readCheckoutReplay, CHECKOUT_REPLAY_UNAVAILABLE } from "../_shared/checkout-replay.ts";
import { computeFeesWithMode } from "../_shared/fee-calculator.ts";
import {
  enforceTierVisibility,
  TIER_VISIBILITY_MESSAGES,
} from "../_shared/tier-visibility.ts";
import {
  qualifiesForAsyncSettlement,
  asyncSettlementHoldExpiresAt,
} from "../_shared/async-settlement.ts";
import { verifySession } from "../_shared/verify-session.ts";
import { createSignedQrPayload } from "../_shared/hmac-qr.ts";
import {
  validateAndApplyPromo,
  incrementPromoUsage,
} from "../_shared/apply-promo-code.ts";
import {
  resolveAccountPromoterCode,
  validateAndApplyPromoterCode,
} from "../_shared/apply-promoter-code.ts";
import { maybeFireCapacityAlerts } from "../_shared/capacity-alerts.ts";
import { deliverTicketBundleEmail } from "../_shared/ticket-email-delivery.ts";
import {
  parseCheckoutProfileFields,
  type CheckoutProfileFields,
} from "../_shared/checkout-profile-fields.ts";
import {
  provisionCheckoutProfile,
  recordCheckoutProfileIntake,
} from "../_shared/checkout-profile.ts";
import { requireMemberPhone, requireWebMemberTicketContact } from "../_shared/member-phone.ts";
import { unwrapWebTicketContactRequest, isWebTicketContactRequest } from "../_shared/checkout-profile-fields.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";
import { checkoutTicketLines } from "../_shared/checkout-line-items.ts";
import { withSentry } from "../_shared/sentry.ts";
import { isSalesClosed } from "../_shared/sales-cutoff.ts";
import { tierSaleAvailabilityError } from "../_shared/tier-sale-availability.ts";

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const APP_SCHEME = "dvnt";

if (!STRIPE_SECRET_KEY) {
  console.error(
    "[ticket-checkout] FATAL: STRIPE_SECRET_KEY env var is not set. Configure via: npx supabase secrets set STRIPE_SECRET_KEY=sk_...",
  );
}

async function stripeRequest(
  endpoint: string,
  body: Record<string, string>,
  idempotencyKey?: string,
): Promise<any> {
  const res = await fetch(`https://api.stripe.com/v1${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: new URLSearchParams(body).toString(),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data;
}

Deno.serve(withSentry("ticket-checkout", async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  if (!STRIPE_SECRET_KEY) {
    return new Response(
      JSON.stringify({
        error: "Stripe is not configured for this environment. Contact support.",
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        },
      },
    );
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
    });

    const requestBody: any = unwrapWebTicketContactRequest(await req.json());
    if (requestBody.action === "contact_capability") {
      return new Response(JSON.stringify({ webTicketContactVersion: 1 }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }
    const {
      event_id,
      ticket_type_id,
      quantity = 1,
      promo_code,
      promoter_code,
      unlock_code,
      guest_email,
      guest_name,
      idempotency_key,
    } = requestBody;

    // ── Promoter attribution code (WS-4 / Phase 2) ─────────────
    // Arrives from a tracked share link (?ref=CODE) or manual entry.
    // A valid promoter code now BOTH attributes the order AND gives the
    // buyer a customer discount. The discount is computed server-side and
    // locked on the order; the Stripe webhook records attribution + the
    // commission ledger entry when the order flips paid.
    const trimmedPromoterCode =
      typeof promoter_code === "string"
        ? promoter_code.trim().toUpperCase().slice(0, 32)
        : "";
    let validPromoterCode = /^[A-Z0-9_-]{2,32}$/.test(trimmedPromoterCode)
      ? trimmedPromoterCode
      : "";

    // ── Session auth — required UNLESS guest_email is provided ──
    const user_id = await verifySession(supabase, req);
    if (!validPromoterCode && user_id) {
      validPromoterCode =
        (await resolveAccountPromoterCode(
          supabase,
          Number(event_id),
          user_id,
        )) ?? "";
    }
    const trimmedGuestEmail =
      typeof guest_email === "string" ? guest_email.trim().toLowerCase() : "";
    const trimmedGuestName =
      typeof guest_name === "string" ? guest_name.trim() : "";

    // Input caps: stop oversized payloads BEFORE hitting the DB or Stripe.
    // RFC 5321 caps the full email path at 254 chars; names get 120.
    if (trimmedGuestEmail.length > 254 || trimmedGuestName.length > 120) {
      return new Response(
        JSON.stringify({ error: "Input too long" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedGuestEmail);
    const isGuest = !user_id && !!trimmedGuestEmail && isValidEmail;
    const webContact = isWebTicketContactRequest(requestBody.checkout_contact_version, req.headers.get("origin"), Deno.env.get("DVNT_REQUIRE_WEB_TICKET_CONTACT") === "true");
    if (isGuest && webContact) {
      return new Response(JSON.stringify({
        error: "Use guest checkout to add your ticket contact details.", code: "use_guest_checkout",
      }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    // Profile fields only matter for guests: a signed-in buyer already has
    // the account, so whatever a client sends for them is ignored.
    let profileFields: CheckoutProfileFields | null = null;
    if (isGuest) {
      const profile = parseCheckoutProfileFields(requestBody);
      if (!profile.ok) {
        return new Response(
          JSON.stringify({ error: profile.message, code: profile.code }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      profileFields = profile.fields;
    }
    // Idempotency: one key per checkout attempt — double-tap/retry returns
    // the SAME order+tickets instead of minting a duplicate set.
    const idemKey =
      typeof idempotency_key === "string" &&
      idempotency_key.length <= 128 &&
      /^[A-Za-z0-9:_-]+$/.test(idempotency_key)
        ? idempotency_key
        : null;

    if (!user_id && !isGuest) {
      return new Response(
        JSON.stringify({
          error: trimmedGuestEmail
            ? "Invalid guest email address"
            : "Unauthorized — sign in or provide a guest email",
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    }

    if (!event_id || !ticket_type_id) {
      return new Response(
        JSON.stringify({ error: "Missing required fields" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
      return new Response(JSON.stringify({ error: "Invalid quantity" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (webContact && user_id) {
      const memberPhone = await requireWebMemberTicketContact(supabase, user_id, requestBody.phone, "[ticket-checkout]");
      if (!memberPhone.ok) {
        return new Response(JSON.stringify({ error: memberPhone.message, code: memberPhone.code }), {
          status: memberPhone.status, headers: { "Content-Type": "application/json" },
        });
      }
    }

    // Replay is allowed before caps/cutoff, but only for this buyer's exact
    // completed free purchase. An attempt key is never authentication.
    const replayRequest = {
      idempotencyKey: idemKey || "", eventId: Number(event_id),
      ticketTypeId: ticket_type_id, quantity, userId: user_id,
      guestEmail: isGuest ? trimmedGuestEmail : null,
    };
    if (idemKey) {
      const replay = await readCheckoutReplay(supabase, replayRequest);
      if (replay) {
        return new Response(JSON.stringify({ ...replay.body, ...(webContact && replay.status === 200 ? { webTicketContactVersion: 1 } : {}) }), {
          status: replay.status, headers: { "Content-Type": "application/json" },
        });
      }
    }

    // No verified-admission check here. Buying a ticket is open to unverified
    // and guest buyers (checklist A01/A03); the adult gate sits on what the
    // ticket is used for (joining a Lynk room, posting), not on the purchase.
    // Signed-in buyers still need a phone on file before inventory moves.
    // Guest checkout keeps its own identity rules.
    if (user_id && !webContact) {
      const memberPhone = await requireMemberPhone(
        supabase, user_id, requestBody?.phone, "[ticket-checkout]",
      );
      if (!memberPhone.ok) {
        return new Response(
          JSON.stringify({ error: memberPhone.message, code: memberPhone.code }),
          { status: memberPhone.status, headers: { "Content-Type": "application/json" } },
        );
      }
    }

    const buyerKey = user_id || `guest:${trimmedGuestEmail}`;

    // Rate-limit ticket holds by buyer. A single buyer starting more
    // than 5 checkouts in 10 minutes is almost certainly scripted —
    // each attempt creates a 10-min ticket_hold that blocks inventory
    // from real buyers until it expires.
    const rl = checkRateLimit(buyerKey, "ticket-checkout", {
      maxRequests: 5,
      windowMs: 10 * 60_000,
    });
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({
          error: `Too many checkout attempts. Try again in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    }

    if (!await canAccessEvent(supabase, Number(event_id), user_id, { memberOnlyLynkCheckout: true })) {
      return new Response(JSON.stringify({ error: "Event not found or invitation required" }), {
        status: 404, headers: { "Content-Type": "application/json" },
      });
    }

    // Sales cutoff: card-not-present sales stop 30 min before event end —
    // Tap to Pay is the only exception after that.
    const { data: cutoffEvent } = await supabase
      .from("events")
      .select("end_date, start_date")
      .eq("id", Number(event_id))
      .maybeSingle();
    if (isSalesClosed(cutoffEvent)) {
      return new Response(
        JSON.stringify({ error: "Ticket sales have ended for this event." }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // Fetch ticket type (scoped to event to prevent cross-event manipulation)
    const { data: ticketType, error: ttError } = await supabase
      .from("ticket_types")
      .select("*")
      .eq("id", ticket_type_id)
      .eq("event_id", parseInt(event_id))
      .single();

    if (ttError || !ticketType) {
      return new Response(
        JSON.stringify({ error: "Ticket type not found for this event" }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    // ── Tier visibility guard (mirror of cart_create_hold v3) ──
    // This rail inserts ticket_holds directly, bypassing the RPC's
    // hidden/locked enforcement — so enforce it here. Never echo the code.
    const visibilityError = await enforceTierVisibility(
      supabase,
      ticketType,
      unlock_code,
    );
    if (visibilityError) {
      return new Response(
        JSON.stringify({
          error: TIER_VISIBILITY_MESSAGES[visibilityError],
          code: visibilityError,
        }),
        {
          status: visibilityError === "tier_hidden" ? 404 : 403,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    if (ticketType.max_per_order > 0 && quantity > ticketType.max_per_order) {
      return new Response(JSON.stringify({ error: `Limit ${ticketType.max_per_order} per order for this ticket.`, code: "order_limit" }), {
        status: 400, headers: { "Content-Type": "application/json" },
      });
    }

    // Apply the same sale policy before paid checkout AND free/promo issuance.
    // Visibility runs first so hidden tiers do not disclose their sale state.
    const saleError = tierSaleAvailabilityError(ticketType);
    if (saleError) {
      return new Response(JSON.stringify(saleError), {
        status: 400, headers: { "Content-Type": "application/json" },
      });
    }

    // Check availability (including active holds from other checkouts)
    const remaining =
      (ticketType.quantity_total ?? Infinity) - (ticketType.quantity_sold || 0);

    // The atomic allocator counts active holds. A preliminary subtraction here
    // would incorrectly reject retries that already own the last reservation.
    if (quantity > remaining) {
      return new Response(
        JSON.stringify({ error: "Not enough tickets available" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // Check max per user (including already-owned tickets).
    // For guests we count by email; for users we count by user_id.
    const maxPerUser = ticketType.max_per_user || 4;
    let ownedQuery = supabase
      .from("tickets")
      .select("*", { count: "exact", head: true })
      .eq("ticket_type_id", ticket_type_id)
      .in("status", ["active", "scanned", "transfer_pending"]);
    ownedQuery = isGuest
      ? ownedQuery.eq("guest_email", trimmedGuestEmail)
      : ownedQuery.eq("user_id", user_id as string);
    const { count: ownedCount, error: ownedError } = await ownedQuery;
    if (ownedError) throw ownedError;

    if ((ownedCount || 0) + quantity > maxPerUser) {
      const ticketsRemaining = maxPerUser - (ownedCount || 0);
      return new Response(
        JSON.stringify({
          error:
            ticketsRemaining <= 0
              ? `Already at the maximum ${maxPerUser} tickets for this email`
              : `You can only buy ${ticketsRemaining} more (max ${maxPerUser} per person)`,
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // ── Promoter + promo code validation (before free/paid branching) ────
    const rawSubtotal = ticketType.price_cents * quantity;
    let promoResult: any = null;
    let promoterResult: any = null;
    let discountCents = 0;

    // Promoter discount is applied first; the post-promoter subtotal is the
    // commission basis and also the base for any additional promo code.
    if (validPromoterCode) {
      const { result, error: promoterErr } = await validateAndApplyPromoterCode(
        supabase,
        parseInt(event_id),
        validPromoterCode,
        rawSubtotal,
        quantity,
      );
      if (promoterErr) {
        return new Response(JSON.stringify({ error: promoterErr }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      promoterResult = result;
      discountCents += promoterResult?.discount_cents || 0;
    }

    const subtotalAfterPromoter = Math.max(0, rawSubtotal - discountCents);

    if (promo_code) {
      const { result, error: promoErr } = await validateAndApplyPromo(
        supabase,
        parseInt(event_id),
        promo_code,
        ticket_type_id,
        subtotalAfterPromoter,
      );
      if (promoErr) {
        return new Response(JSON.stringify({ error: promoErr }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      promoResult = result;
      discountCents += promoResult?.discount_cents || 0;
    }

    const effectiveSubtotal = Math.max(0, rawSubtotal - discountCents);

    // Free tickets (or fully discounted): issue directly without Stripe
    if (effectiveSubtotal === 0) {
      // Order, credentials, inventory and cap enforcement commit together.
      // A fresh purchase uses a fresh key; retries return only that order.
      const freeOrderInput = {
          user_id: isGuest ? null : user_id,
          guest_email: isGuest ? trimmedGuestEmail : null,
          type: "event_ticket",
          status: "paid",
          subtotal_cents: 0,
          total_cents: 0,
          event_id: parseInt(event_id),
          paid_at: new Date().toISOString(),
          quantity,
          ...(promoResult
            ? {
                promo_code_id: promoResult.promo_code_id,
                discount_cents: discountCents,
              }
            : {}),
          ...(promoterResult
            ? {
                promoter_policy_version: "v2_eligible_subtotal_after_discount",
                promoter_original_amount_cents: rawSubtotal,
                promoter_customer_discount_bps: promoterResult.customer_discount_bps,
                promoter_discount_amount_cents: promoterResult.discount_cents,
                promoter_discounted_amount_cents: promoterResult.discounted_amount_cents,
                promoter_code: promoterResult.code,
                promoter_commission_bps: promoterResult.promoter_commission_bps,
                promoter_commission_amount_cents: 0,
              }
            : {}),
          ...(idemKey ? { idempotency_key: idemKey } : {}),
        };
      const tickets = [];
      const eventIdInt = parseInt(event_id);
      for (let i = 0; i < quantity; i++) {
        const ticketUuid = crypto.randomUUID();
        const { qrToken, qrPayload } = await createSignedQrPayload(
          ticketUuid,
          eventIdInt,
        );
        tickets.push({
          id: ticketUuid,
          event_id: eventIdInt,
          ticket_type_id,
          user_id: isGuest ? null : user_id,
          guest_email: isGuest ? trimmedGuestEmail : null,
          guest_name: isGuest ? trimmedGuestName || null : null,
          guest_lookup_token: isGuest ? crypto.randomUUID() : null,
          status: "active",
          qr_token: qrToken,
          qr_payload: qrPayload,
          purchase_amount_cents: 0,
        });
      }

      const { data: freeResult, error: freeError } = await supabase.rpc("free_ticket_checkout_atomic", {
        p_ticket_type_id: ticket_type_id,
        p_ticket_rows: tickets,
        p_order: {
          ...freeOrderInput,
          expected_unit_price_cents: ticketType.price_cents,
          discount_cents: discountCents,
        },
      });
      if (freeError) throw freeError;
      if (!freeResult?.ok) {
        const message = freeResult?.error === "limit" || freeResult?.error === "buyer_limit"
          ? "You have reached the per-person limit for this ticket."
          : freeResult?.error === "order_limit"
            ? `Limit ${freeResult.limit} per order for this ticket.`
          : freeResult?.error === "idempotency_conflict"
            ? "This checkout attempt belongs to another selection. Start a new purchase."
            : "That selection is no longer available. Please refresh and try again.";
        return new Response(JSON.stringify({ error: message, code: freeResult?.error || "checkout_unavailable" }), {
          status: 409, headers: { "Content-Type": "application/json" },
        });
      }
      const freeOrder = freeResult.order;
      const issued = freeResult.tickets;
      if (freeResult.idempotent) {
        const replay = await readCheckoutReplay(supabase, replayRequest);
        return new Response(JSON.stringify({ ...(replay?.body ?? CHECKOUT_REPLAY_UNAVAILABLE), ...(webContact && replay?.status === 200 ? { webTicketContactVersion: 1 } : {}) }), {
          status: replay?.status ?? 409, headers: { "Content-Type": "application/json" },
        });
      }

      // Capacity milestone alerts (75 / 90 / 100 %) — idempotent
      await maybeFireCapacityAlerts(supabase, {
        eventId: parseInt(event_id),
        ticketTypeId: ticket_type_id,
      });

      // Increment promo usage if a promo was used
      if (promoResult) {
        await incrementPromoUsage(supabase, promoResult.promo_code_id);
      }

      // Promoter attribution for free orders — no Stripe webhook will
      // fire, so record it here. Earning is 0 (organizer nets $0 on a
      // free ticket) so no ledger entry is written; the attribution
      // still counts toward the promoter's order stats. Idempotent on
      // order_id inside the SECURITY DEFINER fn.
      if (freeOrder?.id && validPromoterCode) {
        try {
          await supabase.rpc("record_promoter_attribution", {
            p_order_id: freeOrder.id,
            p_code: validPromoterCode,
          });
        } catch (attrErr) {
          console.error(
            "[ticket-checkout] free-order promoter attribution failed:",
            attrErr,
          );
        }
      }

      if (freeOrder?.id) {
        // Guests have no account/My Tickets — the bundle email IS their
        // delivery. Authed free orders have no guest_email; the delivery
        // helper returns no_recipient and skips cleanly.
        if (isGuest) {
          const created = profileFields
            ? await provisionCheckoutProfile(supabase, profileFields, "[ticket-checkout]")
            : null;
          await deliverTicketBundleEmail(supabase, freeOrder.id, {
            kind: "fulfillment",
            logPrefix: "[ticket-checkout]",
            profileUsername: created?.status === "created" ? created.username : null,
          });
        }
      }

      return new Response(JSON.stringify({ tickets: issued, free: true, ...(webContact ? { webTicketContactVersion: 1 } : {}) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    // ── Paid tickets: create Stripe Checkout Session ─────────
    // Fetch organizer's Stripe account
    const { data: event } = await supabase
      .from("events")
      .select("host_id, fee_mode")
      .eq("id", parseInt(event_id))
      .single();

    if (!event?.host_id) {
      return new Response(JSON.stringify({ error: "Event not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { data: organizer } = await supabase
      .from("organizer_accounts")
      .select("stripe_account_id, charges_enabled")
      .eq("host_id", event.host_id)
      .single();

    if (!organizer?.stripe_account_id || !organizer?.charges_enabled) {
      return new Response(
        JSON.stringify({
          error: "Organizer has not completed payment setup",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // ── Fee structure (v1_250_1pt) — fee_mode-aware (absorb|pass) ──
    // Stripe, fees and the order must use the same exact subtotal after
    // BOTH discounts. Split remainder cents across ticket lines instead
    // of rounding every ticket to the same price.
    const subtotalCents = effectiveSubtotal;
    const fees = computeFeesWithMode(subtotalCents, quantity, event.fee_mode);

    const currency = ticketType.currency || "usd";
    const ticketLines = checkoutTicketLines(
      subtotalCents, quantity, currency, ticketType.name,
    );
    const feeLine = ticketLines.count;

    // ── Async settlement (ACH + US bank transfer), high-ticket only ──
    // At/above the threshold, offer us_bank_account + customer_balance
    // alongside card. These settle in days → the inventory hold below
    // becomes hold_kind='async_settlement' with a days-scale expiry
    // (migration 20260806100500's release contract).
    const asyncSettlement = qualifiesForAsyncSettlement(
      fees.customer_charge_amount,
      currency,
    );

    // Create Stripe Checkout Session: two transparent line items
    const orderSnapshot = {
      currency: currency,
      user_id: isGuest ? null : user_id,
      guest_email: isGuest ? trimmedGuestEmail : null,
      type: "event_ticket",
      status: "payment_pending",
      quantity,
      subtotal_cents: fees.subtotal,
      platform_fee_cents: fees.dvnt_total_fee,
      total_cents: fees.customer_charge_amount,
      buyer_pct_fee_cents: fees.buyer_pct_fee,
      buyer_per_ticket_fee_cents: fees.buyer_per_ticket_fee,
      buyer_fee_cents: fees.buyer_fee,
      org_pct_fee_cents: fees.org_pct_fee,
      org_per_ticket_fee_cents: fees.org_per_ticket_fee,
      organizer_fee_cents: fees.organizer_fee,
      dvnt_total_fee_cents: fees.dvnt_total_fee,
      fee_policy_version: fees.fee_policy_version,
      event_id: parseInt(event_id),
      ...(promoResult
        ? {
            promo_code_id: promoResult.promo_code_id,
            discount_cents: discountCents,
          }
        : {}),
      ...(promoterResult
        ? {
            promoter_policy_version: "v2_eligible_subtotal_after_discount",
            promoter_original_amount_cents: rawSubtotal,
            promoter_customer_discount_bps: promoterResult.customer_discount_bps,
            promoter_discount_amount_cents: promoterResult.discount_cents,
            promoter_discounted_amount_cents: promoterResult.discounted_amount_cents,
            promoter_code: promoterResult.code,
            promoter_commission_bps: promoterResult.promoter_commission_bps,
            promoter_commission_amount_cents: promoterResult.commission_cents,
          }
        : {}),
    };
    const settlement = await prepareSettlementCheckout(supabase, { rail: "ticket-checkout", order: orderSnapshot, selection: { ticket_type_id: ticket_type_id } }, idemKey);

    let params: Record<string, string> = {
      mode: "payment",
      "payment_method_types[0]": "card",
      ...(asyncSettlement
        ? {
            // ACH debit
            "payment_method_types[1]": "us_bank_account",
            // Bank transfer (push) into the customer's cash balance —
            // requires funding_type + regional transfer type, and a
            // Customer to hold the balance (customer_creation=always).
            "payment_method_types[2]": "customer_balance",
            "payment_method_options[customer_balance][funding_type]":
              "bank_transfer",
            "payment_method_options[customer_balance][bank_transfer][type]":
              "us_bank_transfer",
            customer_creation: "always",
          }
        : {}),
      ...ticketLines.params,
      // DVNT buyer service fee follows the ticket lines — only in 'pass'
      // mode; in 'absorb' the organizer eats it and the buyer pays just
      // the ticket price.
      ...(fees.fee_mode !== "absorb"
        ? {
            [`line_items[${feeLine}][price_data][currency]`]: currency,
            [`line_items[${feeLine}][price_data][unit_amount]`]: fees.buyer_fee.toString(),
            [`line_items[${feeLine}][price_data][product_data][name]`]:
              "DVNT Service Fee",
            [`line_items[${feeLine}][price_data][product_data][description]`]:
              "2.5% + $1/ticket • Non-refundable",
            [`line_items[${feeLine}][quantity]`]: "1",
          }
        : {}),
      // Destination charge: DVNT keeps application_fee_amount, rest goes to organizer
      "payment_intent_data[application_fee_amount]":
        fees.application_fee_amount.toString(),
      "payment_intent_data[metadata][charge_model]": "destination_charge",
      "payment_intent_data[transfer_data][destination]":
        organizer.stripe_account_id,
      // Fee metadata for webhook reconciliation
      "metadata[charge_model]": "destination_charge",
      "metadata[type]": "event_ticket",
      "metadata[event_id]": event_id.toString(),
      "metadata[ticket_type_id]": ticket_type_id,
      ...(isGuest
        ? {
            "metadata[guest_email]": trimmedGuestEmail,
            ...(trimmedGuestName
              ? { "metadata[guest_name]": trimmedGuestName }
              : {}),
          }
        : { "metadata[user_id]": user_id as string }),
      "metadata[quantity]": quantity.toString(),
      "metadata[subtotal_cents]": fees.subtotal.toString(),
      "metadata[buyer_fee_cents]": fees.buyer_fee.toString(),
      "metadata[organizer_fee_cents]": fees.organizer_fee.toString(),
      "metadata[dvnt_total_fee_cents]": fees.dvnt_total_fee.toString(),
      "metadata[fee_policy_version]": fees.fee_policy_version,
      "metadata[fee_mode]": fees.fee_mode,
      ...(promoResult
        ? {
            "metadata[promo_code_id]": promoResult.promo_code_id,
            "metadata[discount_cents]": discountCents.toString(),
            "metadata[promo_code]": promoResult.code,
          }
        : {}),
      // Promoter attribution — house dvnt_* metadata key. Read by
      // stripe-webhook on checkout.session.completed to record the
      // attribution + rev-share ledger entry after payment confirms.
      ...(validPromoterCode
        ? { "metadata[dvnt_promoter_code]": validPromoterCode }
        : {}),
      // Stripe Tax: automatic collection
      "automatic_tax[enabled]": "true",
      // Pre-fill the buyer's email on the Stripe page when we already
      // have it (guest checkout). Stripe also uses this for the receipt.
      ...(isGuest ? { customer_email: trimmedGuestEmail } : {}),
      success_url: `${APP_SCHEME}://tickets/success?eventId=${event_id}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_SCHEME}://tickets/cancel?eventId=${event_id}`,
    };

    params = settlementStripeParams(settlement, params, true);
    const legacyKey = settlement ? undefined : await legacyCheckoutIdempotencyKey("ticket-checkout", idemKey,
      isGuest ? `guest:${trimmedGuestEmail}` : `user:${user_id}`, params);
    if (legacyKey) await claimLegacyCheckoutAttempt(supabase, "ticket-checkout", legacyKey);
    const session = await settlementProviderObject(supabase, settlement, params, true,
      (key) => stripeRequest("/checkout/sessions", params, key), legacyKey);
    if (!settlement) {
      if (await legacyCheckoutAlreadySaved(supabase, idemKey, true, session)) {
        await completeLegacyCheckoutAttempt(supabase, legacyKey!, session.id);
        return new Response(
          JSON.stringify({ url: session.url, session_id: session.id, ...(webContact ? { webTicketContactVersion: 1 } : {}) }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
    }
    await finalizeSettlementCheckout(supabase, settlement, {
      checkoutSessionId: session.id,
      paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
    });

    // ── Create inventory hold (prevents overselling) ──────────────
    // For guests we still need an "owner" key — use the email so a
    // single buyer can't double-stack holds with the same address.
    // Card-only sessions: 10-min TTL (synchronous checkout window).
    // Async-capable sessions: days-scale hold_kind='async_settlement'
    // covering the bank settlement window; released early by failure
    // webhooks, converted on payment, backstopped by reconcile-orders.
    const holdExpiresAt = asyncSettlement
      ? asyncSettlementHoldExpiresAt()
      : new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const { data: hold, error: holdError } = settlement
      ? await supabase.rpc("settlement_hosted_ticket_hold", { p_order_id: settlement.orderId, p_session_id: session.id })
      : await supabase.rpc("ticket_purchase_hold_atomic", {
      p_user_id: isGuest ? null : user_id,
      p_guest_email: isGuest ? trimmedGuestEmail : null,
      p_ticket_type_id: ticket_type_id,
      p_quantity: quantity,
      p_hold_kind: asyncSettlement ? "async_settlement" : "checkout",
      p_hold_seconds: Math.max(60, Math.ceil((Date.parse(holdExpiresAt) - Date.now()) / 1000)),
      p_payment_intent_id: session.id,
    });
    if (holdError || !hold?.ok) {
      try {
        if (!settlement || !holdError) await stripeRequest(`/checkout/sessions/${session.id}/expire`, {}, `dvnt:expire:v1:${session.id}`);
      } catch (expireError) {
        console.error("[ticket-checkout] failed to expire unallocated session", expireError);
      }
      return new Response(JSON.stringify(hold?.error === "buyer_limit"
        ? { error: `Limit ${hold.limit} per person for this ticket, including pending checkouts.`, code: "buyer_limit" }
        : { error: "Not enough tickets available", code: "sold_out" }), {
        status: 409, headers: { "Content-Type": "application/json" },
      });
    }

    // NOTE: Promo usage is intentionally NOT incremented here.
    // Incrementing at checkout creation would inflate counts for sessions that are never paid.
    // stripe-webhook increments usage inside checkout.session.completed after payment is confirmed.

    // ── Create order row in payment_pending state (fee components stored) ──
    const { error: orderError } = settlement ? { error: null } : await supabase.from("orders").insert({
      ...orderSnapshot, charge_model: "destination_charge", stripe_checkout_session_id: session.id,
    });
    if (orderError) {
      console.error("[ticket-checkout] order insert failed", orderError);
      throw new Error("Could not save checkout order");
    }
    if (legacyKey) await completeLegacyCheckoutAttempt(supabase, legacyKey, session.id);


    // Made by the webhook once payment lands, never for an abandoned session.
    if (isGuest && profileFields) {
      await recordCheckoutProfileIntake(supabase, session.id, profileFields, "[ticket-checkout]");
    }

    return new Response(
      JSON.stringify({ url: session.url, session_id: session.id, ...(webContact ? { webTicketContactVersion: 1 } : {}) }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    if (err instanceof SettlementCheckoutError) return new Response(JSON.stringify({ error: err.message }), { status: err.status, headers: { "Content-Type": "application/json" } });
    console.error("[ticket-checkout] Error:", err);
    return new Response(
      JSON.stringify({ error: "Checkout failed — please try again." }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}));
