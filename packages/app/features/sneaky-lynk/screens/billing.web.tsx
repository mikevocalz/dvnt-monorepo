"use client";

/**
 * Sneaky Lynk Billing — WEB (port of native
 * `app/(protected)/sneaky-lynk/billing.tsx`).
 *
 * Law 1 (data is sacred): wires the EXACT native data flow —
 *   - Subscription read: the shared useEntitlements hook reconciles Stripe,
 *     RevenueCat, and legacy rows using the authenticated account ID.
 *   - Manage billing: the SAME `sneaky-billing-portal` edge function
 *     (auth via `requireBetterAuthToken`), opening the returned hosted
 *     URL with `window.location.assign` (no @stripe/stripe-react-native).
 *   - Upgrade / change plan: the SAME `sneaky-billing-checkout` edge
 *     function the native `SneakySubscriptionModal` calls — rendered here
 *     in the kit `Dialog` (the native modal is RN/expo-only, so its
 *     checkout logic is replicated against the identical edge fn).
 *
 * Law 3 (web): raw semantic HTML + Tailwind only (NativeWind interop off) —
 * no <View>/<Text>. Sticky header like legal-page.web.tsx. State = Zustand
 * (no useState) — `useSneakyBillingStore`. bg #06070d, accent cyan #379ED8.
 * Avatars n/a here. No list of N rows, so no TanStack Virtual needed.
 */

import { useCallback } from "react";
import { useRouter } from "solito/navigation";
import {
  ChevronLeft,
  Crown,
  Check,
  ExternalLink,
  RefreshCw,
  Shield,
  Zap,
  AlertCircle,
} from "lucide-react";
import { Dialog } from "@dvnt/ui";
import { supabase } from "@dvnt/app/lib/supabase/client";
import { requireBetterAuthToken } from "@dvnt/app/lib/auth/identity";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { getLynkDisplayName } from "@dvnt/app/lib/branding/lynk-branding";
import { LYNK_PAID_PLANS } from "@dvnt/app/lib/subscription/plans";
import {
  lynkDurationLabel,
  lynkPeopleLabel,
} from "@dvnt/app/lib/subscription/lynk-plan-copy";
import {
  CHECKOUT_REFUSAL_COPY,
  useSneakyBillingStore,
} from "../stores/billing-store";
import { useEntitlements } from "@dvnt/app/lib/subscription/use-entitlements";
import { billingSummary } from "@dvnt/app/lib/subscription/billing-summary";
import { color, semantic } from "../../../lib/theme/tokens";

const ACCENT = semantic.primary;

// Plan names, prices, people and time limits all come from the plan catalogue
// (LYNK_PAID_PLANS), which a test holds equal to the server's enforced limits.
// The checkout still takes the legacy host_25 / host_50 ids.

export function SneakyLynkBillingScreen() {
  const router = useRouter();
  const authUser = useAuthStore((s) => s.user);
  const showToast = useUIStore((s) => s.showToast);

  const { entitlements, records, isLoading, isError, refetch: loadSubscription } = useEntitlements();
  const { subscription, planInfo, isActive, isFree, canManageStripe, canCheckoutStandalone, store } = billingSummary(records, entitlements);
  const isPortalLoading = useSneakyBillingStore((s) => s.isPortalLoading);
  const showUpgradeModal = useSneakyBillingStore((s) => s.showUpgradeModal);
  const checkoutPlanId = useSneakyBillingStore((s) => s.checkoutPlanId);
  const setIsPortalLoading = useSneakyBillingStore((s) => s.setIsPortalLoading);
  const setShowUpgradeModal = useSneakyBillingStore(
    (s) => s.setShowUpgradeModal,
  );
  const setCheckoutPlanId = useSneakyBillingStore((s) => s.setCheckoutPlanId);

  const handleManageBilling = useCallback(async () => {
    if (!authUser?.id) return;
    setIsPortalLoading(true);
    try {
      const token = await requireBetterAuthToken();
      const { data, error } = await supabase.functions.invoke(
        "sneaky-billing-portal",
        {
          body: {},
          headers: { Authorization: `Bearer ${token}`, "x-auth-token": token },
        },
      );
      if (error || data?.error) {
        const msg = data?.error || error?.message;
        if (msg?.includes("No billing account")) {
          showToast(
            "info",
            "No billing account",
            "Subscribe to a paid plan first.",
          );
        } else {
          throw error ?? new Error(msg);
        }
        return;
      }
      if (data?.url && typeof window !== "undefined") {
        window.location.assign(data.url);
      }
    } catch (err: any) {
      showToast(
        "error",
        "Error",
        err.message || "Could not open billing portal",
      );
    } finally {
      setIsPortalLoading(false);
    }
  }, [authUser?.id, showToast, setIsPortalLoading]);

  // Upgrade / change plan — SAME `sneaky-billing-checkout` edge fn as native.
  const handleSubscribe = useCallback(
    async (planId: string) => {
      if (!authUser?.id || planId === "free" || isLoading || isError || !canCheckoutStandalone) return;
      setCheckoutPlanId(planId);
      const billingStore = useSneakyBillingStore.getState();
      const requestId = billingStore.checkoutRequestId(planId);
      try {
        const token = await requireBetterAuthToken();
        const { data, error } = await supabase.functions.invoke(
          "sneaky-billing-checkout",
          {
            body: { plan_id: planId, request_id: requestId },
            headers: {
              Authorization: `Bearer ${token}`,
              "x-auth-token": token,
            },
          },
        );
        if (error) throw error;

        const refusal = data?.code ? CHECKOUT_REFUSAL_COPY[data.code] : undefined;
        if (refusal) {
          billingStore.endCheckoutAttempt();
          showToast("info", refusal.title, refusal.body);
          setShowUpgradeModal(false);
          loadSubscription();
          return;
        }

        if (data?.updated) {
          billingStore.endCheckoutAttempt();
          showToast(
            "success",
            data?.billing_effect === "upgrade_prorated_now"
              ? "Plan upgraded"
              : "Plan downgraded",
            "Stripe updated your plan.",
          );
          setShowUpgradeModal(false);
          loadSubscription();
          return;
        }
        if (data?.redirect === "billing_portal") {
          showToast(
            "info",
            "Change Plan",
            "Use the billing portal to change your plan.",
          );
          setShowUpgradeModal(false);
          return;
        }
        if (data?.error) throw new Error(data.error);
        if (data?.url && typeof window !== "undefined") {
          window.location.assign(data.url);
          return;
        }
      } catch (err: any) {
        showToast(
          "error",
          "Checkout failed",
          err.message || "Could not start checkout",
        );
      } finally {
        setCheckoutPlanId(null);
      }
    },
    [
      authUser?.id,
      showToast,
      setCheckoutPlanId,
      setShowUpgradeModal,
      loadSubscription,
      isLoading,
      isError,
      canCheckoutStandalone,
    ],
  );

  const isPastDue = subscription.status === "past_due";

  const periodEndLabel = subscription?.current_period_end
    ? new Date(subscription.current_period_end).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : null;

  return (
    <div className="min-h-[100dvh] bg-ink text-white">
      {/* Header */}
      <div
        className="sticky top-0 z-20 flex items-center gap-3 px-4 py-3 border-b border-white/8 bg-ink/85 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <button
          type="button"
          onClick={() => router.back()}
          aria-label="Back"
          className="w-9 h-9 shrink-0 rounded-xl bg-white/8 flex items-center justify-center active:scale-95"
        >
          <ChevronLeft size={20} color={color.text} />
        </button>
        {/* min-w-0 + truncate: the display name is user-facing copy of
            unbounded length, and flex-1 alone lets it push the icon buttons
            off a narrow viewport. */}
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold">
          {getLynkDisplayName()} Billing
        </h1>
        <button
          type="button"
          onClick={loadSubscription}
          aria-label="Refresh"
          className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center active:scale-95"
        >
          <RefreshCw size={18} className="text-white/60" />
        </button>
      </div>

      {isLoading ? (
        <div className="flex flex-col items-center justify-center py-24">
          <div className="w-8 h-8 rounded-full border-2 border-white/20 border-t-primary animate-spin" />
        </div>
      ) : isError ? (
        <main className="mx-auto max-w-2xl p-4" role="alert">
          <p>Could not verify your subscription. Please try again.</p>
          <button type="button" onClick={loadSubscription}>Retry</button>
        </main>
      ) : (
        <main className="mx-auto w-full max-w-2xl px-4 py-4 flex flex-col gap-3">
          {/* Current plan card */}
          <section
            className="rounded-2xl p-5 border"
            style={{
              backgroundColor: isActive
                ? `${color.violet}10`
                : color.surface,
              borderColor: isActive ? `${color.violet}40` : color.surface2,
            }}
          >
            <div className="flex items-center gap-3 mb-3">
              <span
                className="w-10 h-10 rounded-xl flex items-center justify-center"
                style={{ backgroundColor: `${color.violet}20` }}
              >
                <Crown size={20} color={color.violet} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-bold">
                  {planInfo.name}
                </span>
                <span className="block truncate text-sm text-white/60">
                  {planInfo.price}
                </span>
              </span>
              <span
                className="px-3 py-1 rounded-full text-xs font-semibold"
                style={{
                  backgroundColor: isActive
                    ? `${semantic.success}20`
                    : isPastDue
                      ? `${semantic.danger}20`
                      : "#88888820",
                  color: isActive ? semantic.success : isPastDue ? semantic.danger : "#888",
                }}
              >
                {isActive
                  ? "ACTIVE"
                  : isPastDue
                    ? "PAST DUE"
                    : (subscription?.status?.toUpperCase() ?? "FREE")}
              </span>
            </div>

            <ul className="flex gap-3 flex-wrap" aria-label="What your plan includes">
              <li className="flex items-center gap-1 text-xs text-white/60">
                <Check size={13} color={semantic.success} aria-hidden="true" />
                {lynkPeopleLabel(entitlements.maxParticipants)}
              </li>
              <li className="flex items-center gap-1 text-xs text-white/60">
                <Check size={13} color={semantic.success} aria-hidden="true" />
                {lynkDurationLabel(entitlements.sessionMinutes)}
              </li>
            </ul>

            {periodEndLabel ? (
              <p className="text-xs text-white/60 mt-3">
                {subscription?.cancel_at_period_end
                  ? `Cancels on ${periodEndLabel}`
                  : `Current period ends ${periodEndLabel}`}
              </p>
            ) : null}
          </section>

          {/* Past due warning */}
          {isPastDue ? (
            <div
              className="flex gap-3 p-4 rounded-2xl"
              style={{ backgroundColor: `${semantic.danger}15` }}
            >
              <AlertCircle size={18} color={semantic.danger} className="shrink-0" />
              <div className="flex-1">
                <p className="text-sm">
                  Your last payment failed. Update your payment method to keep
                  access.
                </p>
                {subscription?.grace_period_ends_at ? (
                  <p className="text-xs mt-1" style={{ color: semantic.danger }}>
                    Access will be downgraded on{" "}
                    {new Date(
                      subscription.grace_period_ends_at,
                    ).toLocaleDateString("en-US", {
                      month: "long",
                      day: "numeric",
                    })}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Manage billing (only with a stripe sub) */}
          {canManageStripe ? (
            <button
              type="button"
              onClick={handleManageBilling}
              disabled={isPortalLoading}
              className="flex items-center justify-between rounded-2xl p-4 bg-white/[0.04] border border-white/8 text-left active:scale-[0.99] disabled:opacity-60"
            >
              <span className="flex items-center gap-3">
                <ExternalLink size={18} color={color.text} />
                <span>
                  <span className="block text-sm font-semibold">
                    Manage Subscription
                  </span>
                  <span className="block text-xs text-white/60">
                    Update card, cancel, or change plan
                  </span>
                </span>
              </span>
              {isPortalLoading ? (
                <span className="w-4 h-4 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />
              ) : (
                <ChevronLeft size={16} className="text-white/40 rotate-180" />
              )}
            </button>
          ) : null}

          {/* Upgrade / change plan CTA (web always allowed — no App Store gate) */}
          <button
            type="button"
            onClick={() => store ? showToast("info", "Store subscription", `Manage your subscription in ${store}.`) : canCheckoutStandalone ? setShowUpgradeModal(true) : router.push("/settings/membership")}
            className="flex items-center justify-center gap-2 rounded-2xl py-4"
            style={{ backgroundColor: color.violet }}
          >
            <Zap size={16} color={color.text} />
            <span className="text-sm font-bold text-white">
              {store ? `Manage in ${store}` : canCheckoutStandalone ? (isFree ? "Upgrade Plan" : "Change Plan") : "Manage Membership"}
            </span>
          </button>

          {canManageStripe ? (
            <div className="flex flex-col items-center gap-1 mt-2">
              <span className="flex items-center gap-1">
                <Shield size={11} className="text-white/40" aria-hidden="true" />
                <span className="text-[11px] text-white/60 text-center">
                  Your plan renews monthly. Cancel anytime from Manage
                  Subscription.
                </span>
              </span>
            </div>
          ) : null}
        </main>
      )}

      {/* Upgrade dialog — kit Dialog, same checkout edge fn as native */}
      <Dialog
        open={showUpgradeModal}
        onClose={() => {
          setShowUpgradeModal(false);
          useSneakyBillingStore.getState().endCheckoutAttempt();
          loadSubscription();
        }}
        title="Choose a plan"
      >
        <div className="flex flex-col gap-3">
          {LYNK_PAID_PLANS.map((plan, i) => {
            const current = subscription?.plan_id === plan.legacyId;
            const loading = checkoutPlanId === plan.legacyId;
            const highlight = i === 0;
            return (
              <div
                key={plan.key}
                className="rounded-2xl border p-4"
                style={{
                  borderColor: highlight
                    ? `${ACCENT}55`
                    : color.hairline,
                  backgroundColor: highlight
                    ? `${ACCENT}10`
                    : "rgba(255,255,255,0.03)",
                }}
              >
                <div className="flex items-baseline justify-between mb-2">
                  <span className="text-base font-bold">{plan.name}</span>
                  <span className="text-sm text-white/70">
                    <span className="font-bold text-white">{plan.price}</span>{" "}
                    {plan.priceNote}
                  </span>
                </div>
                <ul className="mb-3 flex flex-col gap-1">
                  {plan.features.map((f) => (
                    <li
                      key={f}
                      className="flex items-center gap-2 text-xs text-white/70"
                    >
                      <Check size={13} color={semantic.success} aria-hidden="true" />
                      {f}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={current || loading}
                  aria-busy={loading}
                  onClick={() => handleSubscribe(plan.legacyId)}
                  className="w-full rounded-xl py-3 text-sm font-bold disabled:opacity-50"
                  style={{
                    backgroundColor: current
                      ? color.surface2
                      : color.violet,
                    color: color.text,
                  }}
                >
                  {current
                    ? "Current plan"
                    : loading
                      ? "Starting…"
                      : `Choose ${plan.name}`}
                </button>
              </div>
            );
          })}
          <p className="text-[11px] text-white/40 text-center">
            Secure checkout via Stripe. Cancel anytime.
          </p>
        </div>
      </Dialog>
    </div>
  );
}

export default SneakyLynkBillingScreen;
