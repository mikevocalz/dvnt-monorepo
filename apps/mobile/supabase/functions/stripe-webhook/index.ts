import { linkSettlementWebhookPayment } from "../_shared/settlement-webhook-link.ts";
import { holdSettlementPayment, recordSettlementPayoutEvent } from "../_shared/settlement-recovery.ts";
/**
 * Stripe Webhook Handler (Edge Function)
 *
 * Handles:
 *   - checkout.session.completed → issue tickets OR grant sneaky access
 *     (payment_status='unpaid' → async settlement pending, no issuance yet)
 *   - checkout.session.async_payment_succeeded → issue tickets on bank settlement
 *   - checkout.session.async_payment_failed → release async hold, fail order
 *   - payment_intent.succeeded → native PaymentSheet ticket issuance
 *   - payment_intent.payment_failed → release holds, mark order failed
 *   - payment_intent.processing → async-settlement hold extension + provenance
 *   - charge.refunded → mark ticket refunded
 *   - charge.dispute.created → flag payout on_hold
 *   - charge.dispute.closed → resolve dispute, update order/payout
 *   - account.updated → sync organizer account status
 *   - transfer.reversed → handle reversed transfers
 *   - payout.failed → handle failed payouts to connected accounts
 *   - radar.early_fraud_warning.created → flag suspicious orders
 *   - customer.subscription.created/updated/deleted → sneaky subscription lifecycle
 *   - invoice.payment_failed → mark subscription past_due
 *   - invoice.paid → confirm subscription renewal
 *
 * IDEMPOTENT: Uses stripe_events table to deduplicate.
 */

import { applyEventDisputeHold } from "../_shared/owner-dispute-policy.ts";
import { withSentry, captureEdge } from "../_shared/sentry.ts";
import {
  checkoutFailureLabel,
  classifyPaymentIntentFailure,
  type CheckoutFailureReason,
} from "../_shared/checkout-failure.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { computePayoutReleaseAt } from "../_shared/business-days.ts";
import { createSignedQrPayload } from "../_shared/hmac-qr.ts";
import { issuePaidTicketsAtomically, paidTicketAmount } from "../_shared/paid-ticket-issuance.ts";
import { notifyEventOrganizers } from "../_shared/notify-event-organizers.ts";
import { notifyNextWaitlister } from "../_shared/notify-waitlisters.ts";
import { voidWalletPass } from "../_shared/wallet-push.ts";
import { asyncSettlementHoldExpiresAt } from "../_shared/async-settlement.ts";
import {
  recordPromoterEarning,
  recordPromoterReversal,
  upsertOrderMoneyState,
} from "../_shared/order-state.ts";
import { handleCartPaymentIntentSucceeded } from "../_shared/cart-issuance.ts";
import {
  issueTicketsForCheckoutSession,
} from "../_shared/session-issuance.ts";
import { deliverTicketBundleEmail } from "../_shared/ticket-email-delivery.ts";
import {
  syncOrderStripeProcessingFeeSafely,
  type StripeFeeSyncRefs,
} from "../_shared/stripe-processing-fee.ts";
import {
  parseDoorSaleMetadata,
  doorGuestTicketBase,
} from "../_shared/door-sale.ts";

/**
 * Baseline §4 mitigation: one row per user in membership_subscriptions
 * means a webhook from the other rail silently overwrites `rail` on a
 * currently-active row. The silent overwrite stays the policy — this alert
 * (Sentry + console) is the mitigation. Only needed where the incoming rail
 * is fixed (`web_stripe` on the created/updated path); the cancel /
 * past_due / invoice.paid membership paths read the existing row and pass
 * its own rail back, so no flip is possible there. Called only on write
 * paths; never blocks the write (captureEdge never throws).
 */
async function alertIfMembershipRailFlip(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  userId: string,
  newRail: string,
  newPlanKey: string,
  eventType: string,
  eventId: string,
): Promise<void> {
  const { data: existing } = await supabase
    .from("membership_subscriptions")
    .select("rail, status, plan_key")
    .eq("user_id", userId)
    .maybeSingle();
  if (!existing || existing.rail === newRail) return;
  if (!["active", "trialing", "past_due"].includes(existing.status)) return;
  const msg =
    `[rail-flip] user_id=${userId} rail ${existing.rail}→${newRail} ` +
    `plan_key ${existing.plan_key}→${newPlanKey}`;
  console.error(msg);
  await captureEdge(new Error(msg), {
    function: "stripe-webhook",
    "webhook.source": "stripe",
    "event.type": eventType,
    "event.id": eventId,
  });
}

const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") || "";
const STRIPE_WEBHOOK_SECRET_CONNECT =
  Deno.env.get("STRIPE_WEBHOOK_SECRET_CONNECT") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
// Stripe signature verification (manual HMAC for Deno)
async function verifyStripeSignature(
  payload: string,
  sigHeader: string,
  secret: string,
): Promise<boolean> {
  try {
    const parts = sigHeader
      .split(",")
      .reduce((acc: Record<string, string>, part: string) => {
        const [k, v] = part.split("=");
        acc[k.trim()] = v;
        return acc;
      }, {});

    const timestamp = parts["t"];
    const signature = parts["v1"];
    if (!timestamp || !signature) return false;

    // Tolerance: 5 minutes
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - parseInt(timestamp)) > 300) return false;

    const signedPayload = `${timestamp}.${payload}`;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(signedPayload),
    );
    const expected = Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    return expected === signature;
  } catch (err) {
    console.error("[stripe-webhook] Signature verification error:", err);
    return false;
  }
}


/**
 * Only attach a failure reason to an order that is STILL failed. A paid
 * success/retry can win between the guarded Stripe status RPC and this write.
 * Unknown legacy failures stay unclassified. Never persist raw error messages.
 */
async function annotateCheckoutFailure(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  orderId: string,
  reason: CheckoutFailureReason,
  safeCode: string | null = null,
): Promise<void> {
  const { data, error } = await supabase.from("orders")
    .update({ checkout_failure_reason: reason, checkout_failure_code: safeCode })
    .eq("id", orderId)
    .eq("status", "payment_failed")
    .select("id");
  if (error) {
    console.error("[stripe-webhook] Failed to record checkout diagnosis:", error);
    return;
  }
  if (!data?.length) return;
  await supabase.from("order_timeline").insert({
    order_id: orderId,
    type: "payment_failed",
    label: checkoutFailureLabel(reason),
    detail: safeCode ? `Stripe code: ${safeCode}` : "No payment was captured",
  });
}

Deno.serve(withSentry("stripe-webhook", async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Hard-fail if no webhook secret is configured — never skip signature verification.
  // A missing secret means anyone could POST fake events and issue tickets, grant access,
  // or trigger refunds without paying.
  if (!STRIPE_WEBHOOK_SECRET && !STRIPE_WEBHOOK_SECRET_CONNECT) {
    console.error(
      "[stripe-webhook] No webhook secret configured (STRIPE_WEBHOOK_SECRET or STRIPE_WEBHOOK_SECRET_CONNECT) — rejecting request",
    );
    return new Response("Webhook secret not configured", { status: 500 });
  }

  const body = await req.text();
  const sigHeader = req.headers.get("stripe-signature") || "";

  // Two destinations send to this endpoint — one for "Your account" platform
  // events (payments, refunds, subscriptions), one for "Connected accounts"
  // events (account.updated, host payouts). Each destination has its own
  // signing secret, so we try both in order.
  let valid = false;
  if (STRIPE_WEBHOOK_SECRET) {
    valid = await verifyStripeSignature(body, sigHeader, STRIPE_WEBHOOK_SECRET);
  }
  if (!valid && STRIPE_WEBHOOK_SECRET_CONNECT) {
    valid = await verifyStripeSignature(
      body,
      sigHeader,
      STRIPE_WEBHOOK_SECRET_CONNECT,
    );
  }
  if (!valid) {
    console.error("[stripe-webhook] Invalid signature");
    return new Response("Invalid signature", { status: 400 });
  }

  const event = JSON.parse(body);
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
  });

  // ── Idempotency check ──────────────────────────────────────
  const { error: dupeError } = await supabase
    .from("stripe_events")
    .insert({ event_id: event.id, event_type: event.type })
    .single();

  if (dupeError?.code === "23505") {
    // Skip ONLY if the first attempt finished. A row with processed_at NULL
    // means we threw mid-processing and Stripe is retrying — swallowing that
    // retry would drop the transition permanently (the retry-into-skip trap
    // noted at the top of this file).
    const { data: priorEvent } = await supabase
      .from("stripe_events")
      .select("processed_at")
      .eq("event_id", event.id)
      .maybeSingle();
    if (priorEvent?.processed_at) {
      console.log("[stripe-webhook] Duplicate event, skipping:", event.id);
      return new Response(JSON.stringify({ received: true, duplicate: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    console.log(
      "[stripe-webhook] Retry of unfinished event, reprocessing:",
      event.id,
    );
  }

  console.log("[stripe-webhook] Processing:", event.type, event.id);

  // Stripe event.created — the ordering signal for the orders monotonic
  // guard (upsert_order_money_state) and the membership guard.
  const eventCreatedAt = new Date(event.created * 1000).toISOString();

  // Set by a case that paid for event tickets. Synced after the event is
  // marked processed so a Stripe read can never delay or fail issuance.
  let stripeFeeSyncRefs: StripeFeeSyncRefs | null = null;

  try {
    await linkSettlementWebhookPayment(supabase, event.data.object, event.type);
    switch (event.type) {
      // async_payment_succeeded is the settlement completion for delayed
      // methods (ACH / bank transfer): the session object carries the
      // same metadata, and payment_status is 'paid' by then, so it falls
      // through into the same issuance path as completed.
      case "checkout.session.async_payment_succeeded":
      case "checkout.session.completed": {
        const session = event.data.object;
        const metadata = session.metadata || {};

        if (metadata.type === "event_ticket") {
          // ── Async settlement gate ────────────────────────
          // For delayed methods (us_bank_account / customer_balance) the
          // session completes with payment_status='unpaid' while funds
          // are in flight for days. Do NOT issue tickets yet: flip the
          // hold to its async_settlement shape (days-scale expiry per
          // 20260806100500), stamp the PI onto the order (guarded RPC),
          // and wait for checkout.session.async_payment_succeeded.
          if (session.payment_status && session.payment_status !== "paid") {
            await supabase
              .from("ticket_holds")
              .update({
                hold_kind: "async_settlement",
                expires_at: asyncSettlementHoldExpiresAt(),
              })
              .eq("payment_intent_id", session.id)
              .eq("status", "active");

            const { data: pendingOrder } = await supabase
              .from("orders")
              .select("id")
              .eq("stripe_checkout_session_id", session.id)
              .maybeSingle();

            if (pendingOrder) {
              await upsertOrderMoneyState(supabase, {
                orderId: pendingOrder.id,
                status: "payment_pending",
                eventCreatedAt,
                stripePaymentIntentId: session.payment_intent ?? null,
              });
              await supabase.from("order_timeline").insert({
                order_id: pendingOrder.id,
                type: "payment_authorized",
                label: "Payment processing",
                detail:
                  "Bank payment submitted; tickets issue when funds settle",
              });
            }

            console.log(
              "[stripe-webhook] Session completed unpaid (async settlement pending):",
              session.id,
            );
            break;
          }

          // ── Issue tickets ────────────────────────────────
          // The paid allocation RPC serializes payment ownership, ticket rows,
          // inventory and holds. Replays repair money-state/delivery only.
          await issueTicketsForCheckoutSession(supabase, session, {
            eventCreatedAt,
            logPrefix: "[stripe-webhook]",
          });
          // Fee sync runs after the switch, once issuance has succeeded.
          stripeFeeSyncRefs = {
            paymentIntentId: typeof session.payment_intent === "string"
              ? session.payment_intent
              : session.payment_intent?.id ?? null,
            checkoutSessionId: session.id,
          };
        } else if (metadata.type === "sneaky_access") {
          // ── Grant sneaky link access ─────────────────────
          const { error: accessError } = await supabase
            .from("sneaky_access")
            .upsert({
              session_id: metadata.session_id,
              user_id: metadata.user_id,
              amount_cents: 299,
              stripe_checkout_session_id: session.id,
              stripe_payment_intent_id: session.payment_intent,
            });

          if (accessError) {
            console.error("[stripe-webhook] Sneaky access error:", accessError);
            throw accessError;
          }
          // Create order for sneaky access purchase
          await supabase.from("orders").insert({
            user_id: metadata.user_id,
            type: "sneaky_access",
            status: "paid",
            subtotal_cents: 299,
            total_cents: 299,
            stripe_checkout_session_id: session.id,
            stripe_payment_intent_id: session.payment_intent,
            paid_at: new Date().toISOString(),
          });

          console.log(
            `[stripe-webhook] Granted sneaky access for session ${metadata.session_id}`,
          );
        } else if (metadata.type === "ticket_upgrade") {
          // ── Upgrade existing ticket to a higher tier ──────
          const ticketId = metadata.ticket_id;
          const newTicketTypeId = metadata.new_ticket_type_id;
          const eventId = parseInt(metadata.event_id);
          const amountCents = session.amount_total || 0;

          // Fetch old ticket to capture the previous tier for quantity rollback
          const { data: oldTicket } = await supabase
            .from("tickets")
            .select("ticket_type_id, purchase_amount_cents")
            .eq("id", ticketId)
            .single();
          const oldTicketTypeId = oldTicket?.ticket_type_id;

          // Fetch the new ticket type to get full price
          const { data: newType } = await supabase
            .from("ticket_types")
            .select("price_cents")
            .eq("id", newTicketTypeId)
            .single();

          // Update the existing ticket: new type + cumulative amount + stay active
          const prevPaid = oldTicket?.purchase_amount_cents || 0;
          const { error: upgradeError } = await supabase
            .from("tickets")
            .update({
              ticket_type_id: newTicketTypeId,
              purchase_amount_cents: prevPaid + amountCents,
              stripe_checkout_session_id: session.id,
              stripe_payment_intent_id: session.payment_intent,
            })
            .eq("id", ticketId);

          if (upgradeError) {
            console.error(
              "[stripe-webhook] Ticket upgrade error:",
              upgradeError,
            );
            throw upgradeError;
          }

          // Void old wallet pass — tier has changed, the old pass shows stale tier info
          await voidWalletPass(supabase, ticketId);

          // Decrement quantity_sold on the OLD tier
          if (oldTicketTypeId && oldTicketTypeId !== newTicketTypeId) {
            const { data: oldTt } = await supabase
              .from("ticket_types")
              .select("quantity_sold")
              .eq("id", oldTicketTypeId)
              .single();
            await supabase
              .from("ticket_types")
              .update({
                quantity_sold: Math.max(0, (oldTt?.quantity_sold || 1) - 1),
              })
              .eq("id", oldTicketTypeId);
          }

          // Increment quantity_sold on the new tier
          const { data: tt } = await supabase
            .from("ticket_types")
            .select("quantity_sold")
            .eq("id", newTicketTypeId)
            .single();
          await supabase
            .from("ticket_types")
            .update({ quantity_sold: (tt?.quantity_sold || 0) + 1 })
            .eq("id", newTicketTypeId);

          console.log(
            `[stripe-webhook] Upgraded ticket ${ticketId}: ${oldTicketTypeId} → ${newTicketTypeId} for event ${eventId}`,
          );
        }
        break;
      }

      case "payment_intent.succeeded": {
        // Native PaymentSheet flow — PaymentIntent succeeded
        const pi = event.data.object;
        const piMetadata = pi.metadata || {};

        if (piMetadata.type === "cart_checkout" || piMetadata.type === "event_ticket") {
          // Deferred until after issuance; see the post-switch block.
          stripeFeeSyncRefs = { paymentIntentId: pi.id };
        }

        if (piMetadata.type === "cart_checkout") {
          // Match the reconciler's protection: an expired hold on a delayed
          // delivery must never turn a paid buyer into an automatic refund.
          const issued = await handleCartPaymentIntentSucceeded(supabase, pi, {
            eventCreatedAt,
          });
          if (!issued) throw new Error("Paid cart issuance needs recovery");
        } else if (piMetadata.type === "event_ticket") {
          const piEventId = parseInt(piMetadata.event_id);
          const piTicketTypeId = piMetadata.ticket_type_id;
          const piQuantity = parseInt(piMetadata.quantity) || 1;

          // Door POS sale? metadata.is_door_sale flips the buyer identity
          // to guest_email; the staff id stays on the order, never the
          // ticket.
          const door = parseDoorSaleMetadata(piMetadata);
          // Hosted guest checkout also stamps event_ticket on its PI, but its
          // full quantity/identity contract belongs to the Checkout Session.
          // Never route that second event through native/door issuance.
          if (!door.isDoorSale && piMetadata.guest_email && !piMetadata.user_id) {
            console.log("[stripe-webhook] Hosted guest PI waits for session fulfillment:", pi.id);
            break;
          }
          const piUserId = door.isDoorSale ? null : piMetadata.user_id;

          // Resolve the order up front — tickets stamp the authoritative
          // order_id link and the email bundle needs the order.
          const { data: piOrder, error: piOrderError } = await supabase
            .from("orders")
            .select("id, ticket_email_status")
            .eq("stripe_payment_intent_id", pi.id)
            .maybeSingle();

          if (piOrderError) throw piOrderError;
          if (!piOrder) throw new Error("Paid ticket order is not available yet");

          // Issue tickets with HMAC-signed QR payloads
          const piTicketRows = [];
          for (let i = 0; i < piQuantity; i++) {
            const ticketUuid = crypto.randomUUID();
            const { qrToken, qrPayload } = await createSignedQrPayload(
              ticketUuid,
              piEventId,
            );
            const base = door.isDoorSale && door.guestEmail
              ? doorGuestTicketBase.build({
                  eventId: piEventId,
                  ticketTypeId: piTicketTypeId,
                  guestEmail: door.guestEmail,
                  guestName: door.guestName,
                  paymentIntentId: pi.id,
                  quantity: piQuantity,
                  amountCents: pi.amount || 0,
                  index: i,
                })
              : {
                  event_id: piEventId,
                  ticket_type_id: piTicketTypeId,
                  user_id: piUserId,
                  status: "active",
                  stripe_payment_intent_id: pi.id,
                  purchase_amount_cents: paidTicketAmount(pi.amount, piQuantity, i),
                  order_index: i + 1,
                  order_count: piQuantity,
                };
            piTicketRows.push({
              ...base,
              id: ticketUuid,
              qr_token: qrToken,
              qr_payload: qrPayload,
              order_id: piOrder?.id ?? null,
            });
          }

          const allocation = await issuePaidTicketsAtomically(supabase, {
            orderId: piOrder.id,
            ticketTypeId: piTicketTypeId,
            paymentIntentId: pi.id,
            checkoutSessionId: null,
            amountCents: pi.amount,
            ticketRows: piTicketRows,
          });
          if (allocation.terminal) break;
          const piAlreadyIssued = allocation.duplicate;

          // Update order → paid + add timeline (order resolved above).
          const piOrderRow = piOrder;
          if (piOrderRow) {
            let piPmBrand = null;
            let piPmLast4 = null;
            if (pi.latest_charge) {
              try {
                const piChargeRes = await fetch(
                  `https://api.stripe.com/v1/charges/${pi.latest_charge}`,
                  {
                    headers: {
                      Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY") || ""}`,
                    },
                  },
                );
                const piCharge = await piChargeRes.json();
                piPmBrand =
                  piCharge.payment_method_details?.card?.brand || null;
                piPmLast4 =
                  piCharge.payment_method_details?.card?.last4 || null;
              } catch (e) {
                console.error("[stripe-webhook] PM detail fetch error:", e);
              }
            }

            // Guarded money-state write (monotonic on event.created).
            await upsertOrderMoneyState(supabase, {
              orderId: piOrderRow.id,
              status: "paid",
              eventCreatedAt,
              stripePaymentIntentId: pi.id,
              paymentMethodBrand: piPmBrand,
              paymentMethodLast4: piPmLast4,
              paidAt: new Date().toISOString(),
            }, { throwOnError: true });

            // The real delivery helper requires a persisted paid order.
            // Retry unsent bundles after a crash, but never send refunded orders.
            if (door.isDoorSale && door.guestEmail) {
              await deliverTicketBundleEmail(supabase, piOrderRow.id, {
                kind: piAlreadyIssued ? "retry" : "fulfillment",
                logPrefix: "[stripe-webhook]",
              });
            }

            if (!piAlreadyIssued) {
              await supabase.from("order_timeline").insert([
                {
                  order_id: piOrderRow.id,
                  type: "payment_authorized",
                  label: "Payment authorized",
                },
                {
                  order_id: piOrderRow.id,
                  type: "payment_captured",
                  label: "Payment captured",
                  detail: `${piQuantity} ticket(s) issued`,
                },
              ]);

            }

            // Promoter attribution + rev-share earning (WS-4) —
            // idempotent on replay.
            await recordPromoterEarning(
              supabase,
              piOrderRow.id,
              piMetadata.dvnt_promoter_code || null,
            );
          }

          console.log(
            `[stripe-webhook] PI succeeded: ${piAlreadyIssued ? "recovered" : "issued"} ${piQuantity} tickets for event ${piEventId}`,
          );
        } else if (piMetadata.type === "ticket_upgrade") {
          // ── Upgrade existing ticket to a higher tier (PaymentSheet) ──
          const upTicketId = piMetadata.ticket_id;
          const upNewTypeId = piMetadata.new_ticket_type_id;
          const upEventId = parseInt(piMetadata.event_id);
          const upPaidCents = pi.amount || 0;

          const { data: upOldTicket } = await supabase
            .from("tickets")
            .select("ticket_type_id, purchase_amount_cents")
            .eq("id", upTicketId)
            .single();
          const upOldTypeId = upOldTicket?.ticket_type_id;

          const { data: upNewType } = await supabase
            .from("ticket_types")
            .select("price_cents, name")
            .eq("id", upNewTypeId)
            .single();

          const upPrevPaid = upOldTicket?.purchase_amount_cents || 0;

          const { error: upError } = await supabase
            .from("tickets")
            .update({
              ticket_type_id: upNewTypeId,
              purchase_amount_cents: upPrevPaid + upPaidCents,
              stripe_payment_intent_id: pi.id,
              updated_at: new Date().toISOString(),
            })
            .eq("id", upTicketId);

          if (upError) {
            console.error("[stripe-webhook] ticket_upgrade PI error:", upError);
            throw upError;
          }

          // Increment quantity_sold on the new tier, decrement on the old
          if (upNewTypeId) {
            const { data: ntRow } = await supabase
              .from("ticket_types")
              .select("quantity_sold")
              .eq("id", upNewTypeId)
              .single();
            await supabase
              .from("ticket_types")
              .update({ quantity_sold: (ntRow?.quantity_sold || 0) + 1 })
              .eq("id", upNewTypeId);
          }
          if (upOldTypeId) {
            const { data: otRow } = await supabase
              .from("ticket_types")
              .select("quantity_sold")
              .eq("id", upOldTypeId)
              .single();
            await supabase
              .from("ticket_types")
              .update({
                quantity_sold: Math.max(0, (otRow?.quantity_sold || 0) - 1),
              })
              .eq("id", upOldTypeId);
          }

          console.log(
            `[stripe-webhook] Ticket ${upTicketId} upgraded to type ${upNewTypeId} for event ${upEventId} via PI ${pi.id}`,
          );
        }
        break;
      }

      case "checkout.session.expired": {
        // A timed-out hosted Checkout is NOT evidence of a declined card.
        // Keep the existing money status for backwards compatibility, but
        // stamp an accurate reason and a timeline event only on a pending CAS.
        const expiredSession = event.data.object;
        await supabase.from("ticket_holds")
          .update({ status: "expired" })
          .eq("payment_intent_id", expiredSession.id)
          .eq("status", "active");

        const { data: expiredOrders, error: expireError } = await supabase
          .from("orders")
          .update({
            status: "payment_failed",
            checkout_failure_reason: "checkout_expired",
            checkout_failure_code: null,
            updated_at: new Date().toISOString(),
          })
          .eq("stripe_checkout_session_id", expiredSession.id)
          .eq("status", "payment_pending")
          .select("id");

        if (expireError) {
          console.error("[stripe-webhook] Checkout expiry update failed:", expireError);
        }
        for (const order of expiredOrders || []) {
          await supabase.from("order_timeline").insert({
            order_id: order.id,
            type: "payment_failed",
            label: "Checkout expired",
            detail: "Hosted Checkout session expired without payment",
          });
        }

        console.log("[stripe-webhook] Checkout expired, hold released:", expiredSession.id);
        break;
      }

      case "checkout.session.async_payment_failed": {
        // Delayed payment (ACH / bank transfer) failed after the session
        // completed — release the async_settlement hold early (per the
        // 20260806100500 release contract) and fail the order through
        // the guarded write.
        const failedSession = event.data.object;

        await supabase
          .from("ticket_holds")
          .update({ status: "expired" })
          .eq("payment_intent_id", failedSession.id)
          .eq("status", "active");

        const { data: failedSessionOrder } = await supabase
          .from("orders")
          .select("id")
          .eq("stripe_checkout_session_id", failedSession.id)
          .maybeSingle();

        if (failedSessionOrder) {
          const applied = await upsertOrderMoneyState(supabase, {
            orderId: failedSessionOrder.id,
            status: "payment_failed",
            eventCreatedAt,
            stripePaymentIntentId: failedSession.payment_intent ?? null,
          });
          if (applied) {
            await annotateCheckoutFailure(
              supabase, failedSessionOrder.id, "async_payment_failed",
            );
          }
        }

        console.log(
          "[stripe-webhook] Async payment failed, hold released:",
          failedSession.id,
        );
        break;
      }

      case "payment_intent.payment_failed": {
        // Release hold on failed payment
        const failedPi = event.data.object;
        const failedMetadata = failedPi.metadata || {};
        const diagnosis = classifyPaymentIntentFailure(failedPi);

        if (failedMetadata.type === "cart_checkout" && failedMetadata.cart_id) {
          // A failed attempt is not a canceled PaymentIntent: the buyer may
          // retry this same PI. Keep its hold and pending order recoverable.
          // CAS prevents a late/duplicate failure from touching paid/refunded
          // orders or a cart which has moved to a different PaymentIntent.
          const { data: pending, error } = await supabase.from("orders")
            .update({
              checkout_failure_reason: diagnosis.reason,
              checkout_failure_code: diagnosis.code,
            })
            .eq("cart_id", failedMetadata.cart_id)
            .eq("stripe_payment_intent_id", failedPi.id)
            .eq("status", "payment_pending")
            .select("id");
          if (error) throw error;
          if (pending?.length) {
            await supabase.from("order_timeline").insert({
              order_id: pending[0].id,
              type: "payment_attempt_failed",
              label: "Payment attempt not completed",
              detail: "The buyer can retry payment; inventory remains held until its existing deadline.",
            });
          }
          console.log("[stripe-webhook] Cart payment attempt failed; hold preserved");
          break;
        }

        await supabase
          .from("ticket_holds")
          .update({ status: "expired" })
          .eq("payment_intent_id", failedPi.id)
          .eq("status", "active");

        // Guarded money-state write. ACH returns / late bank failures on
        // an async order land here too — the hold release above (PI-keyed)
        // plus the session-keyed release below cover both rails.
        const { data: failedOrder } = await supabase
          .from("orders")
          .select("id, stripe_checkout_session_id")
          .eq("stripe_payment_intent_id", failedPi.id)
          .maybeSingle();
        if (failedOrder) {
          const applied = await upsertOrderMoneyState(supabase, {
            orderId: failedOrder.id,
            status: "payment_failed",
            eventCreatedAt,
          });
          if (applied) {
            await annotateCheckoutFailure(
              supabase, failedOrder.id, diagnosis.reason, diagnosis.code,
            );
          }
          // Session-rail holds are keyed by the Checkout Session id, not
          // the PI id — release those too (async_settlement holds).
          if (failedOrder.stripe_checkout_session_id) {
            await supabase
              .from("ticket_holds")
              .update({ status: "expired" })
              .eq("payment_intent_id", failedOrder.stripe_checkout_session_id)
              .eq("status", "active");
          }
        }

        console.log(
          "[stripe-webhook] Payment failed, hold released for PI:",
          failedPi.id,
        );
        break;
      }

      case "payment_intent.processing": {
        // Async payment methods (e.g. bank debits) confirm now and settle
        // later. Defensive plumbing only — no new payment method is enabled
        // here. The order stays `payment_pending` (holds untouched); a later
        // payment_intent.succeeded / payment_failed resolves it. We record
        // provenance so a multi-day settlement window doesn't strand the
        // order silently. Replay-safe via the stripe_events dedup above.
        const processingPi = event.data.object;
        const processingMetadata = processingPi.metadata || {};

        // ── Async-settlement hold extension ─────────────────────
        // A processing PI means funds are in flight for days; the
        // minutes-scale checkout hold must not lapse mid-settlement.
        // Flip PI-keyed ticket_holds to hold_kind='async_settlement'
        // with a days-scale expiry (20260806100500 contract), and push
        // out cart_holds on the cart rail. Idempotent: re-running just
        // re-stamps the same shape.
        await supabase
          .from("ticket_holds")
          .update({
            hold_kind: "async_settlement",
            expires_at: asyncSettlementHoldExpiresAt(),
          })
          .eq("payment_intent_id", processingPi.id)
          .eq("status", "active");

        if (
          processingMetadata.type === "cart_checkout" &&
          processingMetadata.cart_id
        ) {
          await supabase
            .from("cart_holds")
            .update({ expires_at: asyncSettlementHoldExpiresAt() })
            .eq("cart_id", processingMetadata.cart_id)
            .eq("released", false)
            .gt("expires_at", new Date().toISOString());
        }

        const { data: processingOrder } =
          processingMetadata.type === "cart_checkout" &&
          processingMetadata.cart_id
            ? await supabase
                .from("orders")
                .select("id")
                .eq("cart_id", processingMetadata.cart_id)
                .eq("status", "payment_pending")
                .maybeSingle()
            : await supabase
                .from("orders")
                .select("id")
                .eq("stripe_payment_intent_id", processingPi.id)
                .eq("status", "payment_pending")
                .maybeSingle();

        if (processingOrder) {
          // Cart completion owns its money state atomically. A SELECT of a
          // pending order followed by a separate status RPC can race success
          // and downgrade paid -> pending; processing is only provenance here.
          if (processingMetadata.type !== "cart_checkout") {
            await upsertOrderMoneyState(supabase, {
              orderId: processingOrder.id,
              status: "payment_pending",
              eventCreatedAt,
              stripePaymentIntentId: processingPi.id,
            });
          }
          await supabase.from("order_timeline").insert({
            order_id: processingOrder.id,
            type: "payment_processing",
            label: "Payment processing",
            detail: `Async payment method submitted; awaiting settlement (PI ${processingPi.id})`,
          });
        }

        console.log(
          "[stripe-webhook] Payment processing (async settlement pending):",
          processingPi.id,
        );
        break;
      }

      case "charge.refunded": {
        const charge = event.data.object;
        const paymentIntent = charge.payment_intent;
        const settlementRefundOrders = new Set(await holdSettlementPayment(supabase,
          typeof paymentIntent === "string" ? paymentIntent : paymentIntent?.id || null, event.id, "refund"));
        const refundObjects = Array.isArray(charge.refunds?.data)
          ? charge.refunds.data
          : [];
        const refundedLineItemIds = Array.from(
          new Set(
            refundObjects
              .map(
                (refund: any) =>
                  refund?.metadata?.cart_line_item_id ||
                  refund?.metadata?.line_item_id,
              )
              .filter(Boolean),
          ),
        );
        const stripeRefundIds = refundObjects
          .map((refund: any) => refund?.id)
          .filter(Boolean);
        // Every cent of the charge is back. Ticket-level scoping from refund
        // metadata only applies while part of the charge is still kept.
        const chargeFullyRefunded =
          Number(charge.amount_refunded ?? 0) >= Number(charge.amount ?? 0) &&
          Number(charge.amount ?? 0) > 0;

        if (paymentIntent) {
          let toRefund: any[] = [];

          if (refundedLineItemIds.length > 0) {
            for (const refund of refundObjects) {
              const lineItemId =
                refund?.metadata?.cart_line_item_id ||
                refund?.metadata?.line_item_id;
              const cartId = refund?.metadata?.cart_id;
              if (!lineItemId || !cartId || !refund?.amount || !refund?.id) {
                continue;
              }

              const { data: applied, error: applyError } = await supabase.rpc(
                "cart_apply_line_refund",
                {
                  p_cart_id: cartId,
                  p_line_item_id: lineItemId,
                  p_stripe_refund_id: refund.id,
                  p_amount_cents: refund.amount,
                  p_idempotency_key: `cart_line_refund_${lineItemId}_${refund.amount}`,
                },
              );
              if (applyError) {
                console.error(
                  "[stripe-webhook] Cart line refund sync error:",
                  applyError,
                );
                continue;
              }
              if (Array.isArray(applied?.ticketRows)) {
                toRefund = toRefund.concat(applied.ticketRows);
              }
            }
          } else {
            // Pull tickets BEFORE flipping them so we keep event_id +
            // ticket_type_id to decrement inventory and notify waitlisters.
            //
            // Scope to metadata[ticket_id] when the refund names one.
            // ticket-refund and bulk-refund-tickets both refund a SINGLE
            // ticket, and several tickets can share one PaymentIntent — so
            // refunding 1 of a buyer's 3 passes used to flip all 3 to
            // 'refunded' (and decrement quantity_sold by 3) while returning
            // money for only one of them.
            //
            // A FULL refund ignores that scoping. organizer-refund refunds the
            // whole PaymentIntent and names one ticket for the audit trail;
            // scoping there left the buyer's other tickets active after all of
            // their money was returned.
            const refundedTicketIds = chargeFullyRefunded
              ? []
              : Array.from(
                  new Set(
                    refundObjects
                      .map((refund: any) => refund?.metadata?.ticket_id)
                      .filter(Boolean),
                  ),
                );

            let legacyQuery = supabase
              .from("tickets")
              .select("id, event_id, ticket_type_id")
              .eq("stripe_payment_intent_id", paymentIntent)
              .eq("status", "active");
            if (refundedTicketIds.length > 0) {
              legacyQuery = legacyQuery.in("id", refundedTicketIds);
            }
            const { data: legacyToRefund } = await legacyQuery;
            toRefund = legacyToRefund || [];

            let updateQuery = supabase
              .from("tickets")
              .update({ status: "refunded" })
              .eq("stripe_payment_intent_id", paymentIntent)
              .eq("status", "active");
            if (refundedTicketIds.length > 0) {
              updateQuery = updateQuery.in("id", refundedTicketIds);
            }
            const { error: refundError } = await updateQuery;

            if (refundError) {
              console.error(
                "[stripe-webhook] Refund update error:",
                refundError,
              );
            }
          }

          // Tally refunds per tier + decrement quantity_sold so the
          // freed seats show as available. Then fire one waitlist
          // promotion per freed seat.
          if (toRefund && toRefund.length > 0) {
            const perTier = new Map<string, number>();
            for (const t of toRefund) {
              const key = String(t.ticket_type_id);
              perTier.set(key, (perTier.get(key) ?? 0) + 1);
            }
            for (const [typeId, count] of perTier) {
              const { data: tt } = await supabase
                .from("ticket_types")
                .select("quantity_sold, name, event_id")
                .eq("id", typeId)
                .maybeSingle();
              if (!tt) continue;
              await supabase
                .from("ticket_types")
                .update({
                  quantity_sold: Math.max(0, (tt.quantity_sold ?? 0) - count),
                })
                .eq("id", typeId);
              const { data: ev } = await supabase
                .from("events")
                .select("title")
                .eq("id", tt.event_id)
                .maybeSingle();
              for (let i = 0; i < count; i++) {
                await notifyNextWaitlister(supabase, {
                  eventId: tt.event_id,
                  ticketTypeId: typeId,
                  tierName: tt.name,
                  eventTitle: ev?.title ?? null,
                });
              }
            }
          }

          // Void wallet passes for refunded tickets. Same scoping rule as the
          // status flip above — a partial refund must not kill the passes for
          // the tickets that were NOT refunded.
          const walletTicketIds = chargeFullyRefunded
            ? []
            : Array.from(
                new Set(
                  refundObjects
                    .map((refund: any) => refund?.metadata?.ticket_id)
                    .filter(Boolean),
                ),
              );
          let refundedTicketsQuery = supabase
            .from("tickets")
            .select("id")
            .eq("stripe_payment_intent_id", paymentIntent)
            .eq("status", "refunded");
          if (refundedLineItemIds.length > 0) {
            refundedTicketsQuery = refundedTicketsQuery.in(
              "cart_line_item_id",
              refundedLineItemIds,
            );
          } else if (walletTicketIds.length > 0) {
            refundedTicketsQuery = refundedTicketsQuery.in(
              "id",
              walletTicketIds,
            );
          }
          const { data: refundedTickets } = await refundedTicketsQuery;
          if (refundedTickets) {
            for (const t of refundedTickets) {
              await voidWalletPass(supabase, t.id);
            }
          }

          // Add-on purchases on a cart charge. When the whole charge is back
          // (organizer-refund, event-cancel, a dashboard refund) the add-on
          // money is back too, whatever the refund metadata names. The SQL
          // flips only rows not already refunded, so a retry or an earlier
          // line refund cannot return stock twice.
          if (charge.amount_refunded >= charge.amount) {
            const { data: refundedCart } = await supabase
              .from("carts")
              .select("id")
              .eq("stripe_pi_id", paymentIntent)
              .maybeSingle();
            if (refundedCart?.id) {
              const { error: addonRefundError } = await supabase.rpc(
                "refund_order_addons_for_cart",
                { p_cart_id: refundedCart.id },
              );
              if (addonRefundError) {
                console.error(
                  "[stripe-webhook] Add-on refund sync error:",
                  addonRefundError,
                );
              }
            }
          }

          // Update order status + add timeline
          const { data: refundedOrder } = await supabase
            .from("orders")
            .select("id")
            .eq("stripe_payment_intent_id", paymentIntent)
            .single();

          if (refundedOrder) {
            const isFullRefund = charge.amount_refunded >= charge.amount;
            // Guarded money-state write (monotonic on event.created).
            await upsertOrderMoneyState(supabase, {
              orderId: refundedOrder.id,
              status: isFullRefund ? "refunded" : "partially_refunded",
              eventCreatedAt,
              refundedAt: new Date().toISOString(),
            });

            await supabase.from("order_timeline").insert({
              order_id: refundedOrder.id,
              type: "refund_processed",
              label: isFullRefund
                ? "Full refund processed"
                : "Partial refund processed",
              detail: `$${(charge.amount_refunded / 100).toFixed(2)} refunded`,
            });

            // Update any pending refund requests to processed
            await supabase
              .from("refund_requests")
              .update({
                status: "processed",
                resolved_at: new Date().toISOString(),
              })
              .eq("order_id", refundedOrder.id)
              .eq("status", "pending");

            // Promoter rev-share reversal (WS-4) — full clawback of the
            // order's earning, idempotent via (order_id, 'reversal').
            if (!settlementRefundOrders.has(refundedOrder.id)) await recordPromoterReversal(supabase, refundedOrder.id);
          }

          console.log(
            "[stripe-webhook] Refunded tickets for PI:",
            paymentIntent,
          );
        }
        break;
      }

      case "charge.dispute.created": {
        const dispute = event.data.object;
        const paymentIntent = dispute.payment_intent;
        await holdSettlementPayment(supabase, typeof paymentIntent === "string" ? paymentIntent : paymentIntent?.id || null, event.id, "dispute");

        if (paymentIntent) {
          // Find the event via ticket
          const { data: ticket } = await supabase
            .from("tickets")
            .select("event_id")
            .eq("stripe_payment_intent_id", paymentIntent)
            .limit(1)
            .single();

          if (ticket?.event_id) {
            // Update order status + add timeline
            const { data: disputedOrder, error: disputedOrderError } = await supabase
              .from("orders")
              .select("id")
              .eq("stripe_payment_intent_id", paymentIntent)
              .single();

            if (disputedOrderError || !disputedOrder) {
              throw disputedOrderError || new Error("Disputed order requires reconciliation");
            }
            if (disputedOrder) {
              const { data: disputeWrite, error: disputeWriteError } = await supabase
                .from("orders")
                .update({
                  status: "disputed",
                  updated_at: new Date().toISOString(),
                })
                .eq("id", disputedOrder.id).select("id");
              if (disputeWriteError) throw disputeWriteError;
              if (!disputeWrite || disputeWrite.length !== 1) {
                throw new Error("Disputed order marker was not persisted");
              }

              await supabase.from("order_timeline").insert({
                order_id: disputedOrder.id,
                type: "dispute_opened",
                label: "Dispute opened",
                detail: `Reason: ${dispute.reason || "unknown"}`,
              });
            }

            const eventWideHold = await applyEventDisputeHold(
              supabase, ticket.event_id,
              Deno.env.get("DVNT_PLATFORM_OWNER_AUTH_ID") || "",
            );

            // Notify host + co-hosts
            await notifyEventOrganizers(supabase, ticket.event_id, {
              type: "event_update",
              title: "Dispute opened",
              body: eventWideHold
                ? "A buyer has disputed a charge for your event. Payouts are on hold until resolved."
                : "A buyer has disputed a charge for your event. The disputed order is withheld; other allocations still require settlement safety checks.",
              data: {
                entityType: "event",
                entityId: ticket.event_id,
                disputeId: dispute.id,
                disputeReason: dispute.reason,
              },
            });

            console.log(
              "[stripe-webhook] Dispute recorded; event-wide hold:", eventWideHold,
              ticket.event_id,
            );
          }
        }
        break;
      }

      case "account.updated": {
        const account = event.data.object;
        // WS-6: persist Connect requirements alongside the capability
        // booleans so the payout UI can render actionable next-steps
        // (currently_due / past_due / disabled_reason / deadline) without a
        // live Stripe lookup. Stripe Account.requirements fields:
        // currently_due/past_due = string[], disabled_reason = string|null,
        // current_deadline = unix seconds|null. Columns added in migration
        // 20260807200000_organizer_accounts_requirements.
        const requirements = account.requirements || {};
        const { error: accountError } = await supabase
          .from("organizer_accounts")
          .update({
            charges_enabled: account.charges_enabled,
            payouts_enabled: account.payouts_enabled,
            details_submitted: account.details_submitted,
            requirements_currently_due: Array.isArray(requirements.currently_due)
              ? requirements.currently_due
              : [],
            requirements_past_due: Array.isArray(requirements.past_due)
              ? requirements.past_due
              : [],
            requirements_disabled_reason:
              requirements.disabled_reason ?? null,
            requirements_current_deadline: requirements.current_deadline
              ? new Date(requirements.current_deadline * 1000).toISOString()
              : null,
            updated_at: new Date().toISOString(),
          })
          .eq("stripe_account_id", account.id);

        if (accountError) {
          console.error("[stripe-webhook] Account update error:", accountError);
        }

        // Phase 3: promoter accounts use the same Express account object;
        // keep event_promoters in sync when the connected account is theirs.
        const { error: promoterAccountError } = await supabase
          .from("event_promoters")
          .update({
            charges_enabled: account.charges_enabled,
            payouts_enabled: account.payouts_enabled,
            details_submitted: account.details_submitted,
            updated_at: new Date().toISOString(),
          })
          .eq("stripe_account_id", account.id);

        if (promoterAccountError) {
          console.error(
            "[stripe-webhook] Promoter account update error:",
            promoterAccountError,
          );
        }
        break;
      }

      // ── Sneaky Lynk Subscription Lifecycle ────────────────
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const sub = event.data.object;
        const subMeta = sub.metadata || {};
        const hostId = subMeta.dvnt_user_id;
        const planId = subMeta.plan_id;
        const planKey = subMeta.plan_key;
        const productFamily = subMeta.product_family;

        // DVNT Membership / new Sneaky tiers carry `plan_key` (vs the legacy
        // `plan_id`) → reconcile into membership_subscriptions.
        if (hostId && planKey) {
          const memPriceId = sub.items?.data?.[0]?.price?.id || null;
          const customerId =
            typeof sub.customer === "string"
              ? sub.customer
              : sub.customer?.id || null;
          await alertIfMembershipRailFlip(
            supabase,
            hostId,
            "web_stripe",
            planKey,
            event.type,
            event.id,
          );
          // Monotonic upsert via RPC — refuses to overwrite a row whose
          // `last_event_at` is already newer than this event. Closes the
          // I5 race where a late/replayed canceled lands after active.
          const { data: memApplied, error: memErr } = await supabase.rpc(
            "upsert_membership_subscription",
            {
              p_user_id: hostId,
              p_rail: "web_stripe",
              p_product_family: productFamily || "dvnt_membership",
              p_plan_key: planKey,
              // pause_collection keeps sub.status "active" while invoices
              // stop — entitlement with no payment. Surface it as past_due
              // so is_entitled()'s grace clause governs, not a free ride.
              p_status: sub.pause_collection ? "past_due" : sub.status,
              p_provider_ref: sub.id,
              p_stripe_customer_id: customerId,
              p_stripe_subscription_id: sub.id,
              p_stripe_price_id: memPriceId,
              p_current_period_start: sub.current_period_start
                ? new Date(sub.current_period_start * 1000).toISOString()
                : null,
              p_current_period_end: sub.current_period_end
                ? new Date(sub.current_period_end * 1000).toISOString()
                : null,
              p_cancel_at_period_end: sub.cancel_at_period_end || false,
              p_canceled_at: sub.canceled_at
                ? new Date(sub.canceled_at * 1000).toISOString()
                : null,
              p_event_created_at: new Date(event.created * 1000).toISOString(),
            },
          );
          if (memErr) {
            console.error("[stripe-webhook] membership upsert error:", memErr);
            throw memErr;
          }
          if (memApplied === false) {
            console.log(
              `[stripe-webhook] stale event skipped for ${hostId} (event.created=${event.created})`,
            );
          }
          // Audit + idempotency (unique on stripe_event_id).
          await supabase.from("membership_subscription_events").upsert(
            {
              stripe_event_id: event.id,
              user_id: hostId,
              stripe_subscription_id: sub.id,
              kind: event.type,
              to_plan_key: planKey,
            },
            { onConflict: "stripe_event_id" },
          );
          console.log(
            `[stripe-webhook] Membership ${event.type} for ${hostId}: ${planKey} ${sub.status}`,
          );
          break;
        }

        if (!hostId || !planId) {
          console.warn(
            "[stripe-webhook] Subscription missing metadata:",
            sub.id,
          );
          break;
        }

        const stripePriceId = sub.items?.data?.[0]?.price?.id || null;

        // Inline monotonic guard (I5) — sneaky_subscriptions has no
        // `last_event_at` column (needs the orders-guard migration to adopt
        // the upsert_membership_subscription RPC pattern). Best available
        // ordering signal: this event's Stripe `created` timestamp vs the
        // row's `updated_at` (written as now() on every webhook write). Skip
        // the upsert when the stored row was written after this event was
        // created — i.e. a late/replayed event must not clobber newer state.
        const { data: existingSneaky } = await supabase
          .from("sneaky_subscriptions")
          .select("updated_at")
          .eq("host_id", hostId)
          .maybeSingle();
        if (
          existingSneaky?.updated_at &&
          new Date(existingSneaky.updated_at).getTime() >
            event.created * 1000
        ) {
          console.log(
            `[stripe-webhook] stale sneaky subscription event skipped for host ${hostId} (event.created=${event.created})`,
          );
          break;
        }

        const { error: subError } = await supabase
          .from("sneaky_subscriptions")
          .upsert(
            {
              host_id: hostId,
              plan_id: planId,
              status: sub.status,
              stripe_subscription_id: sub.id,
              stripe_price_id: stripePriceId,
              current_period_start: sub.current_period_start
                ? new Date(sub.current_period_start * 1000).toISOString()
                : null,
              current_period_end: sub.current_period_end
                ? new Date(sub.current_period_end * 1000).toISOString()
                : null,
              cancel_at_period_end: sub.cancel_at_period_end || false,
              canceled_at: sub.canceled_at
                ? new Date(sub.canceled_at * 1000).toISOString()
                : null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "host_id" },
          );

        if (subError) {
          console.error(
            "[stripe-webhook] Subscription upsert error:",
            subError,
          );
          throw subError;
        }

        // Mark corresponding order as paid if subscription is active/trialing
        if (["active", "trialing"].includes(sub.status)) {
          const { data: subOrder } = await supabase
            .from("orders")
            .select("id")
            .eq("user_id", hostId)
            .eq("type", "sneaky_subscription")
            .eq("status", "payment_pending")
            .filter("stripe_checkout_session_id", "not.is", null)
            .order("created_at", { ascending: false })
            .limit(1)
            .single();

          if (subOrder) {
            await supabase
              .from("orders")
              .update({
                status: "paid",
                paid_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("id", subOrder.id);
          }
        }

        console.log(
          `[stripe-webhook] Subscription ${event.type} for host ${hostId}: ${sub.status}`,
        );
        break;
      }

      case "customer.subscription.deleted": {
        const canceledSub = event.data.object;
        const cancelMeta = canceledSub.metadata || {};
        const cancelHostId = cancelMeta.dvnt_user_id;

        // Update whichever table holds this subscription id (no-op on the other).
        await supabase
          .from("sneaky_subscriptions")
          .update({
            status: "canceled",
            canceled_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("stripe_subscription_id", canceledSub.id);

        // Membership cancel goes through the guarded upsert RPC (I5) so a
        // late/replayed `deleted` can never clobber a newer subscription
        // state. Look up the existing row to preserve the identity/plan
        // fields the RPC requires; no row = nothing to cancel (same no-op
        // as the previous direct update).
        const { data: canceledMemSub } = await supabase
          .from("membership_subscriptions")
          .select(
            "user_id, rail, product_family, plan_key, provider_ref, stripe_customer_id, stripe_price_id",
          )
          .eq("stripe_subscription_id", canceledSub.id)
          .maybeSingle();

        if (canceledMemSub) {
          const { data: memApplied, error: memErr } = await supabase.rpc(
            "upsert_membership_subscription",
            {
              p_user_id: canceledMemSub.user_id,
              p_rail: canceledMemSub.rail,
              p_product_family: canceledMemSub.product_family,
              p_plan_key: canceledMemSub.plan_key,
              p_status: "canceled",
              p_provider_ref: canceledMemSub.provider_ref,
              p_stripe_customer_id: canceledMemSub.stripe_customer_id,
              p_stripe_subscription_id: canceledSub.id,
              p_stripe_price_id: canceledMemSub.stripe_price_id,
              p_current_period_start: canceledSub.current_period_start
                ? new Date(canceledSub.current_period_start * 1000).toISOString()
                : null,
              p_current_period_end: canceledSub.current_period_end
                ? new Date(canceledSub.current_period_end * 1000).toISOString()
                : null,
              p_cancel_at_period_end: canceledSub.cancel_at_period_end || false,
              p_canceled_at: canceledSub.canceled_at
                ? new Date(canceledSub.canceled_at * 1000).toISOString()
                : new Date().toISOString(),
              p_event_created_at: new Date(event.created * 1000).toISOString(),
            },
          );
          if (memErr) {
            console.error(
              "[stripe-webhook] membership cancel upsert error:",
              memErr,
            );
            throw memErr;
          }
          if (memApplied === false) {
            console.log(
              `[stripe-webhook] stale subscription.deleted skipped for ${canceledMemSub.user_id} (event.created=${event.created})`,
            );
          }
        }

        if (cancelHostId) {
          console.log(
            `[stripe-webhook] Subscription canceled for host ${cancelHostId}`,
          );
        }
        break;
      }

      // SCA/3DS: a renewal is stuck awaiting customer action. Same state
      // move as a payment failure — past_due with grace — so the user gets
      // a grace window to complete authentication instead of riding
      // entitled-but-unpaid until the subscription silently lapses.
      case "invoice.payment_action_required":
      case "invoice.payment_failed": {
        const failedInvoice = event.data.object;
        const subId = failedInvoice.subscription;

        if (subId) {
          // Set 7-day grace period on first failure
          const gracePeriodEndsAt = new Date(
            Date.now() + 7 * 24 * 60 * 60 * 1000,
          ).toISOString();

          await supabase
            .from("sneaky_subscriptions")
            .update({
              status: "past_due",
              grace_period_ends_at: gracePeriodEndsAt,
              updated_at: new Date().toISOString(),
            })
            .eq("stripe_subscription_id", subId)
            .is("grace_period_ends_at", null); // Only set on first failure

          // If grace_period_ends_at was already set, just update status
          await supabase
            .from("sneaky_subscriptions")
            .update({
              status: "past_due",
              updated_at: new Date().toISOString(),
            })
            .eq("stripe_subscription_id", subId)
            .not("grace_period_ends_at", "is", null);

          // Same grace handling for DVNT membership subscriptions — the
          // status flip goes through the guarded upsert RPC (I5) so a
          // replayed failure can't roll back a newer state (e.g. a
          // recovered/active row). Existing fields are read back and passed
          // through unchanged; only status + last_event_at move.
          const { data: failedMemSub } = await supabase
            .from("membership_subscriptions")
            .select(
              "user_id, rail, product_family, plan_key, provider_ref, stripe_customer_id, stripe_price_id, current_period_start, current_period_end, cancel_at_period_end, canceled_at",
            )
            .eq("stripe_subscription_id", subId)
            .maybeSingle();

          if (failedMemSub) {
            const { data: memApplied, error: memErr } = await supabase.rpc(
              "upsert_membership_subscription",
              {
                p_user_id: failedMemSub.user_id,
                p_rail: failedMemSub.rail,
                p_product_family: failedMemSub.product_family,
                p_plan_key: failedMemSub.plan_key,
                p_status: "past_due",
                p_provider_ref: failedMemSub.provider_ref,
                p_stripe_customer_id: failedMemSub.stripe_customer_id,
                p_stripe_subscription_id: subId,
                p_stripe_price_id: failedMemSub.stripe_price_id,
                p_current_period_start: failedMemSub.current_period_start,
                p_current_period_end: failedMemSub.current_period_end,
                p_cancel_at_period_end:
                  failedMemSub.cancel_at_period_end || false,
                p_canceled_at: failedMemSub.canceled_at,
                p_event_created_at: new Date(
                  event.created * 1000,
                ).toISOString(),
              },
            );
            if (memErr) {
              console.error(
                "[stripe-webhook] membership past_due upsert error:",
                memErr,
              );
              throw memErr;
            }
            if (memApplied === false) {
              console.log(
                `[stripe-webhook] stale invoice.payment_failed skipped for ${failedMemSub.user_id} (event.created=${event.created})`,
              );
            } else {
              // grace_period_ends_at is outside the RPC's column set — set
              // it only on first failure (stays put once set), and only
              // when the guarded upsert actually applied.
              await supabase
                .from("membership_subscriptions")
                .update({ grace_period_ends_at: gracePeriodEndsAt })
                .eq("stripe_subscription_id", subId)
                .is("grace_period_ends_at", null);
            }
          }

          console.log(
            `[stripe-webhook] Invoice payment failed for subscription ${subId} (grace until ${gracePeriodEndsAt})`,
          );
        }
        break;
      }

      // ── Phase 2: New webhook events ─────────────────────────

      case "charge.dispute.updated": {
        const pi = event.data.object.payment_intent;
        await holdSettlementPayment(supabase, typeof pi === "string" ? pi : pi?.id || null, event.id, "dispute");
        break;
      }
      case "charge.dispute.closed": {
        const closedDispute = event.data.object;
        const closedPi = closedDispute.payment_intent;
        await holdSettlementPayment(supabase, typeof closedPi === "string" ? closedPi : closedPi?.id || null, event.id, "dispute");
        const disputeStatus = closedDispute.status; // won, lost, warning_closed

        if (closedPi) {
          // Find the order
          const { data: disputeOrder } = await supabase
            .from("orders")
            .select("id")
            .eq("stripe_payment_intent_id", closedPi)
            .single();

          if (disputeOrder) {
            if (disputeStatus === "won") {
              // Merchant won — restore order to paid, add timeline
              await supabase
                .from("orders")
                .update({
                  status: "paid",
                  updated_at: new Date().toISOString(),
                })
                .eq("id", disputeOrder.id);

              await supabase.from("order_timeline").insert({
                order_id: disputeOrder.id,
                type: "dispute_won",
                label: "Dispute resolved in your favor",
                detail: `Dispute ${closedDispute.id} closed as won`,
              });
            } else if (disputeStatus === "lost") {
              // Merchant lost — mark refunded, add timeline
              await supabase
                .from("orders")
                .update({
                  status: "refunded",
                  refunded_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                })
                .eq("id", disputeOrder.id);

              // Revoke tickets for lost disputes
              const { data: disputeRevokedTickets } = await supabase
                .from("tickets")
                .update({ status: "refunded" })
                .eq("stripe_payment_intent_id", closedPi)
                .eq("status", "active")
                .select("id");
              // Void wallet passes for revoked tickets
              if (disputeRevokedTickets) {
                for (const t of disputeRevokedTickets) {
                  await voidWalletPass(supabase, t.id);
                }
              }

              await supabase.from("order_timeline").insert({
                order_id: disputeOrder.id,
                type: "dispute_lost",
                label: "Dispute lost — funds returned to buyer",
                detail: `Dispute ${closedDispute.id} closed as lost`,
              });
            } else {
              // warning_closed or other
              await supabase.from("order_timeline").insert({
                order_id: disputeOrder.id,
                type: "dispute_closed",
                label: "Dispute closed",
                detail: `Status: ${disputeStatus}`,
              });
            }
          }

          // Check if payout hold can be released (no more active disputes for this event)
          const { data: disputeTicket } = await supabase
            .from("tickets")
            .select("event_id")
            .eq("stripe_payment_intent_id", closedPi)
            .limit(1)
            .single();

          if (disputeTicket?.event_id) {
            // Check for any remaining disputed orders for this event
            // Step 1: Get all payment_intent IDs for this event's tickets
            const { data: eventTicketPIs } = await supabase
              .from("tickets")
              .select("stripe_payment_intent_id")
              .eq("event_id", disputeTicket.event_id)
              .not("stripe_payment_intent_id", "is", null);

            const piIds = (eventTicketPIs || [])
              .map((t: any) => t.stripe_payment_intent_id)
              .filter(Boolean);

            // Step 2: Count disputed orders matching those PIs
            let activeDisputeCount = 0;
            if (piIds.length > 0) {
              const { count } = await supabase
                .from("orders")
                .select("id", { count: "exact", head: true })
                .eq("status", "disputed")
                .in("stripe_payment_intent_id", piIds);
              activeDisputeCount = count || 0;
            }

            if (activeDisputeCount === 0) {
              // on_hold also represents an active payout claim or an uncertain
              // transfer. A late/duplicate dispute webhook must never requeue it.
              // Reconcile payout intents/Stripe first; generic hold release is unsafe.
              console.log(
                `[stripe-webhook] Disputes resolved for event ${disputeTicket.event_id}; payout reconciliation required`,
              );
            }

            // Notify host + co-hosts
            await notifyEventOrganizers(supabase, disputeTicket.event_id, {
              type: "event_update",
              title:
                disputeStatus === "won"
                  ? "Dispute resolved in your favor"
                  : disputeStatus === "lost"
                    ? "Dispute lost — funds returned to buyer"
                    : "Dispute closed",
              body: `A dispute for your event has been resolved (${disputeStatus}).`,
              data: {
                entityType: "event",
                entityId: disputeTicket.event_id,
                disputeId: closedDispute.id,
                disputeStatus,
              },
            });
          }
        }

        console.log(
          `[stripe-webhook] Dispute closed: ${closedDispute.id} (${disputeStatus})`,
        );
        break;
      }

      case "invoice.paid": {
        const paidInvoice = event.data.object;
        const paidSubId = paidInvoice.subscription;

        if (paidSubId) {
          // Confirm subscription is active on renewal + clear grace period
          await supabase
            .from("sneaky_subscriptions")
            .update({
              status: "active",
              grace_period_ends_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq("stripe_subscription_id", paidSubId)
            .in("status", ["past_due", "active", "trialing"]);

          // Membership rail recovery — clear the grace horizon and confirm
          // active through the guarded RPC (this handler was sneaky-only;
          // membership grace was never cleared anywhere).
          const { data: paidMemSub } = await supabase
            .from("membership_subscriptions")
            .select(
              "user_id, rail, product_family, plan_key, provider_ref, stripe_customer_id, stripe_price_id, current_period_start, current_period_end, cancel_at_period_end, canceled_at",
            )
            .eq("stripe_subscription_id", paidSubId)
            .maybeSingle();

          if (paidMemSub) {
            const { data: paidApplied, error: paidMemErr } = await supabase.rpc(
              "upsert_membership_subscription",
              {
                p_user_id: paidMemSub.user_id,
                p_rail: paidMemSub.rail,
                p_product_family: paidMemSub.product_family,
                p_plan_key: paidMemSub.plan_key,
                p_status: "active",
                p_provider_ref: paidMemSub.provider_ref,
                p_stripe_customer_id: paidMemSub.stripe_customer_id,
                p_stripe_subscription_id: paidSubId,
                p_stripe_price_id: paidMemSub.stripe_price_id,
                p_current_period_start: paidMemSub.current_period_start,
                p_current_period_end: paidMemSub.current_period_end,
                p_cancel_at_period_end:
                  paidMemSub.cancel_at_period_end || false,
                p_canceled_at: paidMemSub.canceled_at,
                p_event_created_at: new Date(event.created * 1000).toISOString(),
              },
            );
            if (paidMemErr) {
              console.error(
                "[stripe-webhook] membership invoice.paid upsert error:",
                paidMemErr,
              );
              throw paidMemErr;
            }
            if (paidApplied !== false) {
              await supabase
                .from("membership_subscriptions")
                .update({ grace_period_ends_at: null })
                .eq("stripe_subscription_id", paidSubId);
            }
          }

          console.log(
            `[stripe-webhook] Invoice paid for subscription ${paidSubId} — grace period cleared`,
          );
        }
        break;
      }

      case "transfer.reversed": {
        const transfer = event.data.object;
        const transferMeta = transfer.metadata || {};
        const transferEventId = transferMeta.event_id
          ? parseInt(transferMeta.event_id)
          : null;

        // Promoter rev-share reversal (WS-4). Destination-charge
        // transfers are auto-created by Stripe with source_transaction
        // = the charge — resolve charge → payment_intent → order, then
        // write the (idempotent) reversal row. Independent of the
        // payout-transfer branch below (payouts-release transfers carry
        // event_id metadata but no source_transaction).
        if (transfer.source_transaction) {
          try {
            const chargeRes = await fetch(
              `https://api.stripe.com/v1/charges/${transfer.source_transaction}`,
              {
                headers: {
                  Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY") || ""}`,
                },
              },
            );
            const sourceCharge = await chargeRes.json();
            const sourcePiId =
              typeof sourceCharge?.payment_intent === "string"
                ? sourceCharge.payment_intent
                : sourceCharge?.payment_intent?.id;
            if (sourcePiId) {
              const { data: reversedOrder } = await supabase
                .from("orders")
                .select("id, charge_model")
                .eq("stripe_payment_intent_id", sourcePiId)
                .maybeSingle();
              if (reversedOrder?.id && reversedOrder.charge_model !== "separate_charges_and_transfers") {
                await recordPromoterReversal(
                  supabase,
                  reversedOrder.id,
                  transfer.id,
                );
              }
            }
          } catch (revErr) {
            console.error(
              "[stripe-webhook] transfer.reversed promoter reversal failed:",
              revErr,
            );
          }
        }

        if (transferEventId) {
          // Put payout back on hold
          await supabase
            .from("events")
            .update({
              payout_status: "on_hold",
              updated_at: new Date().toISOString(),
            })
            .eq("id", transferEventId);

          // Update payout record
          await supabase
            .from("payouts")
            .update({
              status: "reversed",
              updated_at: new Date().toISOString(),
            })
            .eq("stripe_payout_id", transfer.id);

          // Notify host + co-hosts
          await notifyEventOrganizers(supabase, transferEventId, {
            type: "event_update",
            title: "Payout reversed",
            body: "A payout transfer for your event has been reversed. Please check your dashboard.",
            data: {
              entityType: "event",
              entityId: transferEventId,
              transferId: transfer.id,
            },
          });

          console.log(
            `[stripe-webhook] Transfer reversed for event ${transferEventId}: ${transfer.id}`,
          );
        } else {
          console.warn(
            `[stripe-webhook] Transfer reversed without event_id metadata: ${transfer.id}`,
          );
        }
        break;
      }

      case "payout.paid":
      case "payout.reconciliation_completed":
      case "payout.canceled": {
        await recordSettlementPayoutEvent(supabase, event);
        break;
      }
      case "payout.failed": {
        await recordSettlementPayoutEvent(supabase, event);
        const failedPayout = event.data.object;
        const failedPayoutAccount = failedPayout.destination || event.account;

        if (failedPayoutAccount) {
          // Find organizer by Stripe account ID
          const { data: orgAccount } = await supabase
            .from("organizer_accounts")
            .select("host_id")
            .eq("stripe_account_id", failedPayoutAccount)
            .single();

          if (orgAccount?.host_id) {
            // Find events with pending/released payouts for this host
            const { data: affectedEvents } = await supabase
              .from("events")
              .select("id, title")
              .eq("host_id", orgAccount.host_id)
              .eq("payout_status", "released")
              .limit(10);

            for (const evt of affectedEvents || []) {
              await notifyEventOrganizers(supabase, evt.id, {
                type: "event_update",
                title: "Payout failed",
                body: `The bank payout for "${evt.title}" failed. Please update your bank account details.`,
                data: {
                  entityType: "event",
                  entityId: evt.id,
                  payoutId: failedPayout.id,
                  failureCode: failedPayout.failure_code,
                },
              });
            }

            console.log(
              `[stripe-webhook] Payout failed for account ${failedPayoutAccount}: ${failedPayout.failure_code || "unknown"}`,
            );
          }
        }
        break;
      }

      case "radar.early_fraud_warning.created": {
        const warning = event.data.object;
        const warningPi = warning.payment_intent;

        if (warningPi) {
          // Find order by payment intent
          const { data: flaggedOrder } = await supabase
            .from("orders")
            .select("id")
            .eq("stripe_payment_intent_id", warningPi)
            .single();

          if (flaggedOrder) {
            // Add timeline entry
            await supabase.from("order_timeline").insert({
              order_id: flaggedOrder.id,
              type: "fraud_warning",
              label: "Early fraud warning",
              detail: `Stripe Radar flagged this payment (${warning.fraud_type || "unknown"})`,
            });
          }

          // Find event via ticket and notify organizers
          const { data: warningTicket } = await supabase
            .from("tickets")
            .select("event_id")
            .eq("stripe_payment_intent_id", warningPi)
            .limit(1)
            .single();

          if (warningTicket?.event_id) {
            await notifyEventOrganizers(supabase, warningTicket.event_id, {
              type: "event_update",
              title: "Fraud warning",
              body: "Stripe Radar flagged a suspicious payment for your event. Review your dashboard.",
              data: {
                entityType: "event",
                entityId: warningTicket.event_id,
                warningId: warning.id,
                fraudType: warning.fraud_type,
              },
            });
          }

          console.log(
            `[stripe-webhook] Radar fraud warning for PI ${warningPi}: ${warning.fraud_type}`,
          );
        }
        break;
      }
    }
    // Completion marker for the dedup check above: a duplicate delivery is
    // only skippable once this write has happened.
    const { error: completionError } = await supabase
      .from("stripe_events")
      .update({ processed_at: new Date().toISOString() })
      .eq("event_id", event.id);
    if (completionError) throw completionError;

    if (stripeFeeSyncRefs) {
      await syncOrderStripeProcessingFeeSafely(
        supabase,
        Deno.env.get("STRIPE_SECRET_KEY") || "",
        stripeFeeSyncRefs,
      );
    }
  } catch (err) {
    console.error("[stripe-webhook] Processing error:", err);
    // This catch swallows fulfillment failures — without a capture here the
    // only trace is a function log line. captureEdge never throws.
    await captureEdge(err, {
      function: "stripe-webhook",
      "webhook.source": "stripe",
      "event.type": event?.type,
      "event.id": event?.id,
    });
    return new Response(JSON.stringify({ error: "Processing failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}));
