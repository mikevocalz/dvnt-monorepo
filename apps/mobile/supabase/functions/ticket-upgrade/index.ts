/**
 * Ticket Upgrade Edge Function (native PaymentSheet)
 *
 * POST /ticket-upgrade
 * Body: { ticket_id, new_ticket_type_id }
 *
 * Returns: { paymentIntent, ephemeralKey, customer, publishableKey, paymentIntentId, diff_cents, buyer_fee }
 *
 * Creates a Stripe PaymentIntent charging the price DIFFERENCE between
 * the user's current ticket and the requested higher tier, plus a buyer
 * service fee. The client opens the native PaymentSheet with this PI.
 *
 * On payment_intent.succeeded, stripe-webhook (case metadata.type ===
 * "ticket_upgrade" inside payment_intent.succeeded) updates the existing
 * ticket row to the new tier.
 */

import { legacyEventCheckoutAllowed, LEGACY_EVENT_CHECKOUT_PAUSED } from "../_shared/legacy-event-checkout-route.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { verifySession } from "../_shared/verify-session.ts";
import { computeFees } from "../_shared/fee-calculator.ts";
import {
  enforceTierVisibility,
  TIER_VISIBILITY_MESSAGES,
} from "../_shared/tier-visibility.ts";
import { isSalesClosed } from "../_shared/sales-cutoff.ts";
import { tierSaleAvailabilityError } from "../_shared/tier-sale-availability.ts";

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") || "";
const STRIPE_PUBLISHABLE_KEY = Deno.env.get("STRIPE_PUBLISHABLE_KEY") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

if (!STRIPE_SECRET_KEY) {
  console.error(
    "[ticket-upgrade] FATAL: STRIPE_SECRET_KEY env var is not set. Configure via: npx supabase secrets set STRIPE_SECRET_KEY=sk_...",
  );
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });
}

/** One key per upgrade from the ticket's current state. Every completed
 * upgrade rewrites the ticket's PaymentIntent and paid amount, so a later
 * upgrade back to the same tier can never replay an earlier PaymentIntent. */
export function upgradeIdempotencyKey(
  ticket: { id: string; ticket_type_id: string | null; stripe_payment_intent_id: string | null; purchase_amount_cents: number | null },
  newTicketTypeId: string,
  chargeCents: number,
): string {
  return [
    "dvnt:ticket-upgrade:v2",
    ticket.id,
    ticket.ticket_type_id ?? "none",
    ticket.stripe_payment_intent_id ?? "none",
    String(ticket.purchase_amount_cents ?? 0),
    newTicketTypeId,
    String(chargeCents),
  ].join(":");
}

async function stripeRequest(
  endpoint: string,
  body: Record<string, string>,
  idempotencyKey: string,
): Promise<any> {
  const res = await fetch(`https://api.stripe.com/v1${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": idempotencyKey,
    },
    body: new URLSearchParams(body).toString(),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data;
}

async function getOrCreateCustomer(
  supabase: any,
  authId: string,
): Promise<string> {
  const { data: existing } = await supabase
    .from("stripe_customers")
    .select("stripe_customer_id")
    .eq("user_id", authId)
    .single();
  if (existing?.stripe_customer_id) return existing.stripe_customer_id;

  const { data: authUser } = await supabase
    .from("user")
    .select("id, name, email")
    .eq("id", authId)
    .single();

  const params: Record<string, string> = {
    "metadata[dvnt_user_id]": authId,
  };
  if (authUser?.email) params.email = authUser.email;
  if (authUser?.name) params.name = authUser.name;

  const customer = await stripeRequest("/customers", params, `dvnt:customer:v1:${authId}`);

  await supabase.from("stripe_customers").upsert({
    user_id: authId,
    stripe_customer_id: customer.id,
  });

  return customer.id;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: cors });
  }

  if (!STRIPE_SECRET_KEY) {
    return json(
      {
        error:
          "Stripe is not configured for this environment. Contact support.",
      },
      503,
    );
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
    });

    const authId = await verifySession(supabase, req);
    if (!authId) {
      return json({ error: "Unauthorized" }, 401);
    }

    const { ticket_id, new_ticket_type_id, unlock_code } = await req.json();
    if (!ticket_id || !new_ticket_type_id) {
      return json(
        { error: "ticket_id and new_ticket_type_id are required" },
        400,
      );
    }

    // Fetch the existing ticket
    const { data: ticket, error: ticketErr } = await supabase
      .from("tickets")
      .select("id, event_id, user_id, ticket_type_id, purchase_amount_cents, stripe_payment_intent_id, status, category")
      .eq("id", ticket_id)
      .single();

    if (ticketErr || !ticket) {
      return json({ error: "Ticket not found" }, 404);
    }

    if (ticket.user_id !== authId) {
      return json({ error: "You don't own this ticket" }, 403);
    }

    if (ticket.status !== "active" && ticket.status !== "valid") {
      return json({ error: "Ticket is not active" }, 400);
    }

    if (String(ticket.ticket_type_id) === String(new_ticket_type_id)) {
      return json({ error: "You already have this tier" }, 400);
    }

    // Upgrades replace an admission credential; services/add-ons must be bought
    // independently. Nullish category preserves the schema's legacy admission
    // default, but an unknown value or missing referenced tier fails closed.
    if ((ticket.category ?? "admission") !== "admission") {
      return json({ error: "Only admission tickets can be upgraded", code: "admission_upgrade_only" }, 400);
    }
    if (ticket.ticket_type_id) {
      const { data: sourceType, error: sourceTypeErr } = await supabase
        .from("ticket_types")
        .select("id, category")
        .eq("id", ticket.ticket_type_id)
        .eq("event_id", ticket.event_id)
        .single();
      if (sourceTypeErr || !sourceType || (sourceType.category ?? "admission") !== "admission") {
        return json({ error: "Only admission tickets can be upgraded", code: "admission_upgrade_only" }, 400);
      }
    }

    // Sales cutoff: upgrades are a purchase — same 30-min-before-end rule.
    const { data: cutoffEvent } = await supabase
      .from("events")
      .select("end_date, start_date")
      .eq("id", ticket.event_id)
      .maybeSingle();
    if (isSalesClosed(cutoffEvent)) {
      return json({ error: "Ticket sales have ended for this event." }, 400);
    }

    // Fetch the new tier
    const { data: newType, error: newTypeErr } = await supabase
      .from("ticket_types")
      .select("*")
      .eq("id", new_ticket_type_id)
      .eq("event_id", ticket.event_id)
      .single();

    if (newTypeErr || !newType) {
      return json({ error: "New tier not found for this event" }, 404);
    }

    if ((newType.category ?? "admission") !== "admission") {
      return json({ error: "Services and add-ons must be purchased separately", code: "admission_upgrade_only" }, 400);
    }

    const saleError = tierSaleAvailabilityError(newType);
    if (saleError) {
      return json(saleError, 400);
    }

    // ── Tier visibility guard (mirror of cart_create_hold v3) ──
    // Upgrading INTO a hidden tier is never allowed; a locked tier
    // requires a valid unlock code. Never echo the code.
    const visibilityError = await enforceTierVisibility(
      supabase,
      newType,
      unlock_code,
    );
    if (visibilityError) {
      return json(
        {
          error: TIER_VISIBILITY_MESSAGES[visibilityError],
          code: visibilityError,
        },
        visibilityError === "tier_hidden" ? 404 : 403,
      );
    }

    // Check availability for the new tier
    const totalCap = newType.quantity_total ?? Infinity;
    const sold = newType.quantity_sold ?? 0;
    const availableSlots = totalCap - sold;
    if (availableSlots <= 0) {
      return json({ error: "This tier is sold out" }, 400);
    }

    const paidCents = ticket.purchase_amount_cents || 0;
    const newPriceCents = newType.price_cents || 0;
    const diffCents = Math.max(0, newPriceCents - paidCents);

    if (diffCents === 0) {
      return json(
        { error: "New tier must cost more than your current tier" },
        400,
      );
    }

    if (newPriceCents < paidCents) {
      return json({ error: "Downgrades are not supported" }, 400);
    }

    // Compute buyer fees: 2.5% + $1 on top of the price difference
    const fees = computeFees(diffCents, 1);

    if (!(await legacyEventCheckoutAllowed(supabase, ticket.event_id))) {
      return json(LEGACY_EVENT_CHECKOUT_PAUSED, 409);
    }

    // Stripe Customer + ephemeral key for PaymentSheet
    const customerId = await getOrCreateCustomer(supabase, authId);

    const pi = await stripeRequest("/payment_intents", {
      amount: String(fees.customer_charge_amount),
      currency: "usd",
      customer: customerId,
      "automatic_payment_methods[enabled]": "true",
      description: `Upgrade to ${newType.name}`,
      "metadata[type]": "ticket_upgrade",
      "metadata[ticket_id]": String(ticket_id),
      "metadata[new_ticket_type_id]": String(new_ticket_type_id),
      "metadata[old_ticket_type_id]": String(ticket.ticket_type_id),
      "metadata[event_id]": String(ticket.event_id),
      "metadata[user_auth_id]": authId,
      "metadata[diff_cents]": String(diffCents),
      "metadata[buyer_fee_cents]": String(fees.buyer_fee),
      "metadata[fee_policy_version]": fees.fee_policy_version,
    }, upgradeIdempotencyKey(ticket, new_ticket_type_id, fees.customer_charge_amount));

    const ephemeralRes = await fetch(
      "https://api.stripe.com/v1/ephemeral_keys",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "Stripe-Version": "2026-02-25.clover",
        },
        body: new URLSearchParams({ customer: customerId }).toString(),
      },
    );
    const ephemeralKey = await ephemeralRes.json();

    return json({
      paymentIntent: pi.client_secret,
      ephemeralKey: ephemeralKey.secret,
      customer: customerId,
      publishableKey: STRIPE_PUBLISHABLE_KEY,
      paymentIntentId: pi.id,
      diff_cents: diffCents,
      buyer_fee: fees.buyer_fee,
      customer_charge_amount: fees.customer_charge_amount,
    });
  } catch (err: any) {
    console.error("[ticket-upgrade]", err);
    return json({ error: err.message || "Internal error" }, 500);
  }
});
