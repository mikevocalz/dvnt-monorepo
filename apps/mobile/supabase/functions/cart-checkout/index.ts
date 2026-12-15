import { prepareSettlementCheckout, settlementStripeParams, settlementProviderObject, finalizeSettlementCheckout, SettlementCheckoutError } from "../_shared/settlement-checkout.ts";
import { canAccessEvent, eventLynkCheckoutAdultDenial } from "../_shared/event-access.ts";
/**
 * cart-checkout Edge Function
 *
 * POST /cart-checkout
 * Body: { cartId }
 *
 * Verifies the buyer-owned cart has active holds, computes the server-truth
 * total, creates one Stripe PaymentIntent, and returns PaymentSheet params.
 * Deploy with --no-verify-jwt.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { computeFeesWithMode } from "../_shared/fee-calculator.ts";
import { qualifiesForAsyncSettlement } from "../_shared/async-settlement.ts";
import {
  validateAndApplyPromo,
  incrementPromoUsage,
} from "../_shared/apply-promo-code.ts";
import {
  resolveAccountPromoterCode,
  validateAndApplyPromoterCode,
} from "../_shared/apply-promoter-code.ts";
import {
  verifySession,
  jsonResponse,
  errorResponse,
  optionsResponse,
} from "../_shared/verify-session.ts";
import { withSentry } from "../_shared/sentry.ts";
import { requireMemberPhone, requireWebMemberTicketContact } from "../_shared/member-phone.ts";
import { unwrapWebTicketContactRequest, isWebTicketContactRequest } from "../_shared/checkout-profile-fields.ts";
import { isSalesClosed } from "../_shared/sales-cutoff.ts";
import {
  CART_LINE_PRICING_SELECT,
  priceCartLines,
  type CartLinePricingRow,
} from "../_shared/cart-line-pricing.ts";

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") || "";
const STRIPE_PUBLISHABLE_KEY = Deno.env.get("STRIPE_PUBLISHABLE_KEY") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

if (!STRIPE_SECRET_KEY) {
  console.error(
    "[cart-checkout] FATAL: STRIPE_SECRET_KEY env var is not set. Configure via: npx supabase secrets set STRIPE_SECRET_KEY=sk_...",
  );
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type CartRow = {
  id: string;
  user_id: string;
  event_id: number;
  status: "draft" | "holding" | "paying" | "completed" | "abandoned";
  stripe_pi_id?: string | null;
  currency: string;
  idempotency_key: string;
};

type CartLineItemRow = CartLinePricingRow & { cart_id: string };

function parseCartId(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const cartId = String((input as Record<string, unknown>).cartId || "").trim();
  return UUID_RE.test(cartId) ? cartId : null;
}

async function stripeRequest(
  endpoint: string,
  body: Record<string, string>,
  options: { idempotencyKey?: string; stripeVersion?: string } = {},
): Promise<any> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }
  if (options.stripeVersion) {
    headers["Stripe-Version"] = options.stripeVersion;
  }

  const res = await fetch(`https://api.stripe.com/v1${endpoint}`, {
    method: "POST",
    headers,
    body: new URLSearchParams(body).toString(),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error?.message || "Stripe request failed");
  }
  return data;
}

async function getOrCreateCustomer(
  supabase: any,
  userId: string,
): Promise<string> {
  const { data: existing } = await supabase
    .from("stripe_customers")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (existing?.stripe_customer_id) return existing.stripe_customer_id;

  const { data: authUser } = await supabase
    .from("user")
    .select("id, name, email")
    .eq("id", userId)
    .maybeSingle();

  const params: Record<string, string> = {
    "metadata[dvnt_user_id]": userId,
  };
  if (authUser?.email) params.email = authUser.email;
  if (authUser?.name) params.name = authUser.name;

  const customer = await stripeRequest("/customers", params, {
    idempotencyKey: `customer_${userId}`,
  });

  await supabase.from("stripe_customers").upsert({
    user_id: userId,
    stripe_customer_id: customer.id,
  });

  return customer.id;
}

function requireCartReady(cart: CartRow): Response | null {
  if (cart.status === "completed") {
    return errorResponse("Cart already completed", 409);
  }
  if (cart.status === "abandoned") {
    return errorResponse("Cart is no longer active", 409);
  }
  if (cart.status !== "holding" && cart.status !== "paying") {
    return errorResponse("Create a cart hold before checkout", 409);
  }
  return null;
}

Deno.serve(withSentry("cart-checkout", async (req: Request) => {
  if (req.method === "OPTIONS") return optionsResponse();
  if (req.method !== "POST") return errorResponse("Method not allowed", 405);

  if (!STRIPE_SECRET_KEY) {
    return errorResponse(
      "Stripe is not configured for this environment. Contact support.",
      503,
    );
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
    });

    const authId = await verifySession(supabase, req);
    if (!authId) return errorResponse("Unauthorized", 401);

    // No verified-admission check: ticket purchase stays open to unverified
    // buyers (checklist A01/A03). See ticket-checkout.

    let parsed: unknown;
    try {
      parsed = unwrapWebTicketContactRequest(await req.json());
    } catch {
      return errorResponse("Invalid JSON", 400);
    }

    if (parsed && typeof parsed === "object" && (parsed as Record<string, unknown>).action === "contact_capability") {
      return jsonResponse({ webTicketContactVersion: 1 });
    }
    const cartId = parseCartId(parsed);
    if (!cartId) return errorResponse("Invalid cartId", 400);

    // A buyer with no phone on file gives one before paying. Stored
    // server-side; a number already on file is never replaced.
    const contactVersion = parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>).checkout_contact_version : undefined;
    const webContact = isWebTicketContactRequest(contactVersion, req.headers.get("origin"), Deno.env.get("DVNT_REQUIRE_WEB_TICKET_CONTACT") === "true");
    const memberPhone = await (webContact ? requireWebMemberTicketContact : requireMemberPhone)(
      supabase,
      authId,
      parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).phone : undefined,
      "[cart-checkout]",
    );
    if (!memberPhone.ok) {
      return jsonResponse({ error: memberPhone.message, code: memberPhone.code }, memberPhone.status);
    }

    const promoCode =
      parsed && typeof parsed === "object"
        ? String((parsed as Record<string, unknown>).promoCode || "").trim()
        : "";

    // Promoter attribution code (WS-4 / Phase 2) — from a tracked ?ref=
    // link. A valid promoter code now BOTH attributes the order AND gives
    // the buyer a customer discount on admission tickets. The discount is
    // computed server-side and locked on the order.
    const promoterCodeRaw =
      parsed && typeof parsed === "object"
        ? String((parsed as Record<string, unknown>).promoterCode || "")
            .trim()
            .toUpperCase()
            .slice(0, 32)
        : "";
    let promoterCode = /^[A-Z0-9_-]{2,32}$/.test(promoterCodeRaw)
      ? promoterCodeRaw
      : "";

    console.log("[cart-checkout] checkout requested", {
      cartId,
      userId: authId,
    });

    const { data: cart, error: cartError } = await supabase
      .from("carts")
      .select(
        "id, user_id, event_id, status, stripe_pi_id, currency, idempotency_key",
      )
      .eq("id", cartId)
      .maybeSingle();

    if (cartError) {
      console.error("[cart-checkout] cart lookup failed", cartError);
      return errorResponse("Could not load cart", 500);
    }
    if (!cart || cart.user_id !== authId) {
      return errorResponse("Cart not found", 404);
    }

    if (!promoterCode && cart.event_id) {
      promoterCode =
        (await resolveAccountPromoterCode(
          supabase,
          Number(cart.event_id),
          authId,
        )) ?? "";
    }

    if (!await canAccessEvent(supabase, Number(cart.event_id), authId)) {
      return errorResponse("Event not found or invitation required", 404);
    }
    const adultDenial = await eventLynkCheckoutAdultDenial(supabase, Number(cart.event_id), authId);
    if (adultDenial) return errorResponse(adultDenial.message, adultDenial.reason === "verification_unavailable" ? 503 : 403);

    const cartReadyError = requireCartReady(cart as CartRow);
    if (cartReadyError) return cartReadyError;

    const { data: lineItems, error: lineItemsError } = await supabase
      .from("cart_line_items")
      .select(CART_LINE_PRICING_SELECT)
      .eq("cart_id", cartId)
      .order("created_at", { ascending: true });

    if (lineItemsError) {
      console.error("[cart-checkout] line item lookup failed", lineItemsError);
      return errorResponse("Could not load cart line items", 500);
    }
    if (!lineItems?.length) return errorResponse("Cart is empty", 400);

    const { data: activeHolds, error: holdsError } = await supabase
      .from("cart_holds")
      .select("id, line_item_id, expires_at")
      .eq("cart_id", cartId)
      .eq("released", false)
      .gt("expires_at", new Date().toISOString());

    if (holdsError) {
      console.error("[cart-checkout] hold lookup failed", holdsError);
      return errorResponse("Could not verify cart hold", 500);
    }

    const heldLineItemIds = new Set(
      (activeHolds || []).map((hold: any) => hold.line_item_id),
    );
    const missingHold = (lineItems as CartLineItemRow[]).find(
      (item) => !heldLineItemIds.has(item.id),
    );
    if (missingHold) {
      await supabase.rpc("cart_release_hold", { p_cart_id: cartId });
      return jsonResponse(
        {
          error: "hold_expired",
          lineItemId: missingHold.id,
          tierId: missingHold.tier_id,
          addonId: missingHold.addon_id,
        },
        409,
      );
    }

    const currency = String(cart.currency || "usd").toLowerCase();
    const pricing = priceCartLines(lineItems as CartLineItemRow[], cart);
    if (!pricing.ok) return errorResponse(pricing.error, pricing.status);
    const {
      subtotalCents,
      quantity,
      feeQuantity,
      admissionSubtotalCents,
      admissionQuantity,
    } = pricing;

    if (subtotalCents <= 0) {
      return errorResponse("Cart total must be greater than zero", 400);
    }

    // Apply a promoter code server-side first; the post-promoter subtotal is
    // the commission basis and the base for any additional promo code.
    let promoterResult: any = null;
    let discountCents = 0;
    if (promoterCode && admissionSubtotalCents > 0) {
      const { result, error: promoterErr } = await validateAndApplyPromoterCode(
        supabase,
        cart.event_id,
        promoterCode,
        admissionSubtotalCents,
        admissionQuantity,
      );
      if (promoterErr) return errorResponse(promoterErr, 400);
      promoterResult = result;
      discountCents += result?.discount_cents || 0;
    }

    // Apply a promo code server-side (authoritative). The client only previews
    // the discount; this is what actually reduces the charge.
    let promoResult = null;
    if (promoCode) {
      const { result, error: promoErr } = await validateAndApplyPromo(
        supabase,
        cart.event_id,
        promoCode,
        null,
        Math.max(0, subtotalCents - discountCents),
        { quantity, userId: authId },
      );
      if (promoErr) return errorResponse(promoErr, 400);
      promoResult = result;
      discountCents += result?.discount_cents || 0;
    }

    const effectiveSubtotal = Math.max(0, subtotalCents - discountCents);
    if (effectiveSubtotal <= 0) {
      // A 100%-off code would zero the charge; the cart path issues tickets via
      // the Stripe webhook, so there's no $0-PI free-issuance route here yet.
      return errorResponse(
        "This code makes the order free, which isn't supported at checkout yet.",
        400,
      );
    }

    const { data: event, error: eventError } = await supabase
      .from("events")
      .select("id, host_id, title, fee_mode, end_date, start_date")
      .eq("id", cart.event_id)
      .single();

    if (eventError || !event?.host_id) {
      return errorResponse("Event not found", 404);
    }
    // Sales cutoff: 30 min before event end — card-present only after that.
    if (isSalesClosed(event)) {
      return errorResponse("Ticket sales have ended for this event.", 400);
    }

    // fee_mode-aware (absorb|pass): in absorb the buyer is charged just
    // the subtotal and the organizer's transfer eats the buyer-side fee;
    // application_fee (DVNT's 5% + $2) is unchanged. Shared entry point.
    const fees = computeFeesWithMode(effectiveSubtotal, feeQuantity, event.fee_mode);

    const { data: organizer, error: organizerError } = await supabase
      .from("organizer_accounts")
      .select("stripe_account_id, charges_enabled")
      .eq("host_id", event.host_id)
      .maybeSingle();

    if (organizerError) {
      console.error("[cart-checkout] organizer lookup failed", organizerError);
      return errorResponse("Could not load organizer payment setup", 500);
    }
    if (!organizer?.stripe_account_id || !organizer?.charges_enabled) {
      return errorResponse("Organizer has not completed payment setup", 400);
    }

    if (Deno.env.get("TICKET_SEPARATE_CHARGES_ENABLED") !== "true") {
      // A retry may fill a legacy NULL, but must never relabel a different rail.
      const { data: existingOrder, error: existingOrderError } = await supabase
        .from("orders").select("charge_model").eq("cart_id", cartId).maybeSingle();
      if (existingOrderError) return errorResponse("Could not load checkout order", 500);
      if (existingOrder?.charge_model != null && existingOrder.charge_model !== "destination_charge") {
        return errorResponse("Checkout charge model does not match this payment rail", 409);
      }
    }

    const customerId = await getOrCreateCustomer(supabase, authId);
    const stripeIdempotencyKey = `cart_pi_${cart.idempotency_key}`;

    console.log("[cart-checkout] creating PaymentIntent", {
      cartId,
      subtotalCents: fees.subtotal,
      totalCents: fees.customer_charge_amount,
      quantity,
    });

    // ── Async settlement (ACH), high-ticket only ──────────────────
    // At/above the threshold, offer us_bank_account alongside card via an
    // explicit payment_method_types list (mutually exclusive with
    // automatic_payment_methods). customer_balance (push bank transfer)
    // is deliberately NOT offered on this rail: PaymentSheet cannot
    // render the display_bank_transfer_instructions next_action — it is
    // Checkout-Session-only (see ticket-checkout). Trade-off: explicit
    // list drops dashboard-driven BNPL for these orders; at $500+ that
    // surface is marginal and ACH's lower processing cost wins.
    // Settlement-window hold extension happens in stripe-webhook's
    // payment_intent.processing handler (cart_holds keyed by cart_id).
    const asyncSettlement = qualifiesForAsyncSettlement(
      fees.customer_charge_amount,
      currency,
    );

    const orderSnapshot = {
      currency: currency,
      cart_id: cartId,
      user_id: authId,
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
      event_id: cart.event_id,
      ...(promoResult
        ? {
            promo_code_id: promoResult.promo_code_id,
            discount_cents: discountCents,
          }
        : {}),
      ...(promoterResult
        ? {
            promoter_policy_version: "v2_eligible_subtotal_after_discount",
            promoter_original_amount_cents: admissionSubtotalCents,
            promoter_customer_discount_bps: promoterResult.customer_discount_bps,
            promoter_discount_amount_cents: promoterResult.discount_cents,
            promoter_discounted_amount_cents: promoterResult.discounted_amount_cents,
            promoter_code: promoterResult.code,
            promoter_commission_bps: promoterResult.promoter_commission_bps,
            promoter_commission_amount_cents: promoterResult.commission_cents,
          }
        : {}),
    };
    const settlement = await prepareSettlementCheckout(supabase, { rail: "cart-checkout", order: orderSnapshot, selection: { lines: lineItems.map((line: any) => ({ id: line.id, tier_id: line.tier_id ?? null, addon_id: line.addon_id ?? null, variant_id: line.variant_id ?? null, quantity: line.quantity, unit_price_cents: line.unit_price_cents })).sort((a: any, b: any) => String(a.id).localeCompare(String(b.id))) } }, cart.idempotency_key);

    let piBody: Record<string, string> = {
      amount: fees.customer_charge_amount.toString(),
      currency,
      customer: customerId,
      ...(asyncSettlement
        ? {
            "payment_method_types[0]": "card",
            "payment_method_types[1]": "us_bank_account",
          }
        : { "automatic_payment_methods[enabled]": "true" }),
      "transfer_data[destination]": organizer.stripe_account_id,
      application_fee_amount: fees.application_fee_amount.toString(),
      "metadata[charge_model]": "destination_charge",
      "metadata[type]": "cart_checkout",
      "metadata[cart_id]": cartId,
      "metadata[event_id]": String(cart.event_id),
      "metadata[user_id]": authId,
      "metadata[line_item_count]": String(lineItems.length),
      "metadata[quantity]": String(quantity),
      "metadata[subtotal_cents]": fees.subtotal.toString(),
      "metadata[buyer_fee_cents]": fees.buyer_fee.toString(),
      "metadata[organizer_fee_cents]": fees.organizer_fee.toString(),
      "metadata[dvnt_total_fee_cents]": fees.dvnt_total_fee.toString(),
      "metadata[fee_policy_version]": fees.fee_policy_version,
      "metadata[fee_mode]": fees.fee_mode,
      "metadata[event_title]": String(event.title || "").substring(0, 500),
    };
    if (promoResult) {
      piBody["metadata[promo_code_id]"] = promoResult.promo_code_id;
      piBody["metadata[promo_code]"] = promoResult.code;
      piBody["metadata[discount_cents]"] = discountCents.toString();
    }
    if (promoterCode) {
      piBody["metadata[dvnt_promoter_code]"] = promoterCode;
    }

    piBody = settlementStripeParams(settlement, piBody, false);
    const pi = await settlementProviderObject(supabase, settlement, piBody, false,
      (key) => stripeRequest("/payment_intents", piBody, { idempotencyKey: key || stripeIdempotencyKey }));
    await finalizeSettlementCheckout(supabase, settlement, { paymentIntentId: pi.id });

    // Count the redemption once, on the first checkout transition (the cart is
    // still "holding"); retries arrive as "paying" and must not double-count.
    if (promoResult && (cart as CartRow).status === "holding") {
      await incrementPromoUsage(supabase, promoResult.promo_code_id);
    }

    const ephemeralKey = await stripeRequest(
      "/ephemeral_keys",
      { customer: customerId },
      { stripeVersion: "2026-02-25.clover" },
    );

    const holdExpiresAt = (activeHolds || [])
      .map((hold: any) => String(hold.expires_at))
      .sort()[0];

    const { error: cartUpdateError } = await supabase
      .from("carts")
      .update({
        status: "paying",
        stripe_pi_id: pi.id,
        total_cents: fees.customer_charge_amount,
        fee_cents: fees.buyer_fee,
        tax_cents: 0,
        currency,
      })
      .eq("id", cartId)
      .eq("user_id", authId);

    if (cartUpdateError) {
      console.error("[cart-checkout] cart update failed", cartUpdateError);
      return errorResponse("Could not save checkout state", 500);
    }

    const { error: orderError } = settlement ? { error: null } : await supabase.from("orders").upsert(
      { ...orderSnapshot, charge_model: "destination_charge", stripe_payment_intent_id: pi.id },
      { onConflict: "cart_id" },
    );

    if (orderError) {
      console.error("[cart-checkout] order upsert failed", orderError);
      return errorResponse("Could not save order", 500);
    }

    // Mark only the server-validated v1 browser rail, bound to the saved cart,
    // order, buyer and PI. Do not change the pre-existing Stripe idempotency
    // request body: an older retry may already have reserved that exact key.
    if (webContact) {
      const { data: marked, error: markerError } = await supabase.rpc("mark_v1_web_member_purchase_receipt", {
        p_cart_id: cartId, p_payment_intent_id: pi.id, p_buyer_id: authId,
      });
      if (markerError || marked !== true) return errorResponse("Could not prepare ticket receipt", 500);
    }

    console.log("[cart-checkout] PaymentIntent ready", {
      cartId,
      paymentIntentId: pi.id,
    });

    return jsonResponse({
      ok: true,
      ...(webContact ? { webTicketContactVersion: 1 } : {}),
      cartId,
      clientSecret: pi.client_secret,
      paymentIntent: pi.client_secret,
      paymentIntentId: pi.id,
      ephemeralKey: ephemeralKey.secret,
      customer: customerId,
      publishableKey: STRIPE_PUBLISHABLE_KEY,
      holdExpiresAt,
      totals: {
        subtotalCents: fees.subtotal,
        buyerFeeCents: fees.buyer_fee,
        discountCents,
        totalCents: fees.customer_charge_amount,
        currency,
        feeMode: fees.fee_mode,
      },
    });
  } catch (err) {
    if (err instanceof SettlementCheckoutError) return errorResponse(err.message, err.status);
    console.error("[cart-checkout] unexpected", err);
    return errorResponse(
      err instanceof Error ? err.message : "Internal error",
      500,
    );
  }
}));
