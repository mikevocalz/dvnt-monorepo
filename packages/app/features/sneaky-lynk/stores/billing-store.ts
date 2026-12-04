/**
 * Tiny UI/data Zustand store for the WEB Sneaky Lynk billing screen.
 *
 * The native screen used local `useState` for these — the HARD CONVENTION on
 * web is Zustand only (no useState). The subscription row is fetched from the
 * SAME `sneaky_subscriptions` Supabase query native uses; this store just holds
 * the result + the loading / dialog flags.
 */

import { create } from "zustand";

/** What the billing screens say when sneaky-billing-checkout refuses. */
export const CHECKOUT_REFUSAL_COPY: Record<string, { title: string; body: string }> = {
  plan_unavailable: {
    title: "Plan unavailable",
    body: "This plan can’t be purchased through web checkout right now.",
  },
  checkout_pending: {
    title: "Checkout in progress",
    body: "Finish your open Sneaky Lynk checkout, or try again after it expires.",
  },
  subscription_payment_pending: {
    title: "Payment needed",
    body: "Your current plan has a payment to settle. Update your payment method in Manage Subscription, then change plans.",
  },
  already_subscribed: {
    title: "You're on this plan",
    body: "Manage your plan in Manage Subscription.",
  },
};

function newRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface SneakySubscription {
  plan_id: string;
  status: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  stripe_subscription_id: string | null;
  grace_period_ends_at: string | null;
}

interface SneakyBillingStore {
  subscription: SneakySubscription | null;
  isLoading: boolean;
  isPortalLoading: boolean;
  showUpgradeModal: boolean;
  /** Plan id currently mid-checkout (drives the per-plan spinner). */
  checkoutPlanId: string | null;
  /** The open checkout attempt. Its id is sent as request_id and reused when
   *  the same plan is tried again, so the server's Stripe idempotency key
   *  matches and a retry cannot charge or subscribe twice. */
  checkoutAttempt: { planId: string; requestId: string } | null;
  setSubscription: (s: SneakySubscription | null) => void;
  setIsLoading: (v: boolean) => void;
  setIsPortalLoading: (v: boolean) => void;
  setShowUpgradeModal: (v: boolean) => void;
  setCheckoutPlanId: (v: string | null) => void;
  /** The request id for this plan's attempt, starting one if needed. */
  checkoutRequestId: (planId: string) => string;
  /** Call once an attempt has an answer, so the next change is new. */
  endCheckoutAttempt: () => void;
}

export const useSneakyBillingStore = create<SneakyBillingStore>((set, get) => ({
  subscription: null,
  isLoading: true,
  isPortalLoading: false,
  showUpgradeModal: false,
  checkoutPlanId: null,
  checkoutAttempt: null,
  setSubscription: (subscription) => set({ subscription }),
  setIsLoading: (isLoading) => set({ isLoading }),
  setIsPortalLoading: (isPortalLoading) => set({ isPortalLoading }),
  setShowUpgradeModal: (showUpgradeModal) => set({ showUpgradeModal }),
  setCheckoutPlanId: (checkoutPlanId) => set({ checkoutPlanId }),
  checkoutRequestId: (planId) => {
    const attempt = get().checkoutAttempt;
    if (attempt?.planId === planId) return attempt.requestId;
    const requestId = newRequestId();
    set({ checkoutAttempt: { planId, requestId } });
    return requestId;
  },
  endCheckoutAttempt: () => set({ checkoutAttempt: null }),
}));
