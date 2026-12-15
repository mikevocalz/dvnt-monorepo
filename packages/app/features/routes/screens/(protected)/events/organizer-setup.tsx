/**
 * Organizer Setup Screen
 *
 * Premium Stripe Connect onboarding. Premium polish:
 *   - Animated progress bar showing X / 4 steps complete
 *   - Pending verification reason shown plainly ("Verifying your address")
 *   - Realtime subscription on organizer_accounts so the screen auto-flips
 *     to Active the second the webhook fires (no manual refresh needed)
 *   - Success celebration when fully activated (haptic + scale bounce)
 */

import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import { SPINNER_AS_INDICATOR } from "@dvnt/app/features/events/ui/spinner-layout";
import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { View, Text, Pressable, ActivityIndicator, Platform } from "react-native";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";
import { ORGANIZER_PAYOUT_GUIDANCE, ORGANIZER_PAYOUT_HISTORY_HINT, ORGANIZER_TICKET_FEES_HINT } from "@dvnt/app/lib/payments/organizer-payout-copy";
import { useCallback, useEffect, useRef } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import Animated, {
  FadeIn,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  Easing,
} from "react-native-reanimated";
import {
  CreditCard,
  CheckCircle,
  ExternalLink,
  AlertCircle,
  DollarSign,
  Shield,
  Banknote,
  Clock,
  Sparkles,
} from "lucide-react-native";
import * as WebBrowser from "expo-web-browser";
import * as Haptics from "expo-haptics";
import {
  organizerApi,
  type OrganizerStatus,
} from "@dvnt/app/lib/api/organizer";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useOrganizerSetupUIStore } from "@dvnt/app/lib/stores/organizer-setup-ui-store";
import {
  captureVisit,
  useScreenVisit,
} from "@dvnt/app/lib/stores/screen-visit";
import { supabase } from "@dvnt/app/lib/supabase/client";

import { freshChannel } from "@dvnt/app/lib/supabase/realtime";
import { DETAIL_HEADER_ROW } from "@dvnt/app/components/layout/screen-shell";
import { DetailBackButton } from "@dvnt/app/components/layout/detail-header";
const REQ_LABELS: Record<string, string> = {
  "individual.address.city": "city",
  "individual.address.line1": "street",
  "individual.address.postal_code": "zip code",
  "individual.address.state": "state",
  "individual.address": "address",
  "individual.id_number": "social security number",
  "individual.verification.document": "ID document",
  "individual.verification.additional_document": "additional ID",
  external_account: "bank account",
  "tos_acceptance.date": "terms acceptance",
  "business_profile.mcc": "industry",
  "business_profile.url": "business website",
};

function humanizeRequirements(fields: string[]): string {
  const labels = fields.map((f) => REQ_LABELS[f] || f.replace(/_/g, " "));
  const unique = [...new Set(labels)];
  if (unique.length === 0) return "";
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return `${unique.slice(0, -1).join(", ")}, and ${unique[unique.length - 1]}`;
}

/** Turn a Stripe requirement code into a specific, actionable instruction. */
function requirementAction(field: string): string {
  const label = REQ_LABELS[field] || field.replace(/_/g, " ");
  if (field.includes("verification.document")) return `Upload your ${label}`;
  if (field.includes("id_number")) return `Add your ${label}`;
  if (field === "external_account") return `Verify your ${label}`;
  if (field.includes("tos_acceptance")) return "Accept the terms of service";
  return `Add your ${label}`;
}

/** Format requirements.current_deadline (unix seconds or ISO) as a date. */
function formatDeadline(
  value: string | number | null | undefined,
): string | null {
  if (value == null) return null;
  const d =
    typeof value === "number"
      ? new Date(value * 1000)
      : /^\d+$/.test(value)
        ? new Date(parseInt(value, 10) * 1000)
        : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Human copy for a restricted account's disabled_reason. */
function disabledReasonCopy(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (reason.startsWith("requirements.past_due"))
    return "Some required details are past due. Complete them now to keep selling.";
  if (reason.startsWith("requirements.pending_verification")) return null;
  if (reason.startsWith("rejected"))
    return "Stripe could not verify this account. Contact support to resolve it.";
  if (reason === "listed" || reason === "under_review")
    return "Stripe is reviewing your account. No action is needed right now.";
  if (reason === "platform_paused" || reason === "other")
    return "Payouts are temporarily paused. Finish any outstanding steps below.";
  return null;
}

function OrganizerSetupContent() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const showToast = useUIStore((s) => s.showToast);
  const userAuthId = useAuthStore((s) => s.user?.authId);

  const status = useOrganizerSetupUIStore((s) => s.status);
  const isLoading = useOrganizerSetupUIStore((s) => s.isLoading);
  const isOnboarding = useOrganizerSetupUIStore((s) => s.isOnboarding);
  const setStatus = useOrganizerSetupUIStore((s) => s.setStatus);
  const setIsLoading = useOrganizerSetupUIStore((s) => s.setIsLoading);
  const setIsOnboarding = useOrganizerSetupUIStore((s) => s.setIsOnboarding);
  useScreenVisit(useOrganizerSetupUIStore);
  const celebratedRef = useRef(false);

  const checkStatus = useCallback(async () => {
    const onThisVisit = captureVisit(useOrganizerSetupUIStore);
    const result = await organizerApi.getStatus();
    if (!onThisVisit()) return;
    setStatus(result);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  // Realtime: when the webhook updates organizer_accounts for this host,
  // re-fetch immediately so charges/payouts checkmarks flip without poll.
  useEffect(() => {
    if (!userAuthId) return;
    const channel = freshChannel(`organizer-rt:${userAuthId}:${Date.now()}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "organizer_accounts",
          filter: `host_id=eq.${userAuthId}`,
        },
        () => {
          checkStatus();
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userAuthId, checkStatus]);

  // Soft polling when in verification limbo — webhook is the source of
  // truth, but Stripe can take a moment to fire it. Poll every 5s while
  // the user is on the screen and not fully active.
  useEffect(() => {
    if (status.charges_enabled && status.payouts_enabled) return;
    const timer = setInterval(() => {
      checkStatus();
    }, 5000);
    return () => clearInterval(timer);
  }, [status.charges_enabled, status.payouts_enabled, checkStatus]);

  const stepsDone =
    (status.connected ? 1 : 0) +
    (status.details_submitted ? 1 : 0) +
    (status.charges_enabled ? 1 : 0) +
    (status.payouts_enabled ? 1 : 0);
  const isFullyConnected = stepsDone === 4;

  const isRestricted =
    status.connected &&
    status.details_submitted &&
    (!status.charges_enabled || !status.payouts_enabled);

  const isStripeReviewing =
    isRestricted &&
    (status.disabled_reason === "requirements.pending_verification" ||
      (status.pending_verification?.length ?? 0) > 0) &&
    (status.currently_due?.length ?? 0) === 0;

  const blockingFields = status.currently_due ?? [];
  const reviewingFields = status.pending_verification ?? [];
  const pastDueFields = status.past_due ?? [];
  const actionFields = [...new Set([...pastDueFields, ...blockingFields])];
  const deadlineLabel = formatDeadline(status.current_deadline);
  const reasonCopy = isStripeReviewing
    ? null
    : disabledReasonCopy(status.disabled_reason);

  // Animated progress
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withSpring(stepsDone / 4, {
      damping: 18,
      stiffness: 150,
    });
  }, [stepsDone, progress]);
  const progressStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%`,
  }));

  // Celebration when fully active
  const successScale = useSharedValue(1);
  useEffect(() => {
    if (isFullyConnected && !celebratedRef.current) {
      celebratedRef.current = true;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      successScale.value = withTiming(1, { duration: 0 }, () => {
        "worklet";
      });
      successScale.value = withSpring(
        1.08,
        { damping: 12, stiffness: 220 },
        () => {
          "worklet";
          successScale.value = withSpring(1, {
            damping: 18,
            stiffness: 220,
          });
        },
      );
    }
  }, [isFullyConnected, successScale]);
  const successPulse = useAnimatedStyle(() => ({
    transform: [{ scale: successScale.value }],
  }));

  const openStripeUrl = useCallback(
    async (url: string) => {
      await WebBrowser.openAuthSessionAsync(url, "dvnt://stripe/connect");
      await checkStatus();
    },
    [checkStatus],
  );

  const handleStartOnboarding = useCallback(async () => {
    const onThisVisit = captureVisit(useOrganizerSetupUIStore);
    setIsOnboarding(true);
    try {
      const result = isRestricted
        ? await organizerApi.resumeVerification()
        : await organizerApi.startOnboarding();
      if (result.error) {
        showToast("error", "Error", result.error);
        return;
      }
      if (!result.url) {
        showToast("error", "Error", "No URL returned. Please try again.");
        return;
      }
      await openStripeUrl(result.url);
    } catch (err: any) {
      showToast("error", "Error", err.message || "Failed to open Stripe");
    } finally {
      if (onThisVisit()) setIsOnboarding(false);
    }
  }, [showToast, isRestricted, openStripeUrl]);

  // Pick the right CTA copy
  let ctaLabel = "Connect with Stripe";
  if (isFullyConnected) ctaLabel = "";
  else if (isStripeReviewing) ctaLabel = "Check again";
  else if (isRestricted) ctaLabel = "Update Verification";
  else if (status.connected) ctaLabel = "Continue Setup";

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="w-full py-3">
        {/* Bar is full-bleed; only its CONTENTS cap to the content column. */}
        <View className="flex-row items-center px-4 gap-3" style={DETAIL_HEADER_ROW}>
        <DetailBackButton />
        <Text className="text-lg font-sans-bold text-foreground flex-1">
          Organizer Setup
        </Text>
      </View>
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={palette.violet} size="large" />
        </View>
      ) : (
        <Animated.ScrollView
          entering={FadeIn.duration(300)}
          className="flex-1 px-5"
          contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
        >
          {/* Status card */}
          <Animated.View
            entering={FadeInDown.delay(80)
              .duration(300)
              .springify()
              .damping(18)}
            style={successPulse}
            className="bg-card rounded-3xl border border-border p-5 mt-4"
          >
            <View className="flex-row items-center gap-3 mb-4">
              <View
                className={`w-12 h-12 rounded-full items-center justify-center ${
                  isFullyConnected
                    ? "bg-green-500/15"
                    : isStripeReviewing
                      ? "bg-amber-400/15"
                      : "bg-primary/10"
                }`}
              >
                {isFullyConnected ? (
                  <CheckCircle size={24} color={semantic.success} />
                ) : isStripeReviewing ? (
                  <Clock size={22} color="#F59E0B" />
                ) : (
                  <CreditCard size={24} color={palette.violet} />
                )}
              </View>
              <View className="flex-1">
                <Text className="text-base font-sans-bold text-foreground">
                  {isFullyConnected
                    ? "You're set"
                    : isStripeReviewing
                      ? "Stripe is reviewing"
                      : status.connected
                        ? "Setup incomplete"
                        : "Connect your bank"}
                </Text>
                <Text className="text-xs text-muted-foreground mt-0.5">
                  {isFullyConnected
                    ? "Ticket revenue will land in your bank"
                    : isStripeReviewing
                      ? `Verifying ${humanizeRequirements(reviewingFields)} (typically 5–30 min)`
                      : blockingFields.length > 0
                        ? `Stripe still needs: ${humanizeRequirements(blockingFields)}`
                        : "Required to sell paid tickets"}
                </Text>
              </View>
              {isFullyConnected && <Sparkles size={20} color={semantic.success} />}
            </View>

            {/* Progress bar */}
            <View className="h-1.5 rounded-full bg-white/5 overflow-hidden mb-4">
              <Animated.View
                style={[progressStyle]}
                className={`h-full rounded-full ${
                  isFullyConnected ? "bg-green-500" : "bg-primary"
                }`}
              />
            </View>
            <Text className="text-[11px] text-muted-foreground mb-4 -mt-2">
              {stepsDone} of 4 steps complete
            </Text>

            {/* Status checklist */}
            <View className="gap-2.5 mb-5">
              <StatusRow label="Account created" done={!!status.connected} />
              <StatusRow
                label="Details submitted"
                done={!!status.details_submitted}
              />
              <StatusRow
                label="Charges enabled"
                done={!!status.charges_enabled}
                pending={
                  !status.charges_enabled &&
                  isStripeReviewing &&
                  reviewingFields.length > 0
                }
              />
              <StatusRow
                label="Payouts enabled"
                done={!!status.payouts_enabled}
                pending={
                  !status.payouts_enabled &&
                  isStripeReviewing &&
                  reviewingFields.length > 0
                }
              />
            </View>

            {/* Deadline banner — from stored requirements.current_deadline */}
            {!isFullyConnected && deadlineLabel && actionFields.length > 0 && (
              <View className="flex-row items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 mb-4">
                <Clock size={15} color="#F59E0B" />
                <Text className="text-xs text-amber-300 flex-1">
                  Complete the steps below by {deadlineLabel} to keep selling
                  tickets.
                </Text>
              </View>
            )}

            {/* Restricted / disabled reason — specific, not generic */}
            {!isFullyConnected && reasonCopy && (
              <View className="flex-row items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/8 px-3.5 py-2.5 mb-4">
                <AlertCircle
                  size={15}
                  color={semantic.danger}
                  style={{ marginTop: 2 }}
                />
                <Text className="text-xs text-red-300 flex-1">
                  {reasonCopy}
                </Text>
              </View>
            )}

            {/* Actionable requirement checklist from stored currently/past due */}
            {!isFullyConnected && actionFields.length > 0 && (
              <View className="rounded-xl border border-white/8 bg-white/3 p-3.5 mb-4">
                <Text className="text-xs font-sans-semibold text-white/70 mb-2">
                  Stripe still needs
                </Text>
                <View className="gap-2">
                  {actionFields.map((field) => {
                    const isPastDue = pastDueFields.includes(field);
                    return (
                      <View
                        key={field}
                        className="flex-row items-center gap-2.5"
                      >
                        <AlertCircle
                          size={14}
                          color={isPastDue ? semantic.danger : "#F59E0B"}
                        />
                        <Text
                          className={`text-sm ${isPastDue ? "text-red-300" : "text-foreground"}`}
                        >
                          {requirementAction(field)}
                          {isPastDue ? "  • past due" : ""}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {!isFullyConnected && ctaLabel !== "" && (
              <Pressable
                onPress={
                  isStripeReviewing ? checkStatus : handleStartOnboarding
                }
                disabled={isOnboarding}
                className="bg-primary rounded-full py-3.5 flex-row items-center justify-center gap-2"
                style={{ opacity: isOnboarding ? 0.6 : 1 }}
              >
                {isOnboarding ? (
                  <Spinner size={smallSpinnerSize(Platform.OS)} color="#000" label="Loading" style={SPINNER_AS_INDICATOR} />
                ) : (
                  <>
                    {!isStripeReviewing && (
                      <ExternalLink size={18} color="#000" />
                    )}
                    <Text className="text-base font-sans-bold text-primary-foreground">
                      {ctaLabel}
                    </Text>
                  </>
                )}
              </Pressable>
            )}

            {isFullyConnected && (
              <Pressable
                onPress={() => router.push("/(protected)/events/create")}
                className="bg-green-500/15 border border-green-500/40 rounded-full py-3.5 flex-row items-center justify-center gap-2"
              >
                <Sparkles size={18} color={semantic.success} />
                <Text className="text-base font-sans-bold text-green-400">
                  Create your first event
                </Text>
              </Pressable>
            )}
          </Animated.View>

          {/* Info cards */}
          <Animated.View
            entering={FadeInDown.delay(200)
              .duration(300)
              .springify()
              .damping(18)}
            className="mt-5 gap-3"
          >
            <InfoCard
              icon={<DollarSign size={18} color={semantic.success} />}
              title="Revenue"
              description={ORGANIZER_TICKET_FEES_HINT}
            />
            <InfoCard
              icon={<Banknote size={18} color="#3B82F6" />}
              title="Payouts"
              description={`${ORGANIZER_PAYOUT_GUIDANCE} ${ORGANIZER_PAYOUT_HISTORY_HINT}`}
            />
            <InfoCard
              icon={<Shield size={18} color={palette.violet} />}
              title="Security"
              description="Powered by Stripe Connect. Your banking and ID info never touches our servers."
            />
          </Animated.View>
        </Animated.ScrollView>
      )}
    </View>
  );
}

function StatusRow({
  label,
  done,
  pending,
}: {
  label: string;
  done: boolean;
  pending?: boolean;
}) {
  return (
    <View className="flex-row items-center gap-2.5">
      {done ? (
        <CheckCircle size={16} color={semantic.success} />
      ) : pending ? (
        <Clock size={16} color="#F59E0B" />
      ) : (
        <AlertCircle size={16} color="#6B7280" />
      )}
      <Text
        className={`text-sm ${
          done
            ? "text-foreground"
            : pending
              ? "text-amber-400"
              : "text-muted-foreground"
        }`}
      >
        {label}
        {pending && !done && "  • verifying"}
      </Text>
    </View>
  );
}

function InfoCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <View className="bg-card/50 rounded-xl border border-border/50 p-4 flex-row gap-3">
      <View className="mt-0.5">{icon}</View>
      <View className="flex-1">
        <Text className="text-sm font-sans-semibold text-foreground">
          {title}
        </Text>
        <Text className="text-xs text-muted-foreground mt-0.5 leading-4">
          {description}
        </Text>
      </View>
    </View>
  );
}

export default function OrganizerSetupScreen() {
  const router = useRouter();
  return (
    <ErrorBoundary screenName="OrganizerSetup" onGoBack={() => router.back()}>
      <OrganizerSetupContent />
    </ErrorBoundary>
  );
}
