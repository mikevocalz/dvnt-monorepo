import { OrganizerGuideLink } from "@dvnt/app/components/organizer-guide-link";
import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import { SPINNER_AS_INDICATOR } from "@dvnt/app/features/events/ui/spinner-layout";
import { confirm } from "@dvnt/app/lib/confirm";
import { toast } from "@dvnt/app/lib/toast";
import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { tokenAlpha } from "@dvnt/app/features/events/token-alpha";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { platformFeePresentation } from "@dvnt/app/lib/organizer/platform-fees";
/**
 * Host Multi-Event Dashboard
 *
 * The "command center" view across every event the caller owns. Stats
 * row at top (this month's sold/revenue + all-time scan rate). Then
 * TONIGHT (events in [-2h, +12h]) prioritized, UPCOMING below,
 * DRAFTS + PAST collapsed by default.
 *
 * Consumes get-host-dashboard edge fn (one round-trip, aggregates
 * across all events server-side). Per-event taps route to the existing
 * single-event admin surfaces (organizer / scanner / staff / attendees).
 */

import React, { useCallback } from "react";
import { useStore } from "zustand";
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  RefreshControl,
  Platform,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import {
  ChevronRight,
  ChevronDown,
  Calendar,
  FilePenLine,
  Trash2,
  Ticket,
  TrendingUp,
} from "lucide-react-native";
import {
  getHostDashboard,
  type HostDashboardEvent,
} from "@dvnt/app/lib/api/privileged";
import { tierAccent } from "@dvnt/app/lib/theme/tier-colors";
import {
  eventDraftsApi,
  type EventDraftSummary,
} from "@dvnt/app/lib/api/event-drafts";
import { DetailBackButton } from "@dvnt/app/components/layout/detail-header";
import { hostDashboardSectionStore } from "../../../stores/host-dashboard-store";

function formatMoney(cents: number): string {
  if (!Number.isFinite(cents)) return "$0";
  const dollars = Math.floor(cents / 100);
  return `$${dollars.toLocaleString()}`;
}

function formatRelativeDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `Tonight · ${d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    })}`;
  }
  return d.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function StatCard({
  label,
  value,
  Icon,
  accent,
}: {
  label: string;
  value: string;
  Icon: typeof Ticket;
  accent: string;
}) {
  return (
    <View style={styles.statCard}>
      <View style={[styles.statIcon, { backgroundColor: `${accent}22` }]}>
        <Icon size={16} color={accent} />
      </View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function EventRow({
  event,
  onPress,
  prominent = false,
}: {
  event: HostDashboardEvent;
  onPress: () => void;
  prominent?: boolean;
}) {
  const sold = event.sold_count;
  const cap = event.capacity ?? null;
  const pct =
    cap && cap > 0 ? Math.min(100, Math.round((sold / cap) * 100)) : null;
  return (
    <Pressable
      onPress={onPress}
      style={[styles.eventRow, prominent && styles.eventRowProminent]}
    >
      {event.cover_image_url ? (
        <Image
          source={{ uri: event.cover_image_url }}
          style={styles.eventThumb}
          contentFit="cover"
          transition={200}
          cachePolicy="memory-disk"
        />
      ) : (
        <View
          style={[
            styles.eventThumb,
            styles.eventThumbFallback,
            prominent && { borderColor: "rgba(255,91,252,0.35)" },
          ]}
        >
          <Calendar size={20} color={tokenAlpha(semantic.info, 0.65)} />
        </View>
      )}
      <View style={styles.eventBody}>
        <Text style={styles.eventTitle} numberOfLines={1}>
          {event.title || "Untitled event"}
        </Text>
        <Text style={styles.eventMeta} numberOfLines={1}>
          {formatRelativeDate(event.start_date)}
        </Text>
        <View style={styles.eventStats}>
          <Text style={styles.eventStat}>
            {sold} valid tickets{cap ? ` · Capacity ${cap}` : ""}
          </Text>
          {event.gross_cents > 0 && (
            <>
              <Text style={styles.dotSep}>·</Text>
              <Text style={styles.eventStat}>
                {formatMoney(event.gross_cents)} ticket + add-on value
              </Text>
            </>
          )}
          {pct != null && (
            <>
              <Text style={styles.dotSep}>·</Text>
              <Text
                style={[
                  styles.eventStat,
                  pct >= 95 && { color: palette.signal },
                  pct >= 75 && pct < 95 && { color: "#F59E0B" },
                ]}
              >
                {pct}% capacity
              </Text>
            </>
          )}
          {event.status === "cancelled" && (
            <View style={styles.cancelBadge}>
              <Text style={styles.cancelText}>Cancelled</Text>
            </View>
          )}
        </View>
      </View>
      <ChevronRight size={18} color="rgba(255,255,255,0.25)" />
    </Pressable>
  );
}

function CollapsibleSection({
  title,
  count,
  events,
  onEventPress,
}: {
  title: string;
  count: number;
  events: HostDashboardEvent[];
  onEventPress: (id: number) => void;
}) {
  const sectionUI = hostDashboardSectionStore.useCreate();
  const open = useStore(sectionUI, (s) => s.open);
  const { setOpen } = sectionUI.getState();
  if (count === 0) return null;
  return (
    <View>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        style={styles.collapseHeader}
      >
        <Text style={styles.sectionLabel}>
          {title} · {count}
        </Text>
        {open ? (
          <ChevronDown size={16} color="rgba(255,255,255,0.45)" />
        ) : (
          <ChevronRight size={16} color="rgba(255,255,255,0.45)" />
        )}
      </Pressable>
      {open &&
        events.map((e) => (
          <EventRow key={e.id} event={e} onPress={() => onEventPress(e.id)} />
        ))}
    </View>
  );
}

function SavedDrafts({
  drafts,
  loading,
  failed,
  onRetry,
  onOpen,
  onDelete,
}: {
  drafts: EventDraftSummary[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <View>
      <Text accessibilityRole="header" style={styles.sectionLabel}>
        Saved drafts{drafts.length > 0 ? ` · ${drafts.length}` : ""}
      </Text>
      {loading ? (
        <Spinner size={smallSpinnerSize(Platform.OS)} color={semantic.info} label="Loading saved drafts" style={SPINNER_AS_INDICATOR} />
      ) : failed ? (
        <View style={styles.draftStatus}>
          <Text style={styles.dim}>Couldn't load saved drafts.</Text>
          <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryBtn}>
            <Text style={styles.retryBtnText}>Retry drafts</Text>
          </Pressable>
        </View>
      ) : drafts.length === 0 ? (
        <View style={styles.draftStatus}>
          <Text style={styles.dim}>No saved drafts yet. Use Save Draft in the event editor.</Text>
        </View>
      ) : null}
      {drafts.map((draft) => (
        <View key={draft.id} style={styles.savedDraftRow}>
          <Pressable
            onPress={() => onOpen(draft.id)}
            style={styles.savedDraftMain}
            accessibilityRole="button"
            accessibilityLabel={`Continue draft ${draft.title || "Untitled event"}`}
          >
            <View style={styles.savedDraftIcon}>
              <FilePenLine size={18} color={semantic.info} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.savedDraftTitle} numberOfLines={1}>
                {draft.title || "Untitled event"}
              </Text>
              <Text style={styles.eventMeta} numberOfLines={1}>
                Updated {new Date(draft.updated_at).toLocaleString()}
                {draft.source_event_id ? " · duplicated event" : ""}
              </Text>
            </View>
            <ChevronRight size={18} color="rgba(255,255,255,0.25)" />
          </Pressable>
          <Pressable
            onPress={() => onDelete(draft.id)}
            style={styles.savedDraftDelete}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Delete draft ${draft.title || "Untitled event"}`}
          >
            <Trash2 size={16} color="rgba(255,255,255,0.45)" />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

export default function HostDashboardScreen() {
  const router = useRouter();
  const user = useAuthStore(s => s.user);
  const accountKey = user ? `${user.id}:${user.authId || ""}` : "";
  const q = useQuery({
    queryKey: ["host-dashboard", accountKey],
    enabled: !!accountKey,
    queryFn: getHostDashboard,
    staleTime: 30_000,
  });
  const savedDrafts = useQuery({
    queryKey: ["event-drafts", accountKey],
    enabled: !!accountKey,
    queryFn: eventDraftsApi.list,
    staleTime: 10_000,
  });

  const openSavedDraft = useCallback(
    async (draftId: string) => {
      try {
        await eventDraftsApi.open(draftId);
        router.push("/(protected)/events/create" as any);
      } catch (error) {
        toast.error("Couldn't open draft", {
          description: error instanceof Error ? error.message : "Try again.",
        });
      }
    },
    [router],
  );

  const deleteSavedDraft = useCallback(
    async (draftId: string) => {
      const confirmed = await confirm({
        title: "Delete draft?",
        message: "This saved draft will be permanently deleted.",
        confirmLabel: "Delete",
        destructive: true,
      });
      if (!confirmed) return;
      void eventDraftsApi
        .delete(draftId)
        .then(() => savedDrafts.refetch())
        .catch((error) =>
          toast.error("Couldn't delete draft", {
            description: error instanceof Error ? error.message : "Try again.",
          }),
        );
    },
    [savedDrafts],
  );

  const goEvent = useCallback(
    (id: number) => router.push(`/(protected)/events/${id}` as any),
    [router],
  );

  // TONIGHT rows route straight to the live war room — that's the
  // screen a host actually wants the moment the event is happening.
  const goLive = useCallback(
    (id: number) => router.push(`/(protected)/events/${id}/live` as any),
    [router],
  );

  const draftSection = accountKey ? (
    <SavedDrafts
      drafts={savedDrafts.data ?? []}
      loading={savedDrafts.isLoading}
      failed={savedDrafts.isError}
      onRetry={() => void savedDrafts.refetch()}
      onOpen={(id) => void openSavedDraft(id)}
      onDelete={deleteSavedDraft}
    />
  ) : null;

  if (q.isLoading || !accountKey) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <View style={styles.header}>
          <DetailBackButton />
          <Text style={styles.headerTitle}>Host Dashboard</Text>
          <OrganizerGuideLink />
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 48 }}>
          {draftSection}
          <Spinner size={smallSpinnerSize(Platform.OS)} color={palette.textFaint} label="Loading dashboard" style={SPINNER_AS_INDICATOR} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (q.isError || !q.data) {
    return (
      <SafeAreaView edges={["top"]} style={styles.container}>
        <View style={styles.header}>
          <DetailBackButton />
          <Text style={styles.headerTitle}>Host Dashboard</Text>
          <OrganizerGuideLink />
        </View>
        <ScrollView
          contentContainerStyle={{ paddingBottom: 48 }}
          refreshControl={
            <RefreshControl
              refreshing={q.isFetching}
              onRefresh={() => void q.refetch()}
              tintColor={palette.textFaint}
            />
          }
        >
          {draftSection}
          <View style={styles.errorWrap}>
            <Text style={styles.dim}>Couldn't load the dashboard. Pull to retry.</Text>
            <Pressable onPress={() => q.refetch()} style={styles.retryBtn}>
              <Text style={styles.retryBtnText}>Retry dashboard</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const data = q.data;
  const empty =
    data.tonight.length === 0 &&
    data.upcoming.length === 0 &&
    data.drafts.length === 0 &&
    data.past.length === 0 &&
    (savedDrafts.data?.length ?? 0) === 0;

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <DetailBackButton />
        <Text style={styles.headerTitle}>Host Dashboard</Text>
        <OrganizerGuideLink />
      </View>

      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={(q.isFetching && !q.isLoading) || savedDrafts.isRefetching}
            onRefresh={() => { void q.refetch(); void savedDrafts.refetch(); }}
            tintColor={palette.textFaint}
          />
        }
        contentContainerStyle={{ paddingBottom: 48 }}
      >
        {draftSection}
        <View style={styles.statsRow}>
          <StatCard
            label="Issued this month"
            value={String(data.stats.monthSold)}
            Icon={Ticket}
            accent={tierAccent("ga")}
          />
          <StatCard
            label="Revenue"
            value={formatMoney(data.stats.monthRevenueCents)}
            Icon={TrendingUp}
            accent={tierAccent("table")}
          />
          <StatCard
            label="Scan rate"
            value={
              data.stats.scanRate != null
                ? `${data.stats.scanRate}%`
                : "—"
            }
            Icon={Calendar}
            accent={tierAccent("free")}
          />
        </View>

        <View accessibilityLabel="DVNT platform fees" style={{marginHorizontal:16,marginBottom:16,padding:16,borderRadius:16,borderWidth:1,borderColor:palette.hairline,backgroundColor:palette.surface}}>
          <Text style={{color:"rgba(255,255,255,0.5)",fontSize:12,marginBottom:12}}>{platformFeePresentation(data.stats.platformFees).period}</Text>
          <Text style={{color:"rgba(255,255,255,0.8)",fontSize:14}}>DVNT platform fees</Text>
          <Text style={{color:semantic.info,fontSize:24,fontWeight:"600",fontVariant:["tabular-nums"],marginTop:8}}>{platformFeePresentation(data.stats.platformFees).amount}</Text>
          <Text style={{color:"rgba(255,255,255,0.5)",fontSize:12,marginTop:8}}>Stripe processing fees excluded</Text>
          {platformFeePresentation(data.stats.platformFees).through && <Text style={{color:"rgba(255,255,255,0.5)",fontSize:12,marginTop:8}}>{platformFeePresentation(data.stats.platformFees).through}</Text>}
          {platformFeePresentation(data.stats.platformFees).asOf && <Text style={{color:"rgba(255,255,255,0.5)",fontSize:12,marginTop:8}}>{platformFeePresentation(data.stats.platformFees).asOf}</Text>}
          {platformFeePresentation(data.stats.platformFees).noTransactions && <Text style={{color:"rgba(255,255,255,0.5)",fontSize:12,marginTop:12}}>No transactions this month</Text>}
          {platformFeePresentation(data.stats.platformFees).unavailable && <Text style={{color:"rgba(255,255,255,0.5)",fontSize:12,marginTop:12}}>{data.stats.platformFees?.status === "pending" ? "Verification pending" : "Verified total unavailable"}</Text>}
        </View>

        {empty ? (
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyTitle}>No events yet</Text>
            <Text style={styles.dim}>
              Create your first event to see it here.
            </Text>
            <Pressable
              onPress={() =>
                router.push("/(protected)/events/create" as any)
              }
              style={styles.createBtn}
            >
              <Text style={styles.createBtnText}>Create an event</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {data.tonight.length > 0 && (
              <>
                <Text style={styles.sectionLabel}>TONIGHT</Text>
                {data.tonight.map((e) => (
                  <EventRow
                    key={e.id}
                    event={e}
                    onPress={() => goLive(e.id)}
                    prominent
                  />
                ))}
              </>
            )}

            {data.upcoming.length > 0 && (
              <>
                <Text style={styles.sectionLabel}>UPCOMING</Text>
                {data.upcoming.map((e) => (
                  <EventRow
                    key={e.id}
                    event={e}
                    onPress={() => goEvent(e.id)}
                  />
                ))}
              </>
            )}

            <CollapsibleSection
              title="DRAFTS"
              count={data.drafts.length}
              events={data.drafts}
              onEventPress={goEvent}
            />
            <CollapsibleSection
              title="PAST"
              count={data.past.length}
              events={data.past}
              onEventPress={goEvent}
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  header: {
    // Full-bleed: this style carries the border and background, so a maxWidth
    // here stops the BAR short of the screen edge, not just its contents. These
    // screens do not cap their body either, so the bar matches what is below it.
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  headerTitle: {
    color: semantic.text,
    fontSize: 17,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  draftStatus: { alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 16 },
  dim: { color: palette.textFaint, fontSize: 13, textAlign: "center" },
  errorWrap: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    paddingHorizontal: 24,
  },
  retryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: tokenAlpha(palette.violet, 0.18),
    borderWidth: 1,
    borderColor: tokenAlpha(palette.violet, 0.4),
  },
  retryBtnText: {
    color: semantic.accent,
    fontSize: 14,
    fontWeight: "600",
  },

  statsRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  statCard: {
    flex: 1,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.surface2,
    borderRadius: 16,
    padding: 12,
    gap: 8,
  },
  statIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  statValue: { color: semantic.text, fontSize: 22, fontWeight: "700", letterSpacing: -0.3 },
  statLabel: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },

  savedDraftRow: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 8,
    borderRadius: 12,
  },
  savedDraftMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingLeft: 8,
  },
  savedDraftIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tokenAlpha(semantic.info, 0.18),
    backgroundColor: tokenAlpha(semantic.info, 0.08),
    alignItems: "center",
    justifyContent: "center",
  },
  savedDraftTitle: {
    color: semantic.text,
    fontSize: 15,
    fontWeight: "600",
  },
  savedDraftDelete: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 4,
  },
  sectionLabel: {
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 8,
    color: "rgba(255,255,255,0.45)",
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
  collapseHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingRight: 16,
  },

  eventRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  eventRowProminent: {
    backgroundColor: "rgba(255,91,252,0.04)",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "rgba(255,91,252,0.12)",
    marginBottom: 8,
  },
  eventThumb: {
    width: 56,
    height: 56,
    borderRadius: 12,
  },
  eventThumbFallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokenAlpha(semantic.info, 0.08),
    borderWidth: 1,
    borderColor: tokenAlpha(semantic.info, 0.18),
  },
  eventBody: { flex: 1, minWidth: 0 },
  eventTitle: { color: semantic.text, fontSize: 15, fontWeight: "600" },
  eventMeta: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 12,
    marginTop: 2,
  },
  eventStats: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 6,
  },
  eventStat: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 12,
    fontWeight: "500",
  },
  dotSep: { color: "rgba(255,255,255,0.3)", fontSize: 12 },
  cancelBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "rgba(252,37,58,0.16)",
    marginLeft: 4,
  },
  cancelText: {
    color: "#FC8FAA",
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },

  emptyWrap: {
    padding: 32,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: {
    color: semantic.text,
    fontSize: 17,
    fontWeight: "600",
  },
  createBtn: {
    marginTop: 16,
    backgroundColor: semantic.text,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 999,
  },
  createBtnText: {
    color: "#000",
    fontSize: 14,
    fontWeight: "600",
  },
});
