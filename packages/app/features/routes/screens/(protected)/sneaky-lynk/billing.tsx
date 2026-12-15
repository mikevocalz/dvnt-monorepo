/**
 * Sneaky Lynk Billing Screen
 * Route: /sneaky-lynk/billing
 *
 * Shows current subscription, plan features, and Stripe Customer Portal link.
 */

import {
  View,
  Text,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Platform,
} from "react-native";
import { useCallback } from "react";
import { useStore } from "zustand";
import { sneakyLynkBillingStore } from "../../../stores/sneaky-lynk-billing-store";
import { useRouter } from "expo-router";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ChevronLeft,
  Crown,
  Check,
  ExternalLink,
  RefreshCw,
  Shield,
  Zap,
  AlertCircle,
} from "lucide-react-native";
import * as WebBrowser from "expo-web-browser";
import { supabase } from "@dvnt/app/lib/supabase/client";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useColorScheme } from "@dvnt/app/lib/hooks";
import { requireBetterAuthToken } from "@dvnt/app/lib/auth/identity";
import { SneakySubscriptionModal } from "@dvnt/app/features/sneaky-lynk";
import { useSneakyLynkCaptureProtection } from "@dvnt/app/features/sneaky-lynk";
import type { SneakyBilling } from "@dvnt/app/features/screens/membership/billing";
import { useEntitlements } from "@dvnt/app/lib/subscription/use-entitlements";
import { billingSummary } from "@dvnt/app/lib/subscription/billing-summary";
import { useLynkRoomSeatCap } from "@dvnt/app/lib/api/lynk-seat-cap";
import {
  lynkDurationLabel,
  lynkPeopleLabel,
} from "@dvnt/app/lib/subscription/lynk-plan-copy";
import { getLynkDisplayName } from "@dvnt/app/lib/branding/lynk-branding";

function BillingScreenContent({
  billing = null,
}: {
  billing?: SneakyBilling | null;
}) {
  // Protect billing/subscription information from capture
  useSneakyLynkCaptureProtection();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useColorScheme();
  const authUser = useAuthStore((s) => s.user);
  const showToast = useUIStore((s) => s.showToast);

  const { entitlements, records, isLoading, isError, refetch: loadSubscription } = useEntitlements();
  const seatCap = useLynkRoomSeatCap();
  const { subscription, planInfo, isActive, isFree, canManageStripe, store } = billingSummary(records);
  const billingUi = sneakyLynkBillingStore.useCreate();
  const isPortalLoading = useStore(billingUi, (s) => s.isPortalLoading);
  const showUpgradeModal = useStore(billingUi, (s) => s.showUpgradeModal);
  const { setIsPortalLoading, setShowUpgradeModal } = billingUi.getState();

  const handleManageBilling = useCallback(async () => {
    if (!authUser?.id) return;
    setIsPortalLoading(true);
    try {
      const token = await requireBetterAuthToken();
      const { data, error } = await supabase.functions.invoke(
        "sneaky-billing-portal",
        {
          body: {},
          headers: {
            Authorization: `Bearer ${token}`,
            "x-auth-token": token,
          },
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

      if (data?.url) {
        await WebBrowser.openBrowserAsync(data.url, {
          presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
        });
        await loadSubscription();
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
  }, [authUser?.id, loadSubscription, showToast]);

  const isPastDue = subscription.status === "past_due";

  const periodEndLabel = subscription?.current_period_end
    ? new Date(subscription.current_period_end).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : null;

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="flex-row items-center px-4 py-3 gap-3">
        <Pressable
          onPress={() => router.back()}
          hitSlop={12}
          className="w-9 h-9 items-center justify-center rounded-full bg-muted"
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ChevronLeft size={20} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-sans-bold text-foreground flex-1">
          {getLynkDisplayName()} Billing
        </Text>
        <Pressable onPress={loadSubscription} hitSlop={12} accessibilityRole="button" accessibilityLabel="Refresh">
          <RefreshCw size={18} color={colors.mutedForeground} />
        </Pressable>
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : isError ? (
        <View className="p-4 gap-3">
          <Text accessibilityRole="alert" className="text-foreground">Could not verify your subscription. Please try again.</Text>
          <Pressable onPress={loadSubscription} accessibilityRole="button"><Text className="text-foreground">Retry</Text></Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, gap: 12 }}
          showsVerticalScrollIndicator={false}
        >
          {/* Current plan card */}
          <View
            className="rounded-2xl p-5 border"
            style={{
              backgroundColor: isActive
                ? "#8A40CF10"
                : "rgba(255,255,255,0.04)",
              borderColor: isActive ? "#8A40CF40" : "rgba(255,255,255,0.08)",
            }}
          >
            <View className="flex-row items-center gap-3 mb-3">
              <View
                className="w-10 h-10 rounded-xl items-center justify-center"
                style={{ backgroundColor: "#8A40CF20" }}
              >
                <Crown size={20} color="#8A40CF" />
              </View>
              <View className="flex-1">
                <Text className="text-base font-sans-bold text-foreground">
                  {planInfo.name}
                </Text>
                <Text className="text-sm text-muted-foreground">
                  {planInfo.price}
                </Text>
              </View>
              <View
                className="px-3 py-1 rounded-full"
                style={{
                  backgroundColor: isActive
                    ? "#22c55e20"
                    : isPastDue
                      ? "#ef444420"
                      : "#88888820",
                }}
              >
                <Text
                  className="text-xs font-sans-semibold"
                  style={{
                    color: isActive
                      ? "#22c55e"
                      : isPastDue
                        ? "#ef4444"
                        : "#888",
                  }}
                >
                  {isActive
                    ? "ACTIVE"
                    : isPastDue
                      ? "PAST DUE"
                      : (subscription?.status?.toUpperCase() ?? "FREE")}
                </Text>
              </View>
            </View>

            <View className="flex-row flex-wrap gap-3" accessibilityRole="list">
              {seatCap !== undefined ? (
                <View className="flex-row items-center gap-1">
                  <Check size={13} color="#22c55e" />
                  <Text className="text-xs text-muted-foreground">
                    {lynkPeopleLabel(seatCap)}
                  </Text>
                </View>
              ) : null}
              <View className="flex-row items-center gap-1">
                <Check size={13} color="#22c55e" />
                <Text className="text-xs text-muted-foreground">
                  {lynkDurationLabel(entitlements.sessionMinutes)}
                </Text>
              </View>
            </View>

            {/* Renewal / cancel notice */}
            {periodEndLabel && (
              <Text className="text-xs text-muted-foreground mt-3">
                {subscription?.cancel_at_period_end
                  ? `Cancels on ${periodEndLabel}`
                  : `Current period ends ${periodEndLabel}`}
              </Text>
            )}
          </View>

          {/* Past due warning */}
          {isPastDue && (
            <View
              className="flex-row gap-3 p-4 rounded-2xl"
              style={{ backgroundColor: "#ef444415" }}
            >
              <AlertCircle size={18} color="#ef4444" />
              <View className="flex-1">
                <Text className="text-sm text-foreground">
                  Your last payment failed. Update your payment method to keep
                  access.
                </Text>
                {subscription?.grace_period_ends_at && (
                  <Text className="text-xs mt-1" style={{ color: "#ef4444" }}>
                    Access will be downgraded on{" "}
                    {new Date(
                      subscription.grace_period_ends_at,
                    ).toLocaleDateString("en-US", {
                      month: "long",
                      day: "numeric",
                    })}
                  </Text>
                )}
              </View>
            </View>
          )}

          {/* Manage billing button (only if has stripe sub) */}
          {canManageStripe && (
            <Pressable
              onPress={handleManageBilling}
              disabled={isPortalLoading}
              accessibilityRole="button"
              accessibilityState={{ disabled: isPortalLoading, busy: isPortalLoading }}
              className="flex-row items-center justify-between bg-card rounded-2xl p-4"
              style={{ opacity: isPortalLoading ? 0.6 : 1 }}
            >
              <View className="flex-row items-center gap-3">
                <ExternalLink size={18} color={colors.foreground} />
                <View>
                  <Text className="text-sm font-sans-semibold text-foreground">
                    Manage Subscription
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    Update card, cancel, or change plan
                  </Text>
                </View>
              </View>
              {isPortalLoading ? (
                <ActivityIndicator
                  size="small"
                  color={colors.mutedForeground}
                />
              ) : (
                <ChevronLeft
                  size={16}
                  color={colors.mutedForeground}
                  style={{ transform: [{ rotate: "180deg" }] }}
                />
              )}
            </Pressable>
          )}

          {/* Upgrade CTA — with the RC billing seam injected the modal sells
              via IAP on iOS (3.1.1-compliant); without it (expo-go / missing
              pod) free iOS users keep the visit-the-web notice. */}
          {Platform.OS === "ios" && isFree && !billing ? (
            <View
              className="rounded-2xl p-4 items-center gap-1"
              style={{
                backgroundColor: "rgba(255,255,255,0.04)",
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.08)",
              }}
            >
              <Text className="text-sm font-sans-semibold text-foreground text-center">
                Manage Your Plan
              </Text>
              <Text className="text-xs text-muted-foreground text-center">
                Visit dvntapp.live on the web to subscribe or change your plan.
              </Text>
            </View>
          ) : (
            <Pressable
              onPress={() => setShowUpgradeModal(true)}
              accessibilityRole="button"
              className="flex-row items-center justify-center gap-2 rounded-2xl py-4"
              style={{ backgroundColor: "#8A40CF" }}
            >
              <Zap size={16} color="#fff" />
              <Text className="text-sm font-sans-bold text-white">
                {store ? "Manage Store Plan" : isFree ? "Upgrade Plan" : "Change Plan"}
              </Text>
            </Pressable>
          )}

          {/* iOS compliance */}
          {canManageStripe && (
            <View className="items-center justify-center gap-1 mt-2">
              <View className="flex-row items-center gap-1">
                <Shield size={11} color="#666" />
                <Text className="text-[11px] text-muted-foreground text-center">
                  Your plan renews monthly. Cancel anytime from Manage
                  Subscription.
                </Text>
              </View>
            </View>
          )}
        </ScrollView>
      )}

      {/* Upgrade modal */}
      {showUpgradeModal && (
        <SneakySubscriptionModal
          visible={showUpgradeModal}
          onClose={() => {
            setShowUpgradeModal(false);
            loadSubscription();
          }}
          currentPlan={subscription?.plan_id ?? "free"}
          reason="upgrade"
          billing={billing}
        />
      )}
    </View>
  );
}

export default function BillingScreen({
  billing = null,
}: {
  /** Native RC billing seam, injected by the apps/mobile route file. */
  billing?: SneakyBilling | null;
}) {
  const router = useRouter();
  return (
    <ErrorBoundary screenName="Billing" onGoBack={() => router.back()}>
      <BillingScreenContent billing={billing} />
    </ErrorBoundary>
  );
}
