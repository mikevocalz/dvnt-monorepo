"use client";

/**
 * Checkout Success — web (port of native
 * `app/(protected)/checkout/success.tsx`). The order-confirmation screen shown
 * after a ticket purchase completes.
 *
 * Law 1 (data wiring is sacred): the issued tickets come from the EXACT native
 * hook chain — `cartApi.getStatus(cartId)` keyed by `qk.cart.status(viewerId,
 * cartId)`, polled until the shared `resolveCheckoutOutcome` is terminal (the
 * same rule native uses, add-ons included), the same
 * `markCompleted()` side-effect on the cart store, and ticket tap primes the
 * detail cache via `queryClient.setQueryData(qk.tickets.forEvent(...))` exactly
 * like native before navigating. cartId arrives via the `?cartId=` query param
 * (Solito useSearchParams), falling back to the store cart like native.
 * Law 3: raw semantic HTML + Tailwind only (NativeWind interop off). No
 * View/Text. State = Zustand (no useState). Icons/thumbs are rounded squares,
 * never pills.
 *
 * Navigation (web): "View My Tickets" → /feed/events/my-tickets,
 * "Back to Events" → /feed/events. Native's Add-to-Calendar CTA depends on
 * expo-calendar (native-only) and has no web equivalent, so it is omitted here.
 */

import { semantic } from "@dvnt/app/lib/theme";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "solito/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle, Clock, Info, QrCode, Shirt, Ticket } from "lucide-react";
import { cartApi } from "@dvnt/app/lib/api/cart";
import type { MixedTicket } from "@dvnt/app/lib/contracts/dto";
import { qk } from "@dvnt/app/lib/query/keys";
import { formatCents } from "@dvnt/app/lib/stripe/fee-calculator";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useCartStore } from "@dvnt/app/lib/stores/cart";
import {
  checkoutCopy,
  resolveCheckoutOutcome,
  shouldPollCheckout,
  type CartStatus,
} from "@dvnt/app/lib/tickets/checkout-outcome";

const ACCENT = semantic.info;
const FirstPostOfferCard = lazy(() => import("./first-post-offer-card.web"));

function ticketLabel(ticket: MixedTicket): string {
  if (ticket.category === "coat_check") return "Coat Check";
  return ticket.ticket_type_name || "Admission";
}

function IssuedTicketRow({
  ticket,
  onPress,
  available,
}: {
  ticket: MixedTicket;
  available: boolean;
  onPress: (ticket: MixedTicket) => void;
}) {
  const isCoatCheck = ticket.category === "coat_check";
  const amount = ticket.purchase_amount_cents ?? 0;

  return (
    <button
      type="button"
      disabled={!available}
      onClick={() => { if (available) onPress(ticket); }}
      className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
        isCoatCheck
          ? "border-purple-500/20 bg-slate-950 active:bg-slate-900"
          : "border-white/10 bg-white/4 active:bg-white/6"
      }`}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-purple-500/15">
        {isCoatCheck ? (
          <Shirt size={20} color="#A78BFA" />
        ) : (
          <Ticket size={20} color="#A78BFA" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-bold text-white">
          {ticketLabel(ticket)}
        </span>
        <span className="mt-0.5 truncate text-xs text-white/60">
          {isCoatCheck ? "Claim pass" : "Admission ticket"} · {ticket.status}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="text-xs font-bold text-slate-200">
          {formatCents(amount)}
        </span>
        {isCoatCheck ? (
          <Shirt size={18} color="#94A3B8" />
        ) : (
          available ? <QrCode size={18} color="#94A3B8" /> : <Info size={18} color="#94A3B8" />
        )}
      </span>
    </button>
  );
}

export function CheckoutSuccessScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();

  const storeCart = useCartStore((state) => state.cart);
  const markCompleted = useCartStore((state) => state.markCompleted);
  const viewerId = useAuthStore((state) => state.user?.id || "unknown");

  const cartId = searchParams?.get("cartId") || undefined;
  const effectiveCartId = cartId || storeCart?.cartId || "";

  // When this screen started waiting. Elapsed time is measured to the last
  // fetch, so each poll re-renders and the grace window can expire without a
  // separate timer.
  const startedAt = useRef(Date.now());

  const statusQuery = useQuery({
    queryKey: qk.cart.status(viewerId, effectiveCartId),
    queryFn: () => cartApi.getStatus(effectiveCartId),
    enabled: !!effectiveCartId,
    staleTime: 0,
    // Same terminal rule as native. Polling until `completed` alone kept an
    // abandoned cart polling forever and stopped before issuance finished.
    refetchInterval: (query) => {
      const next = resolveCheckoutOutcome({
        status: query.state.data?.cart?.status as CartStatus | undefined,
        tickets: query.state.data?.tickets,
        addons: query.state.data?.addons,
        fulfillment: query.state.data?.fulfillment,
        isLoading: !query.state.data,
        isError: query.state.status === "error",
        elapsedMs: Date.now() - startedAt.current,
      });
      return shouldPollCheckout(next) ? 3000 : false;
    },
  });

  const lastAnswerAt = Math.max(
    statusQuery.dataUpdatedAt,
    statusQuery.errorUpdatedAt,
  );
  const outcome = resolveCheckoutOutcome({
    status: statusQuery.data?.cart?.status as CartStatus | undefined,
    tickets: statusQuery.data?.tickets,
    addons: statusQuery.data?.addons,
    fulfillment: statusQuery.data?.fulfillment,
    isLoading: statusQuery.isLoading || statusQuery.isFetching || statusQuery.dataUpdatedAt < startedAt.current,
    isError: statusQuery.isError,
    elapsedMs: lastAnswerAt > 0 ? lastAnswerAt - startedAt.current : 0,
  });
  const copy = checkoutCopy(outcome);
  const credentialsCurrent = !statusQuery.isError && !statusQuery.isFetching && statusQuery.dataUpdatedAt >= startedAt.current;

  useEffect(() => {
    // A return URL can point to an older paid order while a newer cart is
    // already active. Complete only the cart whose status was actually read.
    if (
      credentialsCurrent && statusQuery.data?.completed &&
      useCartStore.getState().cart?.cartId === effectiveCartId
    ) {
      markCompleted();
    }
  }, [
    credentialsCurrent,
    effectiveCartId,
    storeCart?.cartId,
    markCompleted,
    statusQuery.data?.completed,
  ]);

  const tickets = useMemo(
    () => statusQuery.data?.tickets ?? [],
    [statusQuery.data?.tickets],
  );
  // Issued add-ons (order_addons via get-cart-status). Counts for the hero
  // come from the shared outcome, not from here.
  const issuedAddons = useMemo(
    () => statusQuery.data?.addons ?? [],
    [statusQuery.data?.addons],
  );

  const handleTicketPress = useCallback(
    (ticket: MixedTicket) => {
      // By ticket id, matching native.
      router.push(`/feed/ticket/${ticket.id}`);
    },
    [router],
  );


  return (
    <div className="min-h-[100dvh] bg-ink text-white">
      <main className="mx-auto flex w-full max-w-xl flex-col px-4 pb-10">
        {/* Centered success hero */}
        <div
          className="flex flex-col items-center px-6 pb-6 text-center"
          style={{ paddingTop: "calc(env(safe-area-inset-top) + 40px)" }}
        >
          {/* The check belongs to the issued outcome only. It used to render
              over "issuance is still processing". */}
          <div
            className={`mb-4 flex h-20 w-20 items-center justify-center rounded-2xl border ${
              copy.tone === "success"
                ? "border-cyan-500/20 bg-cyan-500/10"
                : copy.tone === "working"
                  ? "border-blue-300/20 bg-blue-300/10"
                  : "border-amber-300/20 bg-amber-300/10"
            }`}
          >
            {copy.tone === "success" ? (
              <CheckCircle size={48} color={ACCENT} />
            ) : copy.tone === "working" ? (
              <Clock size={40} color="#93C5FD" />
            ) : (
              <Info size={40} color="#FCD34D" />
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-white">{copy.title}</h1>
          {copy.body ? (
            <p className="mt-1.5 text-sm text-white/60">{copy.body}</p>
          ) : null}
          {effectiveCartId ? (
            <p className="mt-2 font-mono text-[11px] tracking-wide text-white/40">
              Order #{effectiveCartId.slice(0, 8).toUpperCase()}
            </p>
          ) : null}
          {outcome.kind === "issued" ? (
            <p className="mt-3 text-xs text-white/50">
              A confirmation has been sent to your email.
            </p>
          ) : null}
        </div>

        {/* Order summary / issued tickets */}
        {statusQuery.isLoading ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 2 }).map((_, i) => (
              <div
                key={i}
                className="h-[66px] animate-pulse rounded-xl border border-white/8 bg-white/4"
              />
            ))}
          </div>
        ) : tickets.length === 0 && issuedAddons.length > 0 ? (
          // Add-on-only order: the add-on list below is the whole order.
          null
        ) : tickets.length === 0 ? (
          // The hero already says what state the order is in. This only offers
          // a manual re-check.
          <div className="flex flex-col items-center justify-center gap-4 px-8 py-12 text-center">
            <button
              type="button"
              onClick={() => statusQuery.refetch()}
              className="rounded-xl bg-white/8 px-6 py-2.5 text-sm font-semibold text-white active:bg-white/12"
            >
              Check again
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {tickets.map((ticket) => (
              <IssuedTicketRow
                key={ticket.id}
                ticket={ticket}
                available={credentialsCurrent && ticket.usable === true && ticket.status === "active"}
                onPress={handleTicketPress}
              />
            ))}
          </div>
        )}

        {/* Issued add-ons (WS-3) — fulfillment/redeem state lives on the
            ticket screen; this is the purchase confirmation list. */}
        {issuedAddons.length > 0 ? (
          <div className="mt-4 flex flex-col gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-white/45">
              Add-ons
            </span>
            {issuedAddons.map((addon) => (
              <div
                key={addon.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-white">
                    {addon.addon_name}
                    {addon.variant_name ? (
                      <span className="text-white/55"> · {addon.variant_name}</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-white/45">
                    {addon.status === "refunded"
                      ? "Refunded"
                      : addon.status === "redeemed" ? "Redeemed"
                      : !credentialsCurrent || addon.usable !== true ? `Order history · ${addon.status}`
                      : addon.is_redeemable
                        ? "Show its code at the door. Find it on your ticket."
                        : "Pick up / fulfillment at the event"}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-sm text-white/70">
                  ×{addon.quantity}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {/* First-post retention code is split from the common /feed chunk. */}
        {effectiveCartId && outcome.kind === "issued" && tickets.length > 0 ? (
          <Suspense fallback={null}>
            <FirstPostOfferCard cartId={effectiveCartId} tickets={tickets} />
          </Suspense>
        ) : null}

        {(outcome.kind === "history" || outcome.kind === "partial") && statusQuery.data?.lineItems?.length ? (
          <section className="mt-4 space-y-2"><h2 className="font-semibold">Original order</h2>
            {statusQuery.data.lineItems.map(line => <p key={line.id} className="text-sm text-white/70">{line.tierName} × {line.quantity}</p>)}
          </section>
        ) : null}
        {outcome.kind !== "issued" && tickets.length > 0 ? (
          <button type="button" onClick={() => statusQuery.refetch()} className="mt-4 rounded-xl bg-white/8 px-6 py-2.5">Check again</button>
        ) : null}

        {/* CTAs */}
        <div className="mt-8 flex flex-col gap-3">
          <button
            type="button"
            onClick={() => router.push("/feed/events/my-tickets")}
            className="flex h-13 items-center justify-center rounded-xl bg-cyan-500 py-3.5 text-sm font-extrabold text-black active:bg-cyan-400"
          >
            View My Tickets
          </button>
          <button
            type="button"
            onClick={() => router.push("/feed/events")}
            className="flex h-12 items-center justify-center rounded-xl border border-white/10 bg-white/4 py-3 text-sm font-bold text-white active:bg-white/8"
          >
            Back to Events
          </button>
        </div>
      </main>
    </div>
  );
}

export default CheckoutSuccessScreen;
