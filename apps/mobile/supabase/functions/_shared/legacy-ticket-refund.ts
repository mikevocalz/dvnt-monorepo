/** Durable reservation around a destination-charge (legacy) ticket refund.
 *
 * Stripe keeps an Idempotency-Key for 24 hours. A retry after that, for
 * example after a succeeded refund whose ticket status write failed, would
 * otherwise create a second refund. The reservation row is written before the
 * provider call and records the refund id right after it, so a later retry
 * reconciles against the saved refund instead of creating another one.
 */
export interface LegacyRefundRequest {
  ticketId: string;
  paymentIntentId: string;
  amountCents: number | null;
  initiator: "buyer" | "organizer";
  requestKey: string;
}
/** The Stripe refund fields this module reads; callers get the full body back. */
export interface StripeRefundBody {
  id?: string;
  status?: string;
  metadata?: Record<string, string>;
  error?: { message?: string };
  [field: string]: unknown;
}
export interface LegacyRefundProvider {
  create: (idempotencyKey: string) => Promise<StripeRefundBody>;
  retrieve: (refundId: string) => Promise<StripeRefundBody>;
  listForPaymentIntent: (paymentIntentId: string) => Promise<StripeRefundBody[]>;
}

const STRIPE_KEY_WINDOW_MS = 23 * 60 * 60 * 1000;
const REFUND_ID = /^re_[A-Za-z0-9_]+$/;

// deno-lint-ignore no-explicit-any
export async function reservedLegacyRefund(db: any, request: LegacyRefundRequest, provider: LegacyRefundProvider): Promise<StripeRefundBody> {
  const { data, error } = await db.rpc("begin_legacy_ticket_refund", {
    p_ticket_id: request.ticketId,
    p_payment_intent_id: request.paymentIntentId,
    p_amount_cents: request.amountCents,
    p_initiator: request.initiator,
    p_request_key: request.requestKey,
  });
  if (error || data?.ok !== true || typeof data.request_key !== "string") {
    throw new Error("Could not reserve this refund. Nothing was charged back; try again.");
  }
  if (typeof data.refund_id === "string" && REFUND_ID.test(data.refund_id)) {
    return provider.retrieve(data.refund_id);
  }
  // An unrecorded reservation older than Stripe's key window may belong to a
  // refund whose response was lost. Find it before creating anything.
  if (data.claimed !== true && Date.now() - Date.parse(data.created_at) > STRIPE_KEY_WINDOW_MS) {
    const existing = (await provider.listForPaymentIntent(request.paymentIntentId))
      .find((r) => r?.metadata?.ticket_id === request.ticketId && r?.status !== "failed" && r?.status !== "canceled");
    if (existing && typeof existing.id === "string") {
      await record(db, request.ticketId, existing.id);
      return existing;
    }
  }
  const result = await provider.create(data.request_key);
  if (typeof result?.id === "string" && REFUND_ID.test(result.id)) await record(db, request.ticketId, result.id);
  return result;
}

// deno-lint-ignore no-explicit-any
async function record(db: any, ticketId: string, refundId: string): Promise<void> {
  const { error } = await db.rpc("record_legacy_ticket_refund", { p_ticket_id: ticketId, p_refund_id: refundId });
  // The reservation still holds the request key, so a retry inside Stripe's
  // window replays this refund and a later one finds it by ticket metadata.
  if (error) console.error("[legacy-refund] refund id not recorded; reservation keeps its key");
}

export function stripeRefundProvider(secretKey: string, params: Record<string, string>): LegacyRefundProvider {
  const auth = { Authorization: `Bearer ${secretKey}` };
  return {
    create: async (idempotencyKey) => (await fetch("https://api.stripe.com/v1/refunds", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": idempotencyKey },
      body: new URLSearchParams(params).toString(),
    })).json(),
    retrieve: async (refundId) => (await fetch(`https://api.stripe.com/v1/refunds/${encodeURIComponent(refundId)}`, {
      headers: auth,
    })).json(),
    listForPaymentIntent: async (paymentIntentId) => {
      const res = await fetch(`https://api.stripe.com/v1/refunds?payment_intent=${encodeURIComponent(paymentIntentId)}&limit=100`, {
        headers: auth,
      });
      const body = await res.json();
      if (!res.ok || !Array.isArray(body?.data)) throw new Error("Could not check earlier refunds; try again.");
      return body.data;
    },
  };
}
