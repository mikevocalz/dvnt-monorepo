/**
 * Host Disputes Screen (native)
 *
 * The organizer's dispute queue: cases needing a response first, earliest
 * deadline first, with verified amount, deadline (with time zone) and what to
 * gather. A failed load is an error with retry, and an incomplete list is
 * never shown as "no disputes". Presentation rules are shared with web
 * (`lib/payments/organizer-disputes`); loaded data lives in the Zustand
 * `useHostDisputesUIStore`, keyed by the signed-in viewer.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo } from "react";
import { View, Text, Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "expo-router";
import { SettingsCloseButton } from "@dvnt/app/components/settings-back-button";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { AlertTriangle, Clock, ShieldAlert } from "lucide-react-native";
import { LegendList } from "@dvnt/app/components/list";
import { PaymentsListSkeleton } from "@dvnt/app/components/skeletons";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { hostDisputesApi } from "@dvnt/app/lib/api/payments";
import type { Dispute } from "@dvnt/app/lib/types/payments";
import {
  DISPUTE_COPY,
  DISPUTE_TONE_COLORS,
  actionSummary,
  disputeEvidenceChecklist,
  disputeListState,
  disputeReasonLabel,
  disputeStatusView,
  formatDisputeAmount,
  formatDisputeDate,
  formatResponseDeadline,
  needsResponse,
} from "@dvnt/app/lib/payments/organizer-disputes";
import { useHostDisputesUIStore } from "@dvnt/app/features/settings/host-disputes-ui-store";

export default function HostDisputesScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();

  useLayoutEffect(() => {
    navigation.setOptions({
      headerShown: true,
      title: "Disputes",
      headerBackButtonDisplayMode: "minimal",
      headerLeft: () => null,
      headerTintColor: "#fff",
      headerStyle: { backgroundColor: "#000" },
      headerTitleStyle: {
        color: "#fff",
        fontFamily: "Inter-SemiBold",
        fontSize: 17,
      },
      headerShadowVisible: false,
      headerRight: () => <SettingsCloseButton />,
    });
  }, [navigation]);

  const viewer = useAuthStore((s) => (s.user?.id ? String(s.user.id) : null));
  const ownerId = useHostDisputesUIStore((s) => s.ownerId);
  const result = useHostDisputesUIStore((s) => s.result);
  const failed = useHostDisputesUIStore((s) => s.failed);
  const reloadToken = useHostDisputesUIStore((s) => s.reloadToken);
  const selectedId = useHostDisputesUIStore((s) => s.selectedId);
  const begin = useHostDisputesUIStore((s) => s.begin);
  const resolve = useHostDisputesUIStore((s) => s.resolve);
  const fail = useHostDisputesUIStore((s) => s.fail);
  const retry = useHostDisputesUIStore((s) => s.retry);
  const refresh = useHostDisputesUIStore((s) => s.refresh);
  const authStatus = useAuthStore((s) => s.authStatus);
  const open = useHostDisputesUIStore((s) => s.open);
  const close = useHostDisputesUIStore((s) => s.close);
  const pending = useHostDisputesUIStore((s) => s.pending);
  const loadingMore = useHostDisputesUIStore((s) => s.loadingMore);
  const moreFailed = useHostDisputesUIStore((s) => s.moreFailed);
  const beginMore = useHostDisputesUIStore((s) => s.beginMore);
  const appendPage = useHostDisputesUIStore((s) => s.appendPage);
  const failMore = useHostDisputesUIStore((s) => s.failMore);

  const loadMore = useCallback(async () => {
    if (!viewer) return;
    const cursor = beginMore(viewer);
    if (!cursor) return;
    try {
      appendPage(viewer, cursor, await hostDisputesApi.list(cursor, { strict: true }));
    } catch (err) {
      console.error("[HostDisputes] load more error:", err);
      failMore(viewer);
    }
  }, [viewer, beginMore, appendPage, failMore]);

  useEffect(() => {
    if (!viewer) return;
    let current = true;
    begin(viewer);
    hostDisputesApi
      .list(undefined, { strict: true })
      .then((data) => { if (current) resolve(viewer, data); })
      .catch((err) => {
        console.error("[HostDisputes] load error:", err);
        if (current) fail(viewer);
      });
    return () => {
      current = false;
      close();
    };
  }, [viewer, reloadToken, begin, resolve, fail, close]);

  const footer = (state: ReturnType<typeof disputeListState>) =>
    (state.kind === "list" || state.kind === "empty") && state.hasMore ? (
      <View className="items-center px-4 pt-2 pb-4 gap-2">
        <Text accessibilityRole={moreFailed ? "alert" : undefined} className="text-sm text-muted-foreground text-center">
          {moreFailed ? DISPUTE_COPY.loadMoreFailed : DISPUTE_COPY.moreToLoad}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy: loadingMore, disabled: loadingMore }}
          disabled={loadingMore}
          onPress={loadMore}
          className="min-h-11 justify-center rounded-xl border border-border px-5"
        >
          <Text className="text-sm font-sans-semibold text-primary">
            {loadingMore ? DISPUTE_COPY.loadingMore : DISPUTE_COPY.loadMore}
          </Text>
        </Pressable>
      </View>
    ) : null;

  const state = useMemo(
    () => disputeListState({
      result: viewer && ownerId === viewer ? result : null,
      failed: !!viewer && ownerId === viewer && failed,
    }),
    [viewer, ownerId, result, failed],
  );

  const banner = state.kind === "error" ? DISPUTE_COPY.loadFailed
    : (state.kind === "list" || state.kind === "empty") && state.incomplete ? DISPUTE_COPY.incomplete
    : null;

  const header = (
    <View className="px-4 pt-2">
      {state.kind === "list" ? (
        <Text className="text-sm text-muted-foreground mb-3">{actionSummary(state.actionCount)}</Text>
      ) : null}
      {banner ? (
        <View
          accessibilityRole={state.kind === "error" ? "alert" : undefined}
          className="mb-3 rounded-xl border border-amber-300/25 bg-amber-300/5 px-4 py-3"
        >
          <Text className="text-sm text-foreground">{banner}</Text>
          <Pressable accessibilityRole="button" onPress={retry} className="mt-2 min-h-11 justify-center self-start">
            <Text className="text-sm font-sans-semibold text-primary">Try again</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  if (!viewer && authStatus !== "loading") {
    return (
      <View className="flex-1 bg-background px-5 pt-8">
        <Text className="text-sm text-foreground">Sign in to review disputes.</Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      {state.kind === "loading" && <PaymentsListSkeleton rows={4} />}

      {(state.kind === "error" || state.kind === "empty") && header}

      {state.kind === "empty" && (
        <Animated.View entering={FadeIn.duration(400)} className="flex-1 items-center justify-center px-8">
          <ShieldAlert size={56} color="rgba(255,255,255,0.25)" />
          <Text accessibilityRole="header" className="text-lg font-sans-semibold text-foreground mt-4">
            {state.verified ? DISPUTE_COPY.emptyVerifiedTitle : DISPUTE_COPY.emptyUnverifiedTitle}
          </Text>
          <Text className="text-sm text-muted-foreground text-center mt-1">
            {state.verified ? DISPUTE_COPY.emptyVerifiedBody : DISPUTE_COPY.emptyUnverifiedBody}
          </Text>
        </Animated.View>
      )}
      {state.kind === "empty" && footer(state)}

      {state.kind === "list" && (
        <LegendList
          data={state.disputes}
          keyExtractor={(item: Dispute) => item.id}
          ListHeaderComponent={header}
          ListFooterComponent={footer(state)}
          renderItem={({ item, index }: { item: Dispute; index: number }) => (
            <DisputeCard
              dispute={item}
              index={index}
              expanded={selectedId === item.id}
              onPress={() => (selectedId === item.id ? close() : open(item.id))}
            />
          )}
          estimatedItemSize={130}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 20 }}
          onRefresh={refresh}
          refreshing={pending && !!result}
        />
      )}
    </View>
  );
}

function DisputeCard({
  dispute,
  index,
  expanded,
  onPress,
}: {
  dispute: Dispute;
  index: number;
  expanded: boolean;
  onPress: () => void;
}) {
  const status = disputeStatusView(dispute);
  const colors = DISPUTE_TONE_COLORS[status.tone];
  const amount = formatDisputeAmount(dispute);
  const deadline = formatResponseDeadline(dispute.evidenceDueBy);
  const opened = formatDisputeDate(dispute.createdAt);
  const subject = dispute.eventTitle || (dispute.orderId ? `Order ${dispute.orderId}` : "Charge on your Stripe account");
  const act = needsResponse(dispute);

  return (
    <Animated.View entering={FadeInDown.delay(Math.min(index, 8) * 50).duration(300).springify().damping(18)}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${amount}, ${subject}, ${status.label}${act ? `, respond by ${deadline ?? "the deadline in Stripe"}` : ""}`}
        accessibilityHint={expanded ? "Hides what to gather" : "Shows the reason and what to gather"}
        onPress={onPress}
        className="mx-4 mb-3 bg-card rounded-2xl border border-border p-4 active:opacity-80"
      >
        <View className="flex-row items-start justify-between mb-2">
          <View className="flex-1 mr-3">
            <Text className="text-[15px] font-sans-semibold text-foreground">{amount}</Text>
            <Text className="text-xs text-muted-foreground mt-0.5" numberOfLines={1}>{subject}</Text>
          </View>
          <View className="rounded-md px-2 py-1" style={{ backgroundColor: colors.bg }}>
            <Text className="text-xs font-sans-semibold" style={{ color: colors.text }}>{status.label}</Text>
          </View>
        </View>

        {act && (
          <View className="flex-row items-center gap-2 bg-destructive/10 rounded-xl p-3 mt-1">
            <AlertTriangle size={14} color="#F87171" />
            <Text className="text-xs font-sans-semibold flex-1" style={{ color: "#FCA5A5" }}>
              {deadline ? `Respond by ${deadline}` : DISPUTE_COPY.noDeadline}
            </Text>
          </View>
        )}

        {expanded && (
          <View className="mt-3 gap-2">
            <Text className="text-sm text-foreground">{disputeReasonLabel(dispute)}</Text>
            {dispute.providerVerified !== true ? (
              <Text className="text-sm text-muted-foreground">{DISPUTE_COPY.unverifiedDetail}</Text>
            ) : null}
            {act ? (
              <>
                <Text className="text-sm font-sans-semibold text-foreground">What to gather</Text>
                {disputeEvidenceChecklist(dispute).map((line) => (
                  <Text key={line} className="text-sm text-muted-foreground">{`• ${line}`}</Text>
                ))}
                <Text className="text-sm text-muted-foreground">{DISPUTE_COPY.submitInStripe}</Text>
              </>
            ) : null}
          </View>
        )}

        <View className="flex-row items-center gap-3 mt-2 pt-2 border-t border-border">
          <Clock size={12} color="#9CA3AF" />
          <Text className="text-xs text-muted-foreground">
            {opened ? `Opened ${opened}` : "Opened date unavailable"}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}
