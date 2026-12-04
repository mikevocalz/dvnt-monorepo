/**
 * Sneaky Lynk Billing Checkout — Stripe Billing subscription
 *
 * POST /sneaky-billing-checkout
 * Body: { plan_id, request_id? }
 * plan_id: "host_25" | "host_50"
 * request_id: the client's id for this attempt, reused on a retry
 *
 * Returns: { url, session_id } — Stripe Checkout Session (subscription mode)
 *   or { updated: true, ... } when an active plan changes price in place
 *   or { code, error } when the request is refused
 *
 * Stripe API: 2026-02-25.clover
 * Webhook source of truth: customer.subscription.created / updated / deleted
 */

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifySession } from "../_shared/verify-session.ts";

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const APP_SCHEME = "dvnt";

if (!STRIPE_SECRET_KEY) {
  console.error(
    "[sneaky-billing-checkout] FATAL: STRIPE_SECRET_KEY env var is not set. Configure via: npx supabase secrets set STRIPE_SECRET_KEY=sk_...",
  );
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data: unknown, status = 200) {
  // Always return HTTP 200 — supabase.functions.invoke() routes non-2xx to `error`
  // instead of `data`, losing error messages. Use { ok: false, error } for errors.
  const httpStatus = status >= 200 && status < 300 ? status : 200;
  return new Response(JSON.stringify(data), {
    status: httpStatus,
    headers: { "Content-Type": "application/json", ...cors },
  });
}

// A subscription in one of these states still has a bill being paid or owed.
// A second subscription would charge the host twice, so the host settles the
// bill in the billing portal first.
const PAYMENT_PENDING_STATUSES = ["past_due", "incomplete", "unpaid"];
const LIVE_STATUSES = ["active", "trialing"];

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

async function stripePost(
  endpoint: string,
  body: Record<string, string>,
  idempotencyKey: string,
): Promise<any> {
  const res = await fetch(`https://api.stripe.com/v1${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2026-02-25.clover",
      "Idempotency-Key": idempotencyKey,
    },
    body: new URLSearchParams(body).toString(),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data;
}

async function stripeGet(endpoint: string): Promise<any> {
  const res = await fetch(`https://api.stripe.com/v1${endpoint}`, {
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      "Stripe-Version": "2026-02-25.clover",
    },
  });
  return res.json();
}


type CheckoutSlot = {
  host_id: string;
  slot_id: string;
  plan_id: string;
  attempt_id: string;
  stripe_customer_id: string;
  stripe_price_id: string;
  stripe_session_id: string | null;
  created_at: string;
};

const SLOTS = "sneaky_checkout_slots";
// Keep uncertain attempts fail-closed well inside Stripe's idempotency
// retention. Once the provider id is known, its status decides, not a timer.
const REPLAY_WINDOW_MS = 60 * 60 * 1000;

const checkoutPending = () => json({
  code: "checkout_pending",
  error: "A Sneaky Lynk checkout is already in progress. Finish it first, or try again after it expires.",
}, 409);

function sessionMatchesSlot(session: any, slot: CheckoutSlot) {
  return typeof session?.id === "string" && session.mode === "subscription" &&
    session.customer === slot.stripe_customer_id &&
    session.metadata?.type === "sneaky_subscription" &&
    session.metadata?.user_id === slot.host_id &&
    session.metadata?.plan_id === slot.plan_id &&
    session.metadata?.checkout_slot_id === slot.slot_id;
}

async function checkoutSlot(
  supabase: SupabaseClient,
  scope: Pick<CheckoutSlot, "host_id" | "plan_id" | "attempt_id" | "stripe_customer_id" | "stripe_price_id">,
): Promise<CheckoutSlot> {
  // Postgres uniqueness, not an Edge-process mutex. An ignored conflict
  // must load the winning row, which might bind another plan or attempt.
  const { data: claimed, error: claimError } = await supabase.from(SLOTS)
    .upsert(scope, { onConflict: "host_id", ignoreDuplicates: true })
    .select("*").maybeSingle<CheckoutSlot>();
  if (claimError) throw new Error("Checkout reservation unavailable. Try again later.");
  if (claimed) return claimed;
  const { data: winner, error } = await supabase.from(SLOTS)
    .select("*").eq("host_id", scope.host_id).maybeSingle<CheckoutSlot>();
  if (error || !winner) throw new Error("Checkout reservation unavailable. Try again later.");
  return winner;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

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

    // ── Session auth (mandatory) ──────────────────────────
    const user_id = await verifySession(supabase, req);
    if (!user_id) {
      return json({ error: "Unauthorized — invalid or expired session" }, 401);
    }

    const { plan_id, request_id } = await req.json();
    // The client ID deduplicates in-place plan changes. Initial checkout
    // instead uses the same server-owned slot key across matching tabs.
    const attemptId =
      typeof request_id === "string" && REQUEST_ID.test(request_id)
        ? request_id
        : crypto.randomUUID();

    if (!plan_id) {
      return json({ error: "Missing plan_id" }, 400);
    }

    if (!["host_25", "host_50"].includes(plan_id)) {
      return json(
        { error: "Invalid plan_id. Must be host_25 or host_50" },
        400,
      );
    }

    // ── Fetch plan details ───────────────────────────────────
    const { data: plan, error: planError } = await supabase
      .from("sneaky_subscription_plans")
      .select("*")
      .eq("id", plan_id)
      .single();

    if (planError || !plan) {
      return json({ error: "Plan not found" }, 404);
    }

    // ── Check for existing active subscription ──────────────
    const { data: existingSub, error: subscriptionError } = await supabase
      .from("sneaky_subscriptions")
      .select("status, plan_id, stripe_subscription_id")
      .eq("host_id", user_id)
      .maybeSingle();
    if (subscriptionError) throw new Error("Subscription state unavailable. Try again later.");

    if (existingSub && PAYMENT_PENDING_STATUSES.includes(existingSub.status)) {
      return json(
        {
          code: "subscription_payment_pending",
          error:
            "Your current plan has a payment to settle. Update your payment method in Manage Subscription first.",
        },
        409,
      );
    }

    const hasLivePlan = !!existingSub && LIVE_STATUSES.includes(existingSub.status);
    if (
      hasLivePlan &&
      (existingSub.plan_id === plan_id || !existingSub.stripe_subscription_id)
    ) {
      return json(
        {
          code: "already_subscribed",
          error: "Already subscribed to this plan. Manage via billing portal.",
        },
        409,
      );
    }

    // ── Get or create Stripe Customer ────────────────────────
    let stripeCustomerId: string;
    const { data: existingCustomer } = await supabase
      .from("stripe_customers")
      .select("stripe_customer_id")
      .eq("user_id", user_id)
      .single();

    if (existingCustomer?.stripe_customer_id) {
      stripeCustomerId = existingCustomer.stripe_customer_id;
    } else {
      const customer = await stripePost(
        "/customers",
        { "metadata[dvnt_user_id]": user_id },
        `sneaky-customer:${user_id}`,
      );
      stripeCustomerId = customer.id;
      await supabase.from("stripe_customers").upsert({
        user_id,
        stripe_customer_id: stripeCustomerId,
      });
    }

    // ── Ensure Stripe product + price exist for this plan ───
    // Use plan.stripe_price_id if already seeded; otherwise create on-demand.
    let stripePriceId = plan.stripe_price_id;

    if (!stripePriceId) {
      // Re-read plan to avoid race with concurrent request that may have just created IDs
      const { data: freshPlan } = await supabase
        .from("sneaky_subscription_plans")
        .select("stripe_product_id, stripe_price_id")
        .eq("id", plan_id)
        .single();

      if (freshPlan?.stripe_price_id) {
        stripePriceId = freshPlan.stripe_price_id;
      } else {
        // Create product if needed
        let stripeProductId =
          freshPlan?.stripe_product_id || plan.stripe_product_id;
        if (!stripeProductId) {
          const product = await stripePost(
            "/products",
            { name: `Sneaky Lynk ${plan.name}`, "metadata[plan_id]": plan_id },
            `sneaky-product:${plan_id}`,
          );
          stripeProductId = product.id;
        }

        // Create price
        const price = await stripePost(
          "/prices",
          {
            product: stripeProductId,
            unit_amount: plan.price_cents.toString(),
            currency: "usd",
            "recurring[interval]": plan.interval,
            "metadata[plan_id]": plan_id,
          },
          `sneaky-price:${plan_id}:${stripeProductId}:${plan.price_cents}:${plan.interval}`,
        );
        stripePriceId = price.id;

        // Persist Stripe IDs back to the plan row for reuse
        await supabase
          .from("sneaky_subscription_plans")
          .update({
            stripe_product_id: stripeProductId,
            stripe_price_id: stripePriceId,
          })
          .eq("id", plan_id)
          .is("stripe_price_id", null); // Only write if still null (CAS)
      }
    }

    // ── Existing paid subscription: update the Stripe price directly ──
    // This keeps Stripe as the source of truth for the next invoice amount.
    // Upgrades invoice prorated difference immediately. Downgrades create a
    // prorated credit and set the lower recurring price for the next invoice.
    if (hasLivePlan && existingSub.stripe_subscription_id) {
      if (!stripePriceId) {
        throw new Error("Stripe price is not configured for this plan");
      }

      const stripeSub = await stripeGet(
        `/subscriptions/${existingSub.stripe_subscription_id}`,
      );
      if (stripeSub.error) {
        throw new Error(stripeSub.error.message || "Subscription not found");
      }

      const subscriptionItemId = stripeSub.items?.data?.[0]?.id;
      if (!subscriptionItemId) {
        throw new Error("Subscription item not found");
      }

      const { data: currentPlan } = await supabase
        .from("sneaky_subscription_plans")
        .select("price_cents")
        .eq("id", existingSub.plan_id)
        .single();

      const currentPriceCents = Number(currentPlan?.price_cents ?? 0);
      const targetPriceCents = Number(plan.price_cents ?? 0);
      const isUpgrade = targetPriceCents > currentPriceCents;
      const prorationBehavior = isUpgrade
        ? "always_invoice"
        : "create_prorations";

      const updatedSub = await stripePost(
        `/subscriptions/${existingSub.stripe_subscription_id}`,
        {
          "items[0][id]": subscriptionItemId,
          "items[0][price]": stripePriceId,
          "items[0][quantity]": "1",
          proration_behavior: prorationBehavior,
          payment_behavior: "allow_incomplete",
          cancel_at_period_end: "false",
          "metadata[dvnt_user_id]": user_id,
          "metadata[plan_id]": plan_id,
        },
        `sneaky-plan-change:${user_id}:${existingSub.stripe_subscription_id}:${existingSub.plan_id}:${plan_id}:${attemptId}`,
      );

      const stripePrice =
        updatedSub.items?.data?.[0]?.price?.id || stripePriceId;
      await supabase
        .from("sneaky_subscriptions")
        .update({
          plan_id,
          status: updatedSub.status,
          stripe_price_id: stripePrice,
          current_period_start: updatedSub.current_period_start
            ? new Date(updatedSub.current_period_start * 1000).toISOString()
            : null,
          current_period_end: updatedSub.current_period_end
            ? new Date(updatedSub.current_period_end * 1000).toISOString()
            : null,
          cancel_at_period_end: updatedSub.cancel_at_period_end || false,
          updated_at: new Date().toISOString(),
        })
        .eq("stripe_subscription_id", existingSub.stripe_subscription_id);

      return json({
        updated: true,
        subscription_id: updatedSub.id,
        plan_id,
        status: updatedSub.status,
        proration_behavior: prorationBehavior,
        billing_effect: isUpgrade
          ? "upgrade_prorated_now"
          : "downgrade_credit_next_invoice",
      });
    }


    let slot = await checkoutSlot(supabase, {
      host_id: user_id,
      plan_id,
      attempt_id: attemptId,
      stripe_customer_id: stripeCustomerId,
      stripe_price_id: stripePriceId,
    });

    if (slot.stripe_session_id) {
      const previous = await stripeGet(`/checkout/sessions/${encodeURIComponent(slot.stripe_session_id)}`);
      if (!sessionMatchesSlot(previous, slot) || previous.id !== slot.stripe_session_id) return checkoutPending();
      if (previous.status === "open") {
        if (slot.plan_id !== plan_id || slot.stripe_price_id !== stripePriceId ||
          slot.stripe_customer_id !== stripeCustomerId ||
          typeof previous.url !== "string" || !previous.url) return checkoutPending();
        return json({ url: previous.url, session_id: previous.id });
      }
      // An expired session cannot later charge. For a completed enrollment,
      // only a matching, independently confirmed ended subscription can
      // make a new enrollment safe after cancellation.
      let terminal = previous.status === "expired";
      if (previous.status === "complete" && typeof previous.subscription === "string" &&
        existingSub && previous.subscription === existingSub.stripe_subscription_id &&
        ["canceled", "incomplete_expired"].includes(existingSub.status)) {
        const ended = await stripeGet(`/subscriptions/${encodeURIComponent(previous.subscription)}`);
        terminal = ended?.id === previous.subscription &&
          ended.customer === slot.stripe_customer_id &&
          ["canceled", "incomplete_expired"].includes(ended.status);
      }
      if (!terminal) return checkoutPending();
      const { error: releaseError } = await supabase.from(SLOTS).delete()
        .eq("host_id", user_id).eq("slot_id", slot.slot_id).eq("stripe_session_id", previous.id);
      if (releaseError) throw new Error("Checkout reservation unavailable. Try again later.");
      // Another waiter may acquire immediately after expiry, so reacquire
      // through the same atomic conflict path and never post over its slot.
      slot = await checkoutSlot(supabase, {
        host_id: user_id, plan_id, attempt_id: attemptId,
        stripe_customer_id: stripeCustomerId, stripe_price_id: stripePriceId,
      });
      if (slot.stripe_session_id) return checkoutPending();
    }

    const creationAge = Date.now() - Date.parse(slot.created_at);
    if (slot.plan_id !== plan_id ||
      slot.stripe_customer_id !== stripeCustomerId || slot.stripe_price_id !== stripePriceId ||
      !Number.isFinite(creationAge) || creationAge < 0 || creationAge >= REPLAY_WINDOW_MS) {
      return checkoutPending();
    }

    // Older function versions didn't reserve a slot. Refuse to create a
    // competing link if an already-open Lynk checkout is still outstanding.
    // Fail closed on a malformed response, incomplete list or Stripe error.
    const customerSessions = await stripeGet(`/checkout/sessions?customer=${encodeURIComponent(stripeCustomerId)}&status=open&limit=100`);
    if (!Array.isArray(customerSessions?.data) || customerSessions.has_more !== false ||
      customerSessions.data.some((candidate: any) => candidate?.mode === "subscription" &&
        candidate.metadata?.type === "sneaky_subscription" && !sessionMatchesSlot(candidate, slot))) {
      return checkoutPending();
    }

    const customerSubscriptions = await stripeGet(`/subscriptions?customer=${encodeURIComponent(stripeCustomerId)}&status=all&limit=100`);
    if (!Array.isArray(customerSubscriptions?.data) || customerSubscriptions.has_more !== false ||
      customerSubscriptions.data.some((candidate: any) =>
        ["host_25", "host_50"].includes(candidate?.metadata?.plan_id) &&
        !["canceled", "incomplete_expired"].includes(candidate.status))) {
      return checkoutPending();
    }

    // ── Create Stripe Checkout Session (subscription mode) ──
    const session = await stripePost("/checkout/sessions", {
      mode: "subscription",
      "payment_method_types[0]": "card",
      customer: stripeCustomerId,
      "line_items[0][price]": stripePriceId,
      "line_items[0][quantity]": "1",
      "subscription_data[metadata][dvnt_user_id]": user_id,
      "subscription_data[metadata][plan_id]": plan_id,
      "metadata[type]": "sneaky_subscription",
      "metadata[user_id]": user_id,
      "metadata[plan_id]": plan_id,
      "metadata[checkout_slot_id]": slot.slot_id,
      // Allow Stripe to collect + save billing address (required for automatic_tax)
      "customer_update[address]": "auto",
      // Stripe Tax: automatic collection
      "automatic_tax[enabled]": "true",
      success_url: `${APP_SCHEME}://sneaky/billing/success?plan=${plan_id}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_SCHEME}://sneaky/billing/cancel`,
    }, `sneaky-checkout-slot:${slot.slot_id}`);
    if (!sessionMatchesSlot(session, slot) || session.status !== "open" ||
      typeof session.url !== "string" || !session.url) return checkoutPending();
    // Recording the provider result and inserting the pending order share one
    // Postgres row lock. No link is returned after an uncertain database write.
    const { data: recorded, error: recordError } = await supabase.rpc(
      "record_sneaky_checkout_session",
      { p_host: user_id, p_slot: slot.slot_id, p_session: session.id, p_total: plan.price_cents },
    );
    if (recordError || recorded !== true) throw new Error("Checkout reservation unavailable. Try again later.");

    return json({ url: session.url, session_id: session.id });
  } catch (err: any) {
    console.error("[sneaky-billing-checkout] Error:", err);
    return json({ error: err.message || "Internal error" }, 500);
  }
});
