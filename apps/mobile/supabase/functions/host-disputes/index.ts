/**
 * Host Disputes Edge Function
 *
 * POST /host-disputes
 * Body: { action: "list" }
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

    const disputes: any[] = [];
    let coverageIncomplete = false;

    // Strategy: get disputed orders for host's events
    const { data: hostEvents, error: hostEventsError } = await supabase
      .from("events")
      .select("id")
      .eq("host_id", userId);

    if (hostEventsError) throw hostEventsError;
    const hostEventIds = (hostEvents || []).map((e: any) => e.id);

    // Get orders that are disputed for host's events
    const { data: disputedOrders, error: ordersError } = hostEventIds.length === 0
      ? { data: [], error: null }
      : await supabase
      .from("orders")
      .select(
        "id, total_cents, status, created_at, stripe_payment_intent_id, event_id, events(title)",
      )
      .in("event_id", hostEventIds)
      .eq("status", "disputed")
      .order("created_at", { ascending: false })
      .limit(50);

    if (ordersError) throw ordersError;
    if ((disputedOrders?.length ?? 0) >= 50) coverageIncomplete = true;
    for (const o of disputedOrders || []) {
      let stripeDispute: any = null;

      // Try to get dispute details from Stripe
      if (STRIPE_SECRET_KEY && o.stripe_payment_intent_id) {
        try {
          const piDisputes = await stripeGet(
            `/disputes?payment_intent=${o.stripe_payment_intent_id}&limit=1`,
          );
          if (Array.isArray(piDisputes?.data) && piDisputes.data.length > 0) {
            stripeDispute = piDisputes.data[0];
          }
        } catch (e) {
          console.error("[host-disputes] Stripe fetch error:", e);
        }
      }

      const dispute: any = {
        id: stripeDispute?.id || `dispute-${o.id}`,
        orderId: o.id,
        providerVerified: !!stripeDispute,
        status: stripeDispute?.status || "under_review",
        amountCents: stripeDispute?.amount ?? o.total_cents ?? 0,
        currency: stripeDispute?.currency || "usd",
        reason: stripeDispute?.reason || "general",
        createdAt: stripeDispute
          ? new Date(stripeDispute.created * 1000).toISOString()
          : o.created_at,
        eventTitle: embeddedOne(o.events)?.title || "",
        actionRequired: false,
        actionDescription: null,
        evidenceDueBy: null,
        resolvedAt: null,
      };

      // Parse Stripe dispute status
      if (stripeDispute) {
        const needsResponse = RESPONSE_STATUSES.has(stripeDispute.status);

        dispute.actionRequired = needsResponse;

        if (needsResponse && stripeDispute.evidence_details?.due_by) {
          dispute.evidenceDueBy = new Date(
            stripeDispute.evidence_details.due_by * 1000,
          ).toISOString();
          dispute.actionDescription = "Submit evidence before deadline";
        }

      }

      if (!stripeDispute) coverageIncomplete = true;
      disputes.push(dispute);
    }

    // Also check Stripe directly for disputes on the connected account
    // that may not have orders yet (e.g. from direct charges)
    if (STRIPE_SECRET_KEY && orgAccount?.stripe_account_id) {
      try {
        const stripeDisputes = await stripeGet(
          `/disputes?limit=20`,
          orgAccount.stripe_account_id,
        );

        if (!Array.isArray(stripeDisputes.data) || stripeDisputes.has_more) coverageIncomplete = true;
        if (Array.isArray(stripeDisputes.data)) {
          const existingIds = new Set(disputes.map((d: any) => d.id));
          for (const sd of stripeDisputes.data) {
            if (!existingIds.has(sd.id)) {
              disputes.push({
                id: sd.id,
                orderId: null,
                providerVerified: true,
                status: sd.status,
                amountCents: sd.amount,
                currency: sd.currency || "usd",
                reason: sd.reason || "general",
                createdAt: new Date(sd.created * 1000).toISOString(),
                eventTitle: "",
                actionRequired: RESPONSE_STATUSES.has(sd.status),
                actionDescription: RESPONSE_STATUSES.has(sd.status)
                  ? "Submit evidence before deadline"
                  : null,
                evidenceDueBy: sd.evidence_details?.due_by
                  ? new Date(sd.evidence_details.due_by * 1000).toISOString()
                  : null,
                resolvedAt: null,
              });
            }
          }
        }
      } catch (e) {
        coverageIncomplete = true;
        console.error("[host-disputes] Stripe disputes list error:", e);
      }
    }

    // Sort by date descending
    disputes.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    return jsonResponse({ data: disputes, hasMore: false, coverageIncomplete });
  } catch (err: any) {
    console.error("[host-disputes] Error:", err);
    return errorResponse(err.message || "Internal error", 500);
  }
});
