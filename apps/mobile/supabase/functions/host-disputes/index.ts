/**
 * Host Disputes Edge Function
 *
 * POST /host-disputes
 * Body: { action: "list", cursor? }
 *
 * Pages through two sources with one opaque cursor: the host's disputed
 * orders (keyset by created_at, id) and disputes on the host's connected
 * Stripe account (starting_after). `hasMore` is true while either source
 * has more; `coverageIncomplete` reports only failures on this page.
 *
 * Returns disputes/chargebacks for organizer's events.
 * Combines Stripe dispute data with local order/ticket data.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import {
  verifySession,
  jsonResponse,
  errorResponse,
  optionsResponse,
} from "../_shared/verify-session.ts";
import { embeddedOne } from "../_shared/embedded-row.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") || "";

if (!STRIPE_SECRET_KEY) {
  console.error(
    "[host-disputes] FATAL: STRIPE_SECRET_KEY env var is not set.",
  );
}

async function stripeGet(
  endpoint: string,
  stripeAccount?: string,
): Promise<any> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
  };
  if (stripeAccount) {
    headers["Stripe-Account"] = stripeAccount;
  }
  const res = await fetch(`https://api.stripe.com/v1${endpoint}`, {
    method: "GET",
    headers,
  });
  return res.json();
}

/** Stripe dispute statuses that need the organizer to send evidence. */
const RESPONSE_STATUSES = new Set([
  "needs_response",
  "warning_needs_response",
  "appeal_needs_response",
]);

const ORDER_PAGE = 25;
const STRIPE_PAGE = 20;

type OrderCursor = { createdAt: string; id: string };
type Cursor = { orders: OrderCursor | "done" | null; stripe: string | "done" | null };
const INVALID = Symbol("invalid-cursor");
// Cursor timestamps go into a PostgREST filter, so only plain ISO-8601 passes.
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

function encodeCursor(cursor: Cursor): string {
  return JSON.stringify(cursor);
}

/** Absent cursor = first page. Anything malformed is rejected, not reset. */
function decodeCursor(raw: unknown): Cursor | typeof INVALID {
  if (raw === undefined || raw === null || raw === "") return { orders: null, stripe: null };
  if (typeof raw !== "string" || raw.length > 512) return INVALID;
  try {
    const c = JSON.parse(raw);
    const ordersOk = c.orders === "done" || (c.orders && typeof c.orders.createdAt === "string"
      && ISO_TIMESTAMP.test(c.orders.createdAt) && /^[\w-]{1,64}$/.test(String(c.orders.id)));
    const stripeOk = c.stripe === "done" || (typeof c.stripe === "string" && /^d[pu]_[A-Za-z0-9]{1,64}$/.test(c.stripe));
    if (!ordersOk || !stripeOk) return INVALID;
    return { orders: c.orders, stripe: c.stripe };
  } catch {
    return INVALID;
  }
}

/** Parallel Stripe lookups per page, kept well under Stripe's rate limit. */
const STRIPE_LOOKUP_CONCURRENCY = 5;

/** Maps with at most `limit` calls in flight; results keep input order. */
async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function platformDisputeForIntent(paymentIntent: string): Promise<{ dispute: any; ok: boolean }> {
  try {
    const res = await stripeGet(`/disputes?payment_intent=${encodeURIComponent(paymentIntent)}&limit=1`);
    if (!Array.isArray(res?.data)) return { dispute: null, ok: false };
    return { dispute: res.data[0] ?? null, ok: true };
  } catch (e) {
    console.error("[host-disputes] Stripe fetch error:", e);
    return { dispute: null, ok: false };
  }
}

function fromStripe(sd: any, link: { orderId: string | null; eventTitle: string }) {
  const act = RESPONSE_STATUSES.has(sd.status);
  return {
    id: sd.id,
    orderId: link.orderId,
    providerVerified: true,
    status: sd.status,
    amountCents: sd.amount,
    currency: sd.currency || null,
    reason: sd.reason || null,
    createdAt: new Date(sd.created * 1000).toISOString(),
    eventTitle: link.eventTitle,
    actionRequired: act,
    actionDescription: act ? "Submit evidence before deadline" : null,
    evidenceDueBy: act && sd.evidence_details?.due_by
      ? new Date(sd.evidence_details.due_by * 1000).toISOString()
      : null,
    resolvedAt: null,
  };
}

Deno.serve(async (req: Request) => {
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
    const userId = await verifySession(supabase, req);
    if (!userId) return errorResponse("Unauthorized", 401);

    // Organizers without a connected Stripe account still get their local
    // disputed orders; only the connected-account listing is skipped.
    const { data: orgAccount, error: orgError } = await supabase
      .from("organizer_accounts")
      .select("stripe_account_id")
      .eq("host_id", userId)
      .maybeSingle();

    if (orgError) throw orgError;

    const body = await req.json();
    const { action } = body;

    if (action !== "list") return errorResponse(`Unknown action: ${action}`);

    const cursor = decodeCursor(body.cursor);
    if (cursor === INVALID) return errorResponse("Invalid cursor", 400);

    const disputes: any[] = [];
    let coverageIncomplete = false;

    // Source 1: this host's disputed orders, keyset-paged by (created_at, id).
    const { data: hostEvents, error: hostEventsError } = await supabase
      .from("events")
      .select("id")
      .eq("host_id", userId);

    if (hostEventsError) throw hostEventsError;
    const hostEventIds = (hostEvents || []).map((e: any) => e.id);

    let nextOrders: OrderCursor | null = null;
    if (cursor.orders !== "done" && hostEventIds.length > 0) {
      let query = supabase
        .from("orders")
        .select(
          "id, total_cents, status, created_at, stripe_payment_intent_id, event_id, events(title)",
        )
        .in("event_id", hostEventIds)
        .eq("status", "disputed");
      if (cursor.orders) {
        const at = cursor.orders.createdAt;
        query = query.or(`created_at.lt."${at}",and(created_at.eq."${at}",id.lt."${cursor.orders.id}")`);
      }
      const { data: disputedOrders, error: ordersError } = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(ORDER_PAGE + 1);

      if (ordersError) throw ordersError;
      const page = (disputedOrders || []).slice(0, ORDER_PAGE);
      if ((disputedOrders?.length ?? 0) > ORDER_PAGE) {
        const last = page[page.length - 1];
        nextOrders = { createdAt: last.created_at, id: String(last.id) };
      }

      // Every checkout path in this repo creates destination charges
      // (transfer_data[destination] + application_fee_amount, no
      // on_behalf_of). Stripe creates disputes on destination charges on
      // the platform account, so this lookup carries no Stripe-Account
      // header. https://docs.stripe.com/connect/destination-charges
      const lookups = await mapWithConcurrency(page, STRIPE_LOOKUP_CONCURRENCY, (o: any) =>
        o.stripe_payment_intent_id
          ? platformDisputeForIntent(o.stripe_payment_intent_id)
          : Promise.resolve({ dispute: null, ok: false }));
      for (const [i, o] of page.entries()) {
        const lookup = lookups[i];
        if (!lookup.ok || !lookup.dispute) coverageIncomplete = true;
        disputes.push(
          lookup.dispute
            ? fromStripe(lookup.dispute, { orderId: o.id, eventTitle: embeddedOne(o.events)?.title || "" })
            : {
                // Stripe didn't confirm this case: nothing about it is
                // reported except that DVNT marked the order disputed.
                id: `order-${o.id}`,
                orderId: o.id,
                providerVerified: false,
                status: "unverified",
                amountCents: null,
                currency: null,
                reason: null,
                createdAt: o.created_at,
                eventTitle: embeddedOne(o.events)?.title || "",
                actionRequired: false,
                actionDescription: null,
                evidenceDueBy: null,
                resolvedAt: null,
              },
        );
      }
    }

    // Source 2: disputes on the organizer's connected account. Only direct
    // charges dispute there; listed so a legacy direct charge isn't missed.
    let nextStripe: string | null = null;
    if (cursor.stripe !== "done" && orgAccount?.stripe_account_id) {
      try {
        const after = cursor.stripe ? `&starting_after=${encodeURIComponent(cursor.stripe)}` : "";
        const listed = await stripeGet(
          `/disputes?limit=${STRIPE_PAGE}${after}`,
          orgAccount.stripe_account_id,
        );
        if (!Array.isArray(listed?.data)) {
          coverageIncomplete = true;
        } else {
          const seen = new Set(disputes.map((d: any) => d.id));
          for (const sd of listed.data) {
            if (!seen.has(sd.id)) disputes.push(fromStripe(sd, { orderId: null, eventTitle: "" }));
          }
          if (listed.has_more && listed.data.length > 0) nextStripe = listed.data[listed.data.length - 1].id;
        }
      } catch (e) {
        coverageIncomplete = true;
        console.error("[host-disputes] Stripe disputes list error:", e);
      }
    }

    disputes.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    const next = {
      orders: nextOrders ?? "done",
      stripe: nextStripe ?? "done",
    } as const;
    const hasMore = next.orders !== "done" || next.stripe !== "done";
    return jsonResponse({
      data: disputes,
      hasMore,
      cursor: hasMore ? encodeCursor(next) : undefined,
      coverageIncomplete,
    });
  } catch (err: any) {
    console.error("[host-disputes] Error:", err);
    return errorResponse(err.message || "Internal error", 500);
  }
});
