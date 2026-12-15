/**
 * Sneaky Lynk Subscription Modal
 *
 * Shown when a host tries to create a room that exceeds their current plan.
 *
 * Two rails, one modal:
 *  - NATIVE (iOS + Android): sells the standalone Sneaky tiers
 *    (sneaky_tier_1 / sneaky_tier_2 from plans.ts) via RevenueCat IAP —
 *    offering lookup_key `sneaky`, fetched by key, NOT the current offering.
 *    Mirrors MembershipScreen.native's pattern: purchase → invalidate the
 *    entitlements query → "activating…" until the RC webhook lands the
 *    membership_subscriptions row (I3 — entitlement state is read from
 *    Supabase via useEntitlements only, never from the RC SDK). Purchase-flow
 *    state lives in useSneakyPurchaseStore (Zustand — no useState for
 *    business state). The billing seam (SneakyBilling) is injected by the
 *    apps/mobile route files; without it the tier cards render read-only.
 *  - WEB: unchanged legacy Stripe Billing checkout (`sneaky-billing-checkout`,
 *    host_25/host_50 vocabulary) — see StripeSubscriptionModal below.
 */

import {
  View,
  Text,
  Pressable,
  Platform,
  Linking,
  ScrollView,
  useWindowDimensions,
} from "react-native";
import { useEffect, useCallback, useMemo, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createStripePlanPickerStore, type StripePlanPickerState } from "../stores/stripe-plan-picker-store";
import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { SPINNER_FOLLOWS_PARENT, smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import Animated, { FadeIn, FadeInUp, FadeOut } from "react-native-reanimated";
import {
  Zap,
  X,
  Shield,
  Check,
  Users,
  Crown,
  ChevronRight,
  Circle,
  CircleDot,
  Globe,
  Store,
} from "lucide-react-native";
import * as WebBrowser from "expo-web-browser";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@dvnt/app/lib/supabase/client";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { requireBetterAuthToken } from "@dvnt/app/lib/auth/identity";
import {
  useEntitlements,
  ENTITLEMENTS_QUERY_KEY,
  type MembershipRail,
} from "@dvnt/app/lib/subscription/use-entitlements";
import {
  PLANS,
  PLAN_RANK,
  LYNK_PLANS,
  lynkPeopleLabel,
  lynkPlanByLegacyId,
  planSneakyBullets,
  isSubscriptionActive,
  planKeyFromRCProductId,
  type PlanKey,
} from "@dvnt/app/lib/subscription";
import { useLynkRoomSeatCap } from "@dvnt/app/lib/api/lynk-seat-cap";
import type {
  SneakyBilling,
  RCPackageLike,
  OfferingsResultLike,
} from "@dvnt/app/features/screens/membership/billing";
import { billingSummary } from "@dvnt/app/lib/subscription/billing-summary";
import { fetchSubscriptionRecords, subscriptionAuthId } from "@dvnt/app/lib/subscription/subscription-records";
import { offeringsUnavailableCopy } from "@dvnt/app/features/screens/membership/billing";
import { useSneakyPurchaseStore } from "../stores/sneaky-purchase-store";
import {
  CHECKOUT_REFUSAL_COPY,
  useSneakyBillingStore,
} from "../stores/billing-store";
import { useSneakyLynkCaptureProtection } from "../hooks/useSneakyLynkCaptureProtection";
import { startBoundedPoll } from "../hooks/bounded-poll";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { color, semantic } from "../../../lib/theme/tokens";

/** How long a restore waits for the RC webhook to land the row before it
 *  stops claiming to be working. Long enough for the usual case, short
 *  enough that it is not an infinite spinner. */
const RESTORE_SETTLE_MS = 20000;

/** How long a completed store purchase is polled for before the paywall stops
 *  asking on a timer. Longer than a restore: the money has already moved, so
 *  the webhook gets more room before the copy stops promising "a few seconds". */
const ACTIVATION_SETTLE_MS = 60000;

interface SneakySubscriptionModalProps {
  visible: boolean;
  onClose: () => void;
  currentPlan?: string;
  reason?: "participant_limit" | "duration_limit" | "upgrade";
  dismissible?: boolean;
  /** The way out when `dismissible` is false. A forced paywall still owes the
   *  user an exit — without one the room's time-limit sheet had no X, no
   *  backdrop tap and no action but "buy", which is a trap, not a choice. */
  onExit?: () => void;
  exitLabel?: string;
  onSubscribed?: (planId: string) => void;
  /** Native RC seam, injected by the apps/mobile route file. Absent →
   *  read-only tier cards (web / expo-go / dev builds without the pod). */
  billing?: SneakyBilling | null;
}

const REASON_TEXT: Record<
  NonNullable<SneakySubscriptionModalProps["reason"]>,
  string
> = {
  participant_limit: "This Lynk is full for your current plan.",
  duration_limit: `This Lynk reached the free plan's ${PLANS.free.entitlements.sessionMinutes}-minute limit.`,
  upgrade: "Upgrade to host bigger, longer Lynks.",
};

export function SneakySubscriptionModal(props: SneakySubscriptionModalProps) {
  // WEB stays on the Stripe rail exactly as before; NATIVE sells via RC.
  if (Platform.OS === "web") {
    return <StripeSubscriptionModal {...props} />;
  }
  return <NativeSneakySubscriptionModal {...props} />;
}

// ── NATIVE (iOS + Android) — RevenueCat IAP ─────────────────────────────────

/** The store this build can sell through. */
const OWN_RAIL: MembershipRail = Platform.OS === "ios" ? "ios_iap" : "play_iap";
const OWN_STORE_NAME = Platform.OS === "ios" ? "the App Store" : "Google Play";

const WEB_BASE =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((globalThis as any)?.process?.env?.EXPO_PUBLIC_WEB_URL as string) ||
  "https://dvntapp.live";

function NativeSneakySubscriptionModal({
  visible,
  onClose,
  reason = "upgrade",
  dismissible = true,
  onExit,
  exitLabel = "Leave Lynk",
  onSubscribed,
  billing = null,
}: SneakySubscriptionModalProps) {
  // Protect subscription tier/pricing information when visible
  useSneakyLynkCaptureProtection();

  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const queryClient = useQueryClient();
  const { entitlements, records, isLoading, isError, refetch } = useEntitlements();
  const seatCap = useLynkRoomSeatCap();
  const currentKey = entitlements.planKey;

  const purchasingPlanKey = useSneakyPurchaseStore((s) => s.purchasingPlanKey);
  const activatingPlanKey = useSneakyPurchaseStore((s) => s.activatingPlanKey);
  const activationOverdue = useSneakyPurchaseStore((s) => s.activationOverdue);
  const purchaseNotice = useSneakyPurchaseStore((s) => s.notice);
  const restoreSettling = useSneakyPurchaseStore((st) => st.restoreSettling);
  const restoring = useSneakyPurchaseStore((s) => s.restoring);
  const purchaseError = useSneakyPurchaseStore((s) => s.error);

  // ── Cross-rail resolution (WS-3): which rail owns the active paid row? ──
  // Both families block a duplicate sale — a DVNT membership already includes
  // Sneaky Lynk, and a web-rail sneaky sub must be managed on the web.
  const activePaid = useMemo(
    () =>
      records.filter(
        (r) => r.planKey !== "free" && isSubscriptionActive(r),
      ),
    [records],
  );
  // Legacy sneaky rows are normalized to web_stripe; a null rail is a
  // web-era row too — treat it as web-managed, never sellable-over.
  const webRailActive = activePaid.some(
    (r) => r.rail === "web_stripe" || r.rail === null,
  );
  const ownStoreSneaky = useMemo(
    () =>
      activePaid
        .filter(
          (r) => r.productFamily === "sneaky_lynk" && r.rail === OWN_RAIL,
        )
        .sort((a, b) => PLAN_RANK[b.planKey] - PLAN_RANK[a.planKey])[0] ??
      null,
    [activePaid],
  );
  const crossStoreActive = activePaid.some(
    (r) =>
      (r.rail === "ios_iap" || r.rail === "play_iap") && r !== ownStoreSneaky,
  );
  // Buy buttons render only for a fresh subscriber or an own-store sneaky
  // tier switch — never over a web-rail or other-store subscription.
  const canSell =
    !!billing && !isLoading && !isError && !webRailActive && !crossStoreActive;
  const currentSneakyKey: PlanKey | null = ownStoreSneaky?.planKey ?? null;

  // ── RC catalog (server state → TanStack). Prices only — never entitlement.
  const packagesQuery = useQuery({
    queryKey: ["rc-sneaky-packages"],
    enabled: !!billing && visible,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const b = billing as SneakyBilling;
      // Prefer the reason-preserving fetch so an empty paywall can say WHY.
      if (b.getSneakyOfferings) return b.getSneakyOfferings();
      const packages = await b.getSneakyPackages();
      return { status: "ok", packages } as OfferingsResultLike;
    },
  });
  const offerings = packagesQuery.data;
  /** Set only when the store came back with nothing to sell. */
  const unavailableReason =
    offerings && offerings.status === "unavailable" ? offerings.reason : null;

  const packageByPlan = useMemo(() => {
    const map: Partial<Record<PlanKey, RCPackageLike>> = {};
    for (const pkg of offerings?.status === "ok" ? offerings.packages : []) {
      const key = planKeyFromRCProductId(pkg.product.identifier);
      if (key) map[key] = pkg;
    }
    return map;
  }, [offerings]);

  // ── Activation watch: the webhook closes the loop, we just poll the ONE
  // read path until the purchased plan shows up. onSubscribed rides a ref so
  // an inline-arrow prop (new identity every parent render — rooms re-render
  // constantly) can't keep resetting the 4s poll interval.
  const onSubscribedRef = useRef(onSubscribed);
  onSubscribedRef.current = onSubscribed;
  useEffect(() => {
    if (!activatingPlanKey) return;
    if (currentKey === activatingPlanKey) {
      useSneakyPurchaseStore.getState().activationConfirmed();
      onSubscribedRef.current?.(activatingPlanKey);
      return;
    }
    // Bounded like the restore below. Past the limit the plan key is kept, so
    // an entitlement that lands late (a restore, a refocus) still completes.
    if (activationOverdue) return;
    return startBoundedPoll({
      intervalMs: 4000,
      limitMs: ACTIVATION_SETTLE_MS,
      poll: () => {
        void queryClient.invalidateQueries({ queryKey: ENTITLEMENTS_QUERY_KEY });
      },
      onExpired: () => useSneakyPurchaseStore.getState().markActivationOverdue(),
    });
  }, [activatingPlanKey, activationOverdue, currentKey, queryClient]);

  // Bounded: a restore that never resolves to a plan must not poll forever.
  useEffect(() => {
    if (!restoreSettling) return;
    if (currentSneakyKey) {
      const st = useSneakyPurchaseStore.getState();
      st.setRestoreSettling(false);
      st.setNotice("Purchases restored — your plan is active.");
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > RESTORE_SETTLE_MS) {
        const st = useSneakyPurchaseStore.getState();
        st.setRestoreSettling(false);
        st.setNotice(
          `No active subscription found on ${OWN_STORE_NAME}. If you subscribed with a different account, sign in with that one and try again.`,
        );
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ENTITLEMENTS_QUERY_KEY });
    }, 3000);
    return () => clearInterval(timer);
  }, [restoreSettling, currentSneakyKey, queryClient]);

  const onBuy = useCallback(
    async (planKey: PlanKey) => {
      const pkg = packageByPlan[planKey];
      if (!billing || !pkg || !canSell) return;
      const store = useSneakyPurchaseStore.getState();
      if (store.purchasingPlanKey || store.restoring) return;
      store.startPurchase(planKey);
      // Play tier change: pass the owned base product id so Google prorates a
      // plan switch instead of stacking a second subscription.
      const googleOldProductId =
        Platform.OS === "android" && currentSneakyKey
          ? (PLANS[currentSneakyKey].revenueCatProductId ?? null)
          : null;
      const res = await billing.purchaseMembershipPackage(pkg, {
        googleOldProductId,
      });
      if (res.ok) {
        store.purchaseSucceeded(planKey);
        void queryClient.invalidateQueries({
          queryKey: ENTITLEMENTS_QUERY_KEY,
        });
      } else if (res.userCancelled) {
        store.purchaseCancelled();
      } else {
        store.purchaseFailed(res.error ?? "Purchase failed. Please try again.");
      }
    },
    [billing, packageByPlan, currentSneakyKey, queryClient, canSell],
  );

  const onRestore = useCallback(async () => {
    if (!billing) return;
    const store = useSneakyPurchaseStore.getState();
    if (store.restoring || store.purchasingPlanKey) return;
    store.setNotice(null);
    store.setRestoring(true);
    const res = await billing.restoreMembershipPurchases();
    store.setRestoring(false);

    if (!res.ok) {
      store.purchaseFailed(res.error ?? "Restore failed. Please try again.");
      return;
    }

    void queryClient.invalidateQueries({ queryKey: ENTITLEMENTS_QUERY_KEY });

    // The store call only says the receipts were re-sent. Whether a
    // subscription came back is answered by the DB after the RC webhook
    // lands (I3), so one immediate refetch races ahead of it. Settle for a
    // few seconds, then say which of the two things happened — both used to
    // be silent, which is what made the button look broken.
    store.setNotice("Checking your purchases…");
    store.setRestoreSettling(true);
  }, [billing, queryClient]);

  if (!visible) return null;

  const sheetMaxHeight = Math.max(420, height - insets.top - 36);
  const planListMaxHeight = Math.max(260, sheetMaxHeight - 168);

  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(200)}
      className="absolute inset-0"
      style={{
        backgroundColor: "rgba(0,0,0,0.75)",
        zIndex: 20000,
        elevation: 20000,
      }}
    >
      <Pressable className="flex-1" onPress={dismissible ? onClose : undefined} />

      <Animated.View
        entering={FadeInUp.duration(300).springify().damping(18)}
        className="bg-card rounded-t-3xl px-5 pt-6"
        style={{
          maxHeight: sheetMaxHeight,
          paddingBottom: Math.max(24, insets.bottom + 18),
        }}
      >
        {dismissible ? (
          <Pressable
            onPress={onClose}
            hitSlop={12}
            className="absolute top-4 right-4 w-8 h-8 items-center justify-center rounded-full bg-muted"
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <X size={16} color="#999" />
          </Pressable>
        ) : null}

        {/* Icon */}
        <View className="items-center mb-3">
          <View
            className="w-14 h-14 rounded-full items-center justify-center"
            style={{ backgroundColor: `${color.violet}20` }}
          >
            <Crown size={26} color={color.violet} />
          </View>
        </View>

        {/* Title + sub */}
        <Text className="text-xl font-sans-bold text-foreground text-center mb-1">
          Upgrade your plan
        </Text>
        <Text className="text-sm text-muted-foreground text-center mb-5 px-4">
          {REASON_TEXT[reason]}
        </Text>

        <ScrollView
          showsVerticalScrollIndicator={false}
          style={{ maxHeight: planListMaxHeight }}
          bounces={false}
          contentContainerStyle={{ gap: 10, paddingBottom: 16 }}
        >
          {/* Activating: purchase done on the store, webhook row in flight */}
          {activatingPlanKey ? (
            <View
              className="flex-row items-center gap-3 rounded-2xl p-4"
              style={{
                backgroundColor: "rgba(55,158,216,0.08)",
                borderWidth: 1,
                borderColor: "rgba(55,158,216,0.3)",
              }}
            >
              {activationOverdue ? null : (
                <Spinner size={smallSpinnerSize(Platform.OS)} color={semantic.primary} label="Activating subscription" style={SPINNER_FOLLOWS_PARENT} />
              )}
              <Text className="text-sm text-foreground flex-1">
                {activationOverdue
                  ? `Your ${PLANS[activatingPlanKey].name} purchase went through on ${OWN_STORE_NAME}, but it hasn't been confirmed here yet. It will unlock as soon as it is. You can also tap Restore Purchases.`
                  : `Activating ${PLANS[activatingPlanKey].name}… this usually takes a few seconds.`}
              </Text>
            </View>
          ) : null}

          {/* Restore outcome — neutral by design. "Nothing to restore" is an
              answer, not a failure, and red would misreport it. */}
          {purchaseNotice ? (
            <Pressable
              onPress={() => useSneakyPurchaseStore.getState().clearError()}
              className="rounded-2xl p-4 mb-2 flex-row items-center gap-3"
              style={{
                backgroundColor: "rgba(55,158,216,0.10)",
                borderWidth: 1,
                borderColor: "rgba(55,158,216,0.30)",
              }}
              accessibilityRole="button"
              accessibilityLabel={purchaseNotice}
            >
              {restoreSettling ? (
                <Spinner size={smallSpinnerSize(Platform.OS)} color={semantic.primary} label="Restoring purchases" style={SPINNER_FOLLOWS_PARENT} />
              ) : null}
              <Text className="text-sm text-foreground flex-1">
                {purchaseNotice}
              </Text>
            </Pressable>
          ) : null}

          {/* Purchase error */}
          {purchaseError ? (
            <Pressable
              onPress={() => useSneakyPurchaseStore.getState().clearError()}
              className="rounded-2xl p-4"
              style={{
                backgroundColor: "rgba(252,37,58,0.1)",
                borderWidth: 1,
                borderColor: "rgba(252,37,58,0.35)",
              }}
            >
              <Text className="text-sm text-foreground">
                {purchaseError} Tap to dismiss.
              </Text>
            </Pressable>
          ) : null}

          {/* Cross-rail states (WS-3) */}
          {webRailActive ? (
            <View
              className="flex-row items-start gap-3 rounded-2xl p-4"
              style={{
                backgroundColor: "rgba(55,158,216,0.06)",
                borderWidth: 1,
                borderColor: "rgba(55,158,216,0.25)",
              }}
            >
              <Globe size={18} color={semantic.primary} />
              <View className="flex-1 gap-1">
                <Text className="text-sm font-sans-bold text-foreground">
                  Your subscription is managed on the web
                </Text>
                <Text className="text-xs text-muted-foreground">
                  Plan changes and billing are handled from your account on the
                  web.
                </Text>
                {Platform.OS === "android" ? (
                  <Pressable
                    onPress={() =>
                      Linking.openURL(
                        `${WEB_BASE}/feed/sneaky-lynk/billing`,
                      ).catch(() => {})
                    }
                    className="mt-1 self-start"
                    accessibilityRole="button"
                  >
                    <Text
                      className="text-xs font-sans-bold"
                      style={{ color: semantic.primary }}
                    >
                      OPEN WEB BILLING
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {crossStoreActive ? (
            <View
              className="flex-row items-start gap-3 rounded-2xl p-4"
              style={{
                backgroundColor: "rgba(55,158,216,0.06)",
                borderWidth: 1,
                borderColor: "rgba(55,158,216,0.25)",
              }}
            >
              <Store size={18} color={semantic.primary} />
              <View className="flex-1 gap-1">
                <Text className="text-sm font-sans-bold text-foreground">
                  Already subscribed
                </Text>
                <Text className="text-xs text-muted-foreground">
                  Your subscription is billed through{" "}
                  {Platform.OS === "ios" ? "Google Play or the App Store" : "the App Store or Google Play"}{" "}
                  on another platform, or is part of a DVNT membership. Manage
                  it where you subscribed.
                </Text>
              </View>
            </View>
          ) : null}

          {currentSneakyKey ? (
            <View
              className="flex-row items-start gap-3 rounded-2xl p-4"
              style={{
                backgroundColor: "rgba(55,158,216,0.06)",
                borderWidth: 1,
                borderColor: "rgba(55,158,216,0.25)",
              }}
            >
              <Store size={18} color={semantic.primary} />
              <View className="flex-1 gap-1">
                <Text className="text-sm font-sans-bold text-foreground">
                  Subscribed via {OWN_STORE_NAME}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  Pick a different tier below to switch plans, or manage
                  renewal and cancellation in {OWN_STORE_NAME}.
                </Text>
              </View>
            </View>
          ) : null}

          {isError ? (
            <Pressable onPress={refetch} accessibilityRole="button" accessibilityLabel="Retry subscription verification" className="rounded-2xl p-4">
              <Text className="text-sm text-foreground">Could not verify your subscription. Tap to retry.</Text>
            </Pressable>
          ) : null}

          {/* Tier cards — canonical Sneaky tiers from plans.ts */}
          {LYNK_PLANS.map((p) => {
            const key = p.key;
            const isFree = key === "free";
            const isCurrentPlan = currentSneakyKey
              ? key === currentSneakyKey
              : key === currentKey;
            const pkg = packageByPlan[key];
            // Store price when the catalog is loaded; plans.ts fallback.
            const priceLabel = pkg?.product.priceString ?? p.price;
            const isPurchasable = canSell && !isFree && !isCurrentPlan && !!pkg;
            const sellableInPrinciple = canSell && !isFree && !isCurrentPlan;
            const ctaUnavailableLabel = unavailableReason
              ? offeringsUnavailableCopy(unavailableReason)
              : "Not available right now";
            const isPurchasing = purchasingPlanKey === key;

            return (
              <View
                key={key}
                className="rounded-2xl p-4"
                style={{
                  backgroundColor:
                    !isFree && isPurchasable
                      ? `${color.violet}18`
                      : color.surface,
                  borderWidth: 1.5,
                  borderColor:
                    !isFree && isPurchasable
                      ? color.violet
                      : isCurrentPlan
                        ? `${semantic.success}40`
                        : color.surface2,
                }}
              >
                <View className="flex-row items-start justify-between mb-2">
                  <View className="flex-row items-center gap-2">
                    <Users size={16} color={!isFree ? color.violet : "#888"} />
                    <Text className="text-base font-sans-bold text-foreground">
                      {p.name}
                    </Text>
                    {isCurrentPlan && (
                      <View className="px-2 py-0.5 rounded-full bg-green-500/20">
                        <Text className="text-[10px] font-sans-bold text-green-500">
                          CURRENT
                        </Text>
                      </View>
                    )}
                  </View>
                  <View className="items-end">
                    <Text className="text-lg font-sans-bold text-foreground">
                      {priceLabel}
                    </Text>
                    <Text className="text-xs text-muted-foreground">
                      {p.priceNote}
                    </Text>
                  </View>
                </View>

                <View className="gap-1">
                  {planSneakyBullets(p.features, seatCap).map((f) => (
                    <View key={f} className="flex-row items-center gap-2">
                      <Check size={12} color={semantic.success} />
                      <Text className="text-xs text-muted-foreground">{f}</Text>
                    </View>
                  ))}
                </View>

                {!isPurchasable && sellableInPrinciple ? (
                  /* Disabled, but visible and reasoned — a priced tier with no
                     button at all reads as half-built. */
                  <View
                    className="mt-3 rounded-xl py-3 flex-row items-center justify-center gap-2"
                    style={{ backgroundColor: color.violet, opacity: 0.45 }}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: true }}
                    accessibilityLabel={`Unavailable: ${ctaUnavailableLabel}`}
                  >
                    <Text className="text-white text-sm font-semibold">
                      {ctaUnavailableLabel}
                    </Text>
                  </View>
                ) : null}
                {isPurchasable ? (
                  <Pressable
                    onPress={() => onBuy(key)}
                    disabled={!!purchasingPlanKey || restoring}
                    className="mt-3 rounded-xl py-3 flex-row items-center justify-center gap-2"
                    style={{
                      backgroundColor: color.violet,
                      opacity: !!purchasingPlanKey || restoring ? 0.6 : 1,
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !!purchasingPlanKey || restoring, busy: isPurchasing }}
                  >
                    {isPurchasing ? (
                      <Spinner size={smallSpinnerSize(Platform.OS)} color={color.text} label="Purchasing plan" style={SPINNER_FOLLOWS_PARENT} />
                    ) : (
                      <>
                        <Zap size={15} color={color.text} />
                        <Text className="text-sm font-sans-bold text-white">
                          {currentSneakyKey
                            ? `Switch to ${p.name}`
                            : `Subscribe for ${priceLabel} a month`}
                        </Text>
                        <ChevronRight size={14} color={color.text} />
                      </>
                    )}
                  </Pressable>
                ) : null}
              </View>
            );
          })}

          {/* Restore Purchases — Apple-required affordance. */}
          {billing ? (
            <Pressable
              onPress={onRestore}
              disabled={restoring || !!purchasingPlanKey}
              className="items-center justify-center py-3"
              accessibilityRole="button"
            >
              {restoring ? (
                <Spinner size={smallSpinnerSize(Platform.OS)} color={semantic.primary} label="Restoring purchases" style={SPINNER_FOLLOWS_PARENT} />
              ) : (
                <Text
                  className="text-sm font-sans-bold"
                  style={{ color: semantic.primary }}
                >
                  Restore Purchases
                </Text>
              )}
            </Pressable>
          ) : null}

          {!dismissible && onExit ? (
            <Pressable
              onPress={onExit}
              className="items-center justify-center py-3"
              accessibilityRole="button"
              accessibilityLabel={exitLabel}
            >
              <Text className="text-sm font-sans-bold text-muted-foreground">
                {exitLabel}
              </Text>
            </Pressable>
          ) : null}

          <View className="items-center justify-center gap-1 mt-1">
            <View className="flex-row items-center gap-1">
              <Shield size={10} color="#666" />
              <Text className="text-[10px] text-muted-foreground text-center">
                Subscriptions renew monthly through{" "}
                {Platform.OS === "ios" ? "your Apple ID" : "your Google account"}{" "}
                and can be cancelled anytime in {OWN_STORE_NAME}.
              </Text>
            </View>
          </View>
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}

// ── WEB — legacy Stripe Billing checkout (untouched behavior) ───────────────

function StripeSubscriptionModal({
  visible,
  onClose,
  currentPlan = "free",
  reason = "upgrade",
  dismissible = true,
  onSubscribed,
}: SneakySubscriptionModalProps) {
  // Protect subscription tier/pricing information when visible
  useSneakyLynkCaptureProtection();

  const authUser = useAuthStore((s) => s.user);
  const { entitlements, records, isLoading, isError, refetch } = useEntitlements();
  const seatCap = useLynkRoomSeatCap();
  const { canCheckoutStandalone } = billingSummary(records);
  const canSell = !isLoading && !isError && canCheckoutStandalone;
  const showToast = useUIStore((s) => s.showToast);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const pickerStoreRef = useRef<StoreApi<StripePlanPickerState> | null>(null);
  if (pickerStoreRef.current === null) pickerStoreRef.current = createStripePlanPickerStore();
  const loadingPlanId = useStore(pickerStoreRef.current, (s) => s.loadingPlanId);
  const selectedPlan = useStore(pickerStoreRef.current, (s) => s.selectedPlan);
  const { setLoadingPlanId, setSelectedPlan } = pickerStoreRef.current.getState();
  const isChangingPaidPlan =
    currentPlan === "host_25" || currentPlan === "host_50";

  useEffect(() => {
    if (currentPlan === "host_50") {
      setSelectedPlan("host_25");
      return;
    }
    if (currentPlan === "host_25") {
      setSelectedPlan("host_50");
      return;
    }
    setSelectedPlan("host_25");
  }, [currentPlan, setSelectedPlan]);

  // Closing ends the attempt, so reopening and choosing again is a new
  // request rather than a replay of the last one.
  useEffect(() => {
    if (!visible) useSneakyBillingStore.getState().endCheckoutAttempt();
  }, [visible]);

  const handleSubscribe = useCallback(
    async (planId: string) => {
      if (!subscriptionAuthId(authUser) || planId === "free" || !canSell) return;
      setLoadingPlanId(planId);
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
          onClose();
          return;
        }

        if (data?.updated) {
          billingStore.endCheckoutAttempt();
          showToast(
            "success",
            data?.billing_effect === "upgrade_prorated_now"
              ? "Plan upgraded"
              : "Plan downgraded",
            data?.billing_effect === "upgrade_prorated_now"
              ? "Stripe updated your plan and billed the prorated difference."
              : "Stripe updated your plan and applied any prorated credit to your next invoice.",
          );
          refetch();
          onSubscribed?.(data.plan_id || planId);
          onClose();
          return;
        }

        // Server says user should change plans via billing portal
        if (data?.redirect === "billing_portal") {
          showToast(
            "info",
            "Change Plan",
            "Use the billing portal to change your plan.",
          );
          onClose();
          return;
        }

        if (data?.error) {
          throw new Error(data.error);
        }

        if (data?.url) {
          const result = await WebBrowser.openBrowserAsync(data.url, {
            presentationStyle:
              Platform.OS === "ios"
                ? WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET
                : undefined,
          });

          if (result.type === "cancel" || result.type === "dismiss") {
            const latest = await fetchSubscriptionRecords(supabase, subscriptionAuthId(authUser)!);
            const requested = lynkPlanByLegacyId(planId);
            const activated = !!requested && latest.some((r) => r.planKey === requested.key && isSubscriptionActive(r));
            refetch();
            if (activated) {
              showToast(
                "success",
                "Subscribed",
                `You're on ${requested.name} now.`,
              );
              onSubscribed?.(planId);
              onClose();
            }
          }
        }
      } catch (err: any) {
        console.error("[SneakySubscriptionModal] Error:", err);
        if (
          err?.message?.includes("Already subscribed") ||
          err?.message?.includes("billing portal")
        ) {
          showToast(
            "info",
            "Already Subscribed",
            "Manage your plan in billing settings.",
          );
        } else {
          showToast("error", "Error", err.message || "Subscription failed");
        }
      } finally {
        setLoadingPlanId(null);
      }
    },
    [authUser, onClose, onSubscribed, showToast, canSell, refetch, setLoadingPlanId],
  );

  if (!visible) return null;

  const reasonText = REASON_TEXT[reason];
  const sheetMaxHeight = Math.max(420, height - insets.top - 36);
  const planListMaxHeight = Math.max(260, sheetMaxHeight - 168);

  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(200)}
      className="absolute inset-0"
      style={{
        backgroundColor: "rgba(0,0,0,0.75)",
        zIndex: 20000,
        elevation: 20000,
      }}
    >
      <Pressable
        className="flex-1"
        onPress={dismissible ? onClose : undefined}
        accessible={false}
      />

      <Animated.View
        entering={FadeInUp.duration(300).springify().damping(18)}
        className="bg-card rounded-t-3xl px-5 pt-6"
        style={{
          maxHeight: sheetMaxHeight,
          paddingBottom: Math.max(24, insets.bottom + 18),
        }}
      >
        {dismissible ? (
          <Pressable
            onPress={onClose}
            hitSlop={12}
            className="absolute top-4 right-4 w-8 h-8 items-center justify-center rounded-full bg-muted"
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <X size={16} color="#999" />
          </Pressable>
        ) : null}

        {/* Icon */}
        <View className="items-center mb-3">
          <View
            className="w-14 h-14 rounded-full items-center justify-center"
            style={{ backgroundColor: `${color.violet}20` }}
          >
            <Crown size={26} color={color.violet} />
          </View>
        </View>

        {/* Title + sub */}
        <Text className="text-xl font-sans-bold text-foreground text-center mb-1">
          Upgrade your plan
        </Text>
        <Text className="text-sm text-muted-foreground text-center mb-5 px-4">
          {reasonText}
        </Text>

        {/* Plan cards */}
        <ScrollView
          showsVerticalScrollIndicator={false}
          style={{ maxHeight: planListMaxHeight }}
          bounces={false}
          contentContainerStyle={{ gap: 10, paddingBottom: 16 }}
        >
          {isError ? (
            <Pressable onPress={refetch} accessibilityRole="button">
              <Text className="text-sm text-foreground">Could not verify your subscription. Tap to retry.</Text>
            </Pressable>
          ) : !isLoading && !canCheckoutStandalone ? (
            <Text className="text-sm text-foreground">Your existing plan includes Sneaky Lynk. Manage it in membership settings or the store where you subscribed.</Text>
          ) : null}

          {LYNK_PLANS.map((plan) => {
            const isCurrentPlan = plan.legacyId === currentPlan;
            const isSelected = plan.legacyId === selectedPlan;
            const isLoading = loadingPlanId === plan.legacyId;
            const isFree = plan.key === "free";
            const highlight = plan.key === "sneaky_tier_1";

            return (
              <Pressable
                key={plan.key}
                onPress={() => !isCurrentPlan && !isFree && setSelectedPlan(plan.legacyId)}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled: isCurrentPlan || isFree }}
                accessibilityLabel={`${plan.name}, ${plan.priceLabel}, ${seatCap !== undefined ? `${lynkPeopleLabel(seatCap)}, ` : ""}${plan.durationLabel}${isCurrentPlan ? ", current plan" : ""}`}
                className="rounded-2xl p-4"
                style={{
                  backgroundColor:
                    isSelected && !isFree
                      ? `${color.violet}18`
                      : color.surface,
                  borderWidth: 1.5,
                  borderColor:
                    isSelected && !isFree
                      ? color.violet
                      : isCurrentPlan
                        ? `${semantic.success}40`
                        : color.surface2,
                }}
              >
                <View className="flex-row items-start justify-between mb-2">
                  <View className="flex-row items-center gap-2">
                    <Users
                      size={16}
                      color={highlight ? color.violet : "#888"}
                    />
                    <Text className="text-base font-sans-bold text-foreground">
                      {plan.name}
                    </Text>
                    {highlight && (
                      <View
                        className="px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: color.violet }}
                      >
                        <Text className="text-[10px] font-sans-bold text-white">
                          POPULAR
                        </Text>
                      </View>
                    )}
                    {isCurrentPlan && (
                      <View className="px-2 py-0.5 rounded-full bg-green-500/20">
                        <Text className="text-[10px] font-sans-bold text-green-500">
                          CURRENT
                        </Text>
                      </View>
                    )}
                  </View>
                  <View className="items-end gap-2">
                    <View className="flex-row items-center gap-2">
                      {isSelected && !isCurrentPlan && !isFree ? (
                        <CircleDot size={20} color={color.violet} />
                      ) : (
                        <Circle
                          size={20}
                          color={isCurrentPlan ? semantic.success : "#777"}
                        />
                      )}
                      <View className="items-end">
                        <Text className="text-lg font-sans-bold text-foreground">
                          {plan.price}
                        </Text>
                        {plan.priceNote ? (
                          <Text className="text-xs text-muted-foreground">
                            {plan.priceNote}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  </View>
                </View>

                <View className="gap-1">
                  {planSneakyBullets(plan.features, seatCap).map((f) => (
                    <View key={f} className="flex-row items-center gap-2">
                      <Check size={12} color={semantic.success} />
                      <Text className="text-xs text-muted-foreground">{f}</Text>
                    </View>
                  ))}
                </View>

                {!isFree && !isCurrentPlan && isSelected && (
                  <Pressable
                    onPress={() => handleSubscribe(plan.legacyId)}
                    disabled={!!loadingPlanId || !canSell}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !!loadingPlanId || !canSell, busy: isLoading }}
                    className="mt-3 rounded-xl py-3 flex-row items-center justify-center gap-2"
                    style={{
                      backgroundColor: color.violet,
                      opacity: loadingPlanId ? 0.6 : 1,
                    }}
                  >
                    {isLoading ? (
                      <Spinner size={smallSpinnerSize(Platform.OS)} color={color.text} label="Opening checkout" style={SPINNER_FOLLOWS_PARENT} />
                    ) : (
                      <>
                        <Zap size={15} color={color.text} />
                        <Text className="text-sm font-sans-bold text-white">
                          {isChangingPaidPlan
                            ? plan.key === "sneaky_tier_2"
                              ? "Upgrade plan"
                              : "Downgrade plan"
                            : `Subscribe for ${plan.priceLabel}`}
                        </Text>
                        <ChevronRight size={14} color={color.text} />
                      </>
                    )}
                  </Pressable>
                )}
              </Pressable>
            );
          })}

          <View className="items-center justify-center gap-1 mt-1">
            <View className="flex-row items-center gap-1">
              <Shield size={10} color="#666" />
              <Text className="text-[10px] text-muted-foreground text-center">
                Stripe updates the recurring plan price when you change tiers.
              </Text>
            </View>
          </View>
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}
