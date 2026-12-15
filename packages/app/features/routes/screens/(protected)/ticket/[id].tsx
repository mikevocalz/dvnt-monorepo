import { defaultTicketTypeName, ticketCategoryLabel } from "@dvnt/app/lib/tickets/ticket-category";
/**
 * View Ticket — Luxury Digital Pass
 * posh.vip-style VIP ticket with glassmorphism, tier accents, and animated QR
 */

import React from "react";
import { useStore } from "zustand";
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from "react-native";
import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import {
  RefreshCw,
  TicketX,
  Shield,
  WalletCards,
  CalendarDays,
  ChevronRight,
  Sparkles,
  CheckCircle2,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";
import { Motion } from "@legendapp/motion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEventRealtime } from "@dvnt/app/lib/hooks/use-event-realtime";
import type { Ticket, TicketTierLevel } from "@dvnt/app/lib/stores/ticket-store";
import {
  useTicketRoute,
  useTicketViewerId,
  useTicketViewerAuthId,
  useTicketTypes,
} from "@dvnt/app/lib/hooks/use-tickets";
import { qk } from "@dvnt/app/lib/query/keys";
import { ticketPath } from "@dvnt/app/lib/tickets/ticket-identity";
import { ticketsApi, type TicketRecord } from "@dvnt/app/lib/api/tickets";
import { getTicketSelfServiceAction, ticketSelfServiceCopy } from "@dvnt/app/lib/tickets/self-service-action";
import {
  TicketHeroCard,
  TicketQRCode,
  TicketAccessDetails,
  TicketActionsBar,
} from "@dvnt/app/features/ticket/ui";
import { ScreenSkeleton } from "@dvnt/app/components/ui/screen-skeleton";
import { addToWallet } from "@dvnt/app/features/ticket/helpers";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { resolveTicketDetailPurchases, ticketServicePurchaseHref } from "@dvnt/app/lib/tickets/ticket-detail-purchases";
import { addonsApi, type OrderAddonRecord } from "@dvnt/app/lib/api/addons";
import QRCodeSvg from "react-native-qrcode-svg";
import { WeatherStrip } from "@dvnt/app/features/events";
import { useEventsLocationStore } from "@dvnt/app/lib/stores/events-location-store";
import { CONTENT_MAX_WIDTH } from "@dvnt/app/components/layout/screen-shell";
import { DetailBackButton } from "@dvnt/app/components/layout/detail-header";
import { ticketDetailStore } from "../../../stores/ticket-detail-store";
import { color, semantic } from "@dvnt/app/lib/theme";

// Tron's native Spinner pins itself to the start of its parent; these are the
// layout defaults of the ActivityIndicator it replaces.
const SPINNER_AS_INDICATOR = {
  alignSelf: "auto",
  alignItems: "center",
  justifyContent: "center",
} as const;

const TIER_ACCENT: Record<TicketTierLevel, string> = {
  free: "#3FDCFF",
  ga: "#34A2DF",
  vip: "#8A40CF",
  table: "#FF5BFC",
};

/** Map a DB TicketRecord → the Ticket shape used by UI components */
function dbToTicket(rec: TicketRecord): Ticket {
  const normalizedTierName = (rec.ticket_type_name || "").toLowerCase();

  return {
    id: rec.id,
    eventId: String(rec.event_id),
    userId: rec.user_id,
    paid: (rec.purchase_amount_cents ?? 0) > 0,
    status:
      rec.status === "active"
        ? "valid"
        : rec.status === "scanned"
          ? "checked_in"
          : rec.status === "refunded" || rec.status === "void"
            ? "revoked"
            : rec.status === "transfer_pending"
              ? "transfer_pending"
              : "expired",
    checkedInAt: rec.checked_in_at ?? undefined,
    qrToken: rec.qr_token,
    tier: (normalizedTierName.includes("vip")
      ? "vip"
      : normalizedTierName.includes("table")
        ? "table"
        : (rec.purchase_amount_cents ?? 0) === 0
          ? "free"
          : "ga") as TicketTierLevel,
    tierName: rec.ticket_type_name || defaultTicketTypeName(rec.category),
    eventTitle: rec.event_title || "",
    eventDate: rec.event_date || "",
    eventTz: rec.event_tz ?? null,
    eventIsOnline: rec.event_is_online ?? false,
    eventLocation: rec.event_location || "",
    eventImage: rec.event_image || "",
    /**
     * Mirrors the server's actual rule rather than asserting a default. The
     * `transfer-ticket` function rejects anything that is not `active`
     * (`supabase/functions/transfer-ticket/index.ts:166`), so hardcoding
     * `true` offered a Transfer button the server was always going to refuse.
     * The server stays the authority; this only stops the UI from promising
     * something on its behalf.
     */
    transferable: rec.status === "active",
  };
}

function ViewTicketScreenContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const viewerId = useTicketViewerId();
  const viewerAuthId = useTicketViewerAuthId();

  /**
   * `:id` is a ticket uuid, or an event integer for the links already in the
   * wild (watch actions, calendar entries, older pushes). An event id resolves
   * to that event's GROUP and only opens a pass when the group holds exactly
   * one — it never picks one for the member. See `lib/tickets/ticket-identity`.
   */
  const route = useTicketRoute(id);
  const { resolution, isLoading, isError } = route;
  const eventId = route.eventId ?? "";
  const dbTicket =
    resolution.kind === "ticket" ? resolution.ticket : undefined;
  const passGroup = resolution.kind === "ticket" ? resolution.group : [];
  const passIndex = resolution.kind === "ticket" ? resolution.index : 0;

  // Live updates: if the host edits the event (date, location, image)
  // while a ticket holder is staring at this screen, refetch the event
  // detail cache the ticket uses. The shared `useEventRealtime` hook
  // already debounces and invalidates the relevant keys.
  useEventRealtime(eventId);

  // Location for weather strip
  const activeCity = useEventsLocationStore((s) => s.activeCity);
  const deviceLat = useEventsLocationStore((s) => s.deviceLat);
  const deviceLng = useEventsLocationStore((s) => s.deviceLng);
  const weatherLat = activeCity?.lat ?? deviceLat ?? undefined;
  const weatherLng = activeCity?.lng ?? deviceLng ?? undefined;

  /**
   * Only a server-issued row becomes a pass.
   *
   * This used to fall back to a Zustand record written by the RSVP handler,
   * whose `qrToken` was `btoa(JSON.stringify({eid, uid}))` when issuance
   * returned nothing — a locally manufactured credential rendered as a valid
   * QR. A pass the server has not issued is not a pass.
   */
  const ticket: Ticket | undefined = dbTicket ? dbToTicket(dbTicket) : undefined;
  const showToast = useUIStore((s) => s.showToast);
  const ui = ticketDetailStore.useCreate();
  const walletState = useStore(ui, (s) => s.walletState);
  const { setWalletState, setCancelingTransfer, setRefundStep } = ui.getState();

  // Services are separate purchases, never price-based admission upgrades.
  const { data: purchaseTiers = [] } = useTicketTypes(eventId);
  const { upgrades: upgradeTiers, services: serviceTiers, canBuyMore } = resolveTicketDetailPurchases({
    ticket: dbTicket, tiers: purchaseTiers, tickets: passGroup, viewerId, viewerAuthId,
  });

  // ── Owned add-ons (WS-3) — order_addons via RLS owner read. Holder-side
  //    display: fulfillment/redeemed state + door QR for redeemables.
  const { data: myAddons = [] } = useQuery<OrderAddonRecord[]>({
    queryKey: ["my-order-addons", eventId],
    enabled: !!eventId,
    staleTime: 30 * 1000,
    queryFn: () => addonsApi.getMyAddonsForEvent(eventId),
  });

  // ── Pending-outgoing-transfer lookup for Cancel CTA ──
  const queryClient = useQueryClient();
  const { data: pendingTransfers, isError: transferStatusError, refetch: retryTransferStatus } = useQuery({
    queryKey: ["ticket-transfers", "outgoing", dbTicket?.id ?? ""],
    queryFn: () => ticketsApi.getPendingTransfers(),
    enabled: !!dbTicket?.id && dbTicket?.status === "transfer_pending",
    staleTime: 10 * 1000,
  });
  const outgoingTransfer = React.useMemo(() => {
    if (!pendingTransfers?.outgoing || !dbTicket?.id) return null;
    return (
      pendingTransfers.outgoing.find(
        (t: any) => String(t.ticket_id) === String(dbTicket.id),
      ) ?? null
    );
  }, [pendingTransfers, dbTicket?.id]);
  const cancelingTransfer = useStore(ui, (s) => s.cancelingTransfer);
  const refundStep = useStore(ui, (s) => s.refundStep);
  const handleCancelTransfer = React.useCallback(async () => {
    if (!outgoingTransfer?.id || cancelingTransfer) return;
    setCancelingTransfer(true);
    try {
      const res = await ticketsApi.cancelTransfer(String(outgoingTransfer.id));
      if (res.error) {
        showToast("error", "Couldn't cancel", res.error);
        return;
      }
      showToast("success", "Transfer canceled", "Your ticket is back to you.");
      await queryClient.invalidateQueries({
        queryKey: qk.tickets.mine(viewerId),
      });
      await queryClient.invalidateQueries({
        queryKey: ["ticket-transfers", "outgoing"],
      });
    } catch (err: any) {
      showToast(
        "error",
        "Couldn't cancel",
        err?.message || "Try again in a moment.",
      );
    } finally {
      setCancelingTransfer(false);
    }
  }, [
    outgoingTransfer?.id,
    cancelingTransfer,
    showToast,
    queryClient,
    eventId,
  ]);

  // Server eligibility includes original buyer, actual paid amount and policy.
  const selfServiceAction = getTicketSelfServiceAction(dbTicket);
  const actionCopy = ticketSelfServiceCopy(selfServiceAction, dbTicket?.category);
  const actionIdentity = `${viewerId}:${dbTicket?.id ?? ""}`;
  const currentActionIdentity = React.useRef(actionIdentity);
  currentActionIdentity.current = actionIdentity;
  const actionInFlight = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    currentActionIdentity.current = actionIdentity;
    setRefundStep("idle");
    return () => { currentActionIdentity.current = ""; };
  }, [actionIdentity, setRefundStep]);

  const handleRefund = React.useCallback(async () => {
    const action = getTicketSelfServiceAction(dbTicket);
    if (!dbTicket?.id || !action || actionInFlight.current.has(actionIdentity)) return;
    actionInFlight.current.add(actionIdentity);
    setRefundStep("loading");
    const copy = ticketSelfServiceCopy(action, dbTicket.category);
    try {
      const res = action === "cancel_free"
        ? await ticketsApi.cancelFreeTicket(dbTicket.id)
        : action === "refund_line"
          ? await ticketsApi.requestLineRefund({
              cartId: dbTicket.cart_id!,
              lineItemId: dbTicket.cart_line_item_id!,
            })
          : await ticketsApi.requestRefund(dbTicket.id);
      if (!res || typeof res !== "object" || !("ok" in res) || res.ok !== true || ("error" in res && res.error)) {
        throw new Error(res && typeof res === "object" && "error" in res && res.error ? res.error : "The action could not be confirmed. Please try again.");
      }
      // A completed request must not dismiss or toast over another ticket/account.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.tickets.forEvent(viewerId, eventId) }),
        queryClient.invalidateQueries({ queryKey: qk.tickets.mine(viewerId) }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
      if (currentActionIdentity.current !== actionIdentity) return;
      showToast("success", copy.successTitle, ("message" in res && res.message) || copy.successMessage);
      setRefundStep("idle");
      router.back();
    } catch (err: any) {
      if (currentActionIdentity.current !== actionIdentity) return;
      setRefundStep("confirm");
      showToast("error", copy.errorTitle, err?.message || "Try again in a moment.");
    } finally {
      actionInFlight.current.delete(actionIdentity);
    }
  }, [dbTicket, actionIdentity, viewerId, setRefundStep, showToast, queryClient, eventId, router]);


  // ── Wallet pass refresh detection ──
  // Detect if ticket was upgraded after wallet pass was created
  const needsWalletRefresh = React.useMemo(() => {
    if (!dbTicket?.updated_at || !dbTicket?.wallet_pass_updated_at)
      return false;
    // If ticket was updated after wallet pass was created, suggest refresh
    const ticketUpdated = new Date(dbTicket.updated_at).getTime();
    const walletCreated = new Date(dbTicket.wallet_pass_updated_at).getTime();
    return ticketUpdated > walletCreated;
  }, [dbTicket?.updated_at, dbTicket?.wallet_pass_updated_at]);

  // ── Wallet handler (MUST be before early returns — Rules of Hooks) ──
  const canAddToWallet =
    ticket?.status === "valid" &&
    (Platform.OS === "ios" || Platform.OS === "android");

  const handleAddToWallet = React.useCallback(async () => {
    if (!canAddToWallet || walletState === "loading" || !ticket) return;

    setWalletState("loading");
    const result = await addToWallet(ticket);

    if (result.success) {
      setWalletState("success");
      showToast(
        "success",
        "Wallet",
        Platform.OS === "ios" ? "Apple Wallet opened" : "Google Wallet opened",
      );
      setTimeout(() => setWalletState("idle"), 2500);
      return;
    }

    setWalletState("idle");

    const errorMessage =
      result.error === "not_authenticated"
        ? "Please sign in again"
        : result.error === "not_configured" ||
            result.error === "not_implemented"
          ? "Wallet is not configured yet"
          : result.error === "apple_wallet_ios_only" ||
              result.error === "google_wallet_android_only" ||
              result.error === "unsupported_platform"
            ? "Wallet is not available on this device"
            : "Could not open wallet pass";

    showToast("error", "Wallet", errorMessage);
  }, [canAddToWallet, showToast, ticket, walletState]);

  const walletTitle =
    walletState === "loading"
      ? "Opening Wallet"
      : walletState === "success"
        ? "Wallet Ready"
        : "Add to Wallet";
  const bottomActionsPadding = canAddToWallet ? insets.bottom + 176 : 116;

  // ── Loading state ──
  if (isLoading && !ticket) {
    return <ScreenSkeleton variant="detail" rows={6} />;
  }

  /**
   * An event id with several passes. The member chooses; we do not. Returning
   * "the first matching ticket" here is exactly the swap this screen was
   * fixing — a coat-check claim opening where an admission ticket was meant.
   */
  if (resolution.kind === "group") {
    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <View style={[styles.backButton, { top: insets.top + 8 }]}>
          <DetailBackButton />
        </View>
        <View style={{ paddingTop: 72, paddingHorizontal: 20 }}>
          <Text accessibilityRole="header" style={styles.groupTitle}>
            {resolution.group[0].event_title || "Your passes"}
          </Text>
          <Text style={styles.groupSubtitle}>
            You have {resolution.group.length} passes for this event. Choose the
            one to show at the door.
          </Text>
          <View style={{ marginTop: 20, gap: 10 }}>
            {resolution.group.map((pass) => (
              <Pressable
                key={pass.id}
                onPress={() => router.replace(ticketPath(pass.id) as never)}
                accessibilityRole="button"
                accessibilityLabel={`${
                  pass.category === "coat_check"
                    ? "Coat check"
                    : pass.ticket_type_name || ticketCategoryLabel(pass.category)
                } pass`}
                style={styles.groupRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.groupRowTitle}>
                    {pass.category === "coat_check"
                      ? "Coat check"
                      : pass.ticket_type_name || ticketCategoryLabel(pass.category)}
                  </Text>
                  <Text style={styles.groupRowMeta}>
                    {pass.status === "active"
                      ? "Ready to scan"
                      : pass.status === "scanned"
                        ? "Already used"
                        : pass.status === "transfer_pending"
                          ? "Transfer pending"
                          : pass.status}
                  </Text>
                </View>
                <ChevronRight size={18} color="rgba(255,255,255,0.5)" />
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    );
  }

  // ── Not found / error state ──
  if (!ticket) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        {/* Absolute, clear of the status bar — the shared button has no
            position of its own, and in normal flow it landed on the clock. */}
        <View style={[styles.backButton, { top: insets.top + 8 }]}>
          <DetailBackButton />
        </View>

        <View style={styles.emptyContainer}>
          <TicketX size={56} color="rgba(255,255,255,0.2)" />
          {/* A read that failed is not a ticket that does not exist. Telling a
              member their pass is gone when the network dropped is the worse
              of the two lies. */}
          <Text accessibilityRole="header" style={styles.emptyTitle}>
            {isError ? "We could not load this pass" : "Ticket not found"}
          </Text>
          <Text style={styles.emptySubtitle}>
            {isError
              ? "Your pass is safe. This is a connection problem."
              : "This ticket may have been transferred, refunded, or removed."}
          </Text>
          <Pressable
            onPress={() => (isError ? route.refetch() : router.back())}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={isError ? "Try again" : "Go back"}
            style={styles.retryButton}
          >
            <RefreshCw size={16} color={color.text} />
            <Text style={styles.retryText}>
              {isError ? "Try again" : "Go back"}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const tier = ticket.tier || "ga";
  const accent = TIER_ACCENT[tier];
  const isExpired = ticket.status === "expired";
  const isRevoked = ticket.status === "revoked";
  const isTransferPending = ticket.status === "transfer_pending";

  return (
    <View style={styles.screen}>
      {/* Back button overlay — absolute, clear of the status bar. The shared
          button carries no position of its own, so in normal flow it landed on
          top of the clock. */}
      <View style={[styles.backButton, { top: insets.top + 8 }]}>
        <DetailBackButton />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: bottomActionsPadding },
        ]}
      >
        {/* Which of this event's passes is on screen. Without it, a member
            holding two passes cannot tell them apart or reach the other one. */}
        {passGroup.length > 1 ? (
          <View style={styles.passSwitcher}>
            <Text style={styles.passSwitcherLabel}>
              Ticket {passIndex + 1} of {passGroup.length}
            </Text>
            <View style={styles.passSwitcherRow}>
              {passGroup.map((pass, i) => {
                const selected = pass.id === ticket.id;
                return (
                  <Pressable
                    key={pass.id}
                    onPress={() =>
                      selected
                        ? undefined
                        : router.replace(ticketPath(pass.id) as never)
                    }
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Ticket ${i + 1} of ${passGroup.length}, ${
                      pass.category === "coat_check"
                        ? "coat check"
                        : pass.ticket_type_name || ticketCategoryLabel(pass.category)
                    }`}
                    style={[
                      styles.passChip,
                      selected && { backgroundColor: `${accent}33`, borderColor: accent },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.passChipText, selected && { color: color.text }]}
                    >
                      {pass.category === "coat_check"
                        ? "Coat check"
                        : pass.ticket_type_name || ticketCategoryLabel(pass.category)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* ── 1. TICKET HERO ── */}
        <View style={styles.heroWrap}>
          <TicketHeroCard ticket={ticket} />
        </View>

        {/* The way back to the event. The only link here used to be the pink
            add-ons card, which is an upsell wearing the event's clothes: a
            holder looking for the time, the address or the host had nothing to
            tap. Plain label, plain destination. */}
        {eventId ? (
          <Pressable
            onPress={() => router.push(`/(protected)/events/${eventId}` as any)}
            accessibilityRole="button"
            accessibilityLabel="View event"
            style={({ pressed }) => [
              styles.viewEventRow,
              pressed && { opacity: 0.85 },
            ]}
          >
            <CalendarDays size={18} color="rgba(255,255,255,0.7)" />
            <Text style={styles.viewEventText}>View event</Text>
            <ChevronRight size={18} color={color.textFaint} />
          </Pressable>
        ) : null}

        {/* ── Weather strip — event day forecast ── */}
        <WeatherStrip lat={weatherLat} lng={weatherLng} />
        <View>
          {/* ── Transfer Pending banner ── */}
          {isTransferPending && (
            <Motion.View
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: "spring", damping: 20, stiffness: 300 }}
              style={[
                styles.statusBanner,
                {
                  backgroundColor: "rgba(138,64,207,0.12)",
                  borderColor: "rgba(138,64,207,0.2)",
                },
              ]}
            >
              <Shield size={16} color="#8A40CF" />
              <Text
                style={[styles.statusBannerText, { color: "#8A40CF", flex: 1 }]}
              >
                {transferStatusError ? "Could not refresh transfer status" : "Transfer pending — waiting for recipient to accept"}
              </Text>
              {transferStatusError ? (
                <Pressable onPress={() => retryTransferStatus()} accessibilityRole="button" hitSlop={10}>
                  <Text style={{ color: semantic.accent, fontSize: 12, fontWeight: "700" }}>Retry transfer status</Text>
                </Pressable>
              ) : outgoingTransfer ? (
                <Pressable
                  onPress={handleCancelTransfer}
                  disabled={cancelingTransfer}
                  hitSlop={10}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor: "rgba(138,64,207,0.25)",
                    opacity: cancelingTransfer ? 0.5 : 1,
                  }}
                >
                  {cancelingTransfer ? (
                    <ActivityIndicator size="small" color="#8A40CF" />
                  ) : (
                    <Text
                      style={{
                        color: semantic.accent,
                        fontSize: 12,
                        fontWeight: "700",
                      }}
                    >
                      Cancel
                    </Text>
                  )}
                </Pressable>
              ) : null}
            </Motion.View>
          )}

          {/* ── Expired / Revoked banner ── */}
          {(isExpired || isRevoked) && (
            <Motion.View
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: "spring", damping: 20, stiffness: 300 }}
              style={[
                styles.statusBanner,
                {
                  backgroundColor: isRevoked
                    ? "rgba(239,68,68,0.12)"
                    : "rgba(163,163,163,0.1)",
                  borderColor: isRevoked
                    ? "rgba(239,68,68,0.2)"
                    : "rgba(163,163,163,0.15)",
                },
              ]}
            >
              <Shield size={16} color={isRevoked ? semantic.danger : "#a3a3a3"} />
              <Text
                style={[
                  styles.statusBannerText,
                  { color: isRevoked ? semantic.danger : "#a3a3a3" },
                ]}
              >
                {isRevoked
                  ? "This ticket has been revoked"
                  : "This event has ended"}
              </Text>
            </Motion.View>
          )}

          {/* ── Tear line separator ── */}
          <View style={styles.tearLine}>
            <View style={styles.tearCircleLeft} />
            {Array.from({ length: 24 }).map((_, i) => (
              <View
                key={i}
                style={[styles.tearDash, { backgroundColor: `${accent}30` }]}
              />
            ))}
            <View style={styles.tearCircleRight} />
          </View>

          {/* ── 2. QR CODE ZONE ── */}
          <TicketQRCode ticket={ticket} />

          {/* ── Transferable / Non-transferable label ── */}
          <View style={styles.transferRow}>
            <View
              style={[
                styles.transferBadge,
                {
                  borderColor:
                    (ticket.transferable ?? true)
                      ? "rgba(63,220,255,0.2)"
                      : "rgba(255,255,255,0.08)",
                },
              ]}
            >
              <Text
                style={[
                  styles.transferText,
                  {
                    color:
                      (ticket.transferable ?? true)
                        ? semantic.info
                        : "rgba(255,255,255,0.25)",
                  },
                ]}
              >
                {(ticket.transferable ?? true)
                  ? "Transferable"
                  : "Non-transferable"}
              </Text>
            </View>
          </View>

          {/* ── 2.5 UPGRADE TIER — card with prominent price + CTA ── */}
          {ticket.status === "valid" && upgradeTiers.length > 0 && (() => {
            // upgradeTiers is sorted cheapest-first by the loader
            const cheapest = upgradeTiers[0];
            const diffDollars = Math.max(
              0,
              ((cheapest.price_cents ?? 0) -
                (dbTicket?.purchase_amount_cents ?? 0)) /
                100,
            );
            const extraCount = upgradeTiers.length - 1;
            return (
              <View style={styles.upgradeCard}>
                <View style={styles.upgradeCardHeader}>
                  <View style={styles.upgradeCardEyebrowWrap}>
                    <Sparkles size={12} color={semantic.accent} />
                    <Text style={styles.upgradeCardEyebrow}>
                      UPGRADE AVAILABLE
                    </Text>
                  </View>
                  <Text style={styles.upgradeCardPrice}>
                    +${diffDollars.toFixed(diffDollars % 1 === 0 ? 0 : 2)}
                  </Text>
                </View>
                <Text style={styles.upgradeCardTier}>{cheapest.name}</Text>
                <Text style={styles.upgradeCardSub}>
                  Pay only the difference · Wallet updates automatically
                </Text>
                <Pressable
                  onPress={() =>
                    router.push(`/ticket/upgrade/${eventId}` as any)
                  }
                  style={({ pressed }) => [
                    styles.upgradeCardCta,
                    pressed && { opacity: 0.85 },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Upgrade to ${cheapest.name}`}
                >
                  <Text style={styles.upgradeCardCtaText}>
                    Upgrade to {cheapest.name}
                  </Text>
                  <ChevronRight size={18} color="#000" strokeWidth={2.5} />
                </Pressable>
                {extraCount > 0 ? (
                  <Pressable
                    onPress={() =>
                      router.push(`/ticket/upgrade/${eventId}` as any)
                    }
                    style={({ pressed }) => [
                      styles.upgradeCardMore,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <Text style={styles.upgradeCardMoreText}>
                      +{extraCount} more {extraCount === 1 ? "tier" : "tiers"}{" "}
                      available
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })()}

          {/* A service keeps the existing admission and uses the normal checkout. */}
          {serviceTiers.map((tier) => (
            <Pressable
              key={tier.id}
              testID={`ticket-service-${tier.id}`}
              accessibilityRole="button"
              accessibilityLabel={`Buy ${tier.name}`}
              onPress={() => router.push(ticketServicePurchaseHref(eventId, tier.id, "native") as any)}
              style={styles.addonsCard}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.addonsTitle}>Buy {tier.name}</Text>
                <Text style={styles.addonsSub}>Separate service · Your admission stays unchanged</Text>
              </View>
              <ChevronRight size={18} color="rgb(255, 109, 193)" />
            </Pressable>
          ))}

          {/* ── 2.7 ADD-ONS — link to event detail for buying more ── */}
          {canBuyMore && eventId && (
            <Pressable
              onPress={() =>
                router.push(`/(protected)/events/${eventId}` as any)
              }
              style={({ pressed }) => [
                styles.addonsCard,
                pressed && { opacity: 0.85 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Add coat check, drinks, and more for this event"
            >
              <View style={styles.addonsIconWrap}>
                <Sparkles size={18} color="rgb(255, 109, 193)" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.addonsTitle}>Add more for this event</Text>
                <Text style={styles.addonsSub}>
                  Coat check, drinks, extra tickets — pay in one go
                </Text>
              </View>
              <ChevronRight size={18} color="rgb(255, 109, 193)" />
            </Pressable>
          )}

          {/* ── 2.8 YOUR ADD-ONS (WS-3, holder-side) ── */}
          {myAddons.length > 0 && (
            <View style={ownedAddonStyles.section}>
              <Text style={ownedAddonStyles.eyebrow}>YOUR ADD-ONS</Text>
              {myAddons.map((addon) => {
                const chip =
                  OWNED_ADDON_CHIP[addon.status] ?? OWNED_ADDON_CHIP.unfulfilled;
                const name = addon.ticket_addons?.name || "Add-on";
                const variantName = addon.ticket_addon_variants?.name || null;
                const showQr =
                  !!addon.qr_token &&
                  !!addon.ticket_addons?.is_redeemable &&
                  addon.status === "unfulfilled";
                return (
                  <View key={addon.id} style={ownedAddonStyles.card}>
                    <View style={ownedAddonStyles.cardRow}>
                      <View style={ownedAddonStyles.iconWrap}>
                        <Sparkles size={15} color="rgb(255, 109, 193)" />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={ownedAddonStyles.name} numberOfLines={1}>
                          {name}
                          {variantName ? (
                            <Text style={ownedAddonStyles.variant}>
                              {" "}
                              · {variantName}
                            </Text>
                          ) : null}
                        </Text>
                        <Text style={ownedAddonStyles.sub} numberOfLines={1}>
                          {addon.status === "redeemed"
                            ? "Redeemed"
                            : addon.ticket_addons?.is_redeemable
                              ? "Show its code at the door"
                              : "Pick up / fulfillment at the event"}
                        </Text>
                      </View>
                      {addon.quantity > 1 ? (
                        <Text style={ownedAddonStyles.qty}>
                          ×{addon.quantity}
                        </Text>
                      ) : null}
                      <View
                        style={[
                          ownedAddonStyles.chip,
                          { backgroundColor: chip.bg },
                        ]}
                      >
                        <Text
                          style={[
                            ownedAddonStyles.chipText,
                            { color: chip.text },
                          ]}
                        >
                          {chip.label}
                        </Text>
                      </View>
                    </View>
                    {showQr ? (
                      <View style={ownedAddonStyles.qrRow}>
                        <View style={ownedAddonStyles.qrBox}>
                          <QRCodeSvg
                            value={addon.qr_token as string}
                            size={84}
                            color={color.text}
                            backgroundColor="transparent"
                          />
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                          <Text style={ownedAddonStyles.qrEyebrow}>
                            SCAN AT DOOR
                          </Text>
                          <Text
                            style={ownedAddonStyles.qrToken}
                            numberOfLines={1}
                            selectable
                          >
                            {(addon.qr_token ?? "")
                              .slice(0, 16)
                              .toUpperCase()}
                          </Text>
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}

          {/* ── 3. ACCESS DETAILS ── */}
          <TicketAccessDetails ticket={ticket} />

          {/* ── Danger Zone: server-authorized cancellation or refund ── */}
          {ticket.status === "valid" && dbTicket && selfServiceAction && (
            <View style={styles.dangerZone}>
              {refundStep === "idle" && (
                <Pressable
                  onPress={() => setRefundStep("confirm")}
                  style={({ pressed }) => [
                    styles.refundButton,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <TicketX size={15} color={semantic.danger} />
                  <Text style={styles.refundButtonText}>{actionCopy.label}</Text>
                </Pressable>
              )}
              {refundStep === "confirm" && (
                <Motion.View
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ type: "spring", damping: 22, stiffness: 320 }}
                  style={styles.refundConfirmCard}
                >
                  <Text style={styles.refundConfirmTitle}>
                    {actionCopy.title}
                  </Text>
                  <Text style={styles.refundConfirmSub}>
                    {actionCopy.body}
                  </Text>
                  <View style={styles.refundConfirmActions}>
                    <Pressable
                      onPress={() => setRefundStep("idle")}
                      style={styles.refundKeepBtn}
                    >
                      <Text style={styles.refundKeepText}>Keep Ticket</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleRefund}
                      style={styles.refundConfirmBtn}
                    >
                      <Text style={styles.refundConfirmText}>Yes, Cancel</Text>
                    </Pressable>
                  </View>
                </Motion.View>
              )}
              {refundStep === "loading" && (
                <View style={styles.refundLoadingRow}>
                  <Spinner size={smallSpinnerSize(Platform.OS)} color={semantic.danger} label={actionCopy.loading} style={SPINNER_AS_INDICATOR} />
                  <Text style={styles.refundLoadingText}>
                    {actionCopy.loading}
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>
      </ScrollView>

      <View
        style={[
          styles.bottomActionsWrap,
          { paddingBottom: insets.bottom + 12 },
        ]}
      >
        {/*
          ── JSX ORDER NOTE ──
          The parent uses flexDirection: "column-reverse" so the LAST
          sibling in JSX renders at the TOP visually AND wins iOS
          hit-tests (last sibling = on top in the native view hierarchy).
          That's why Wallet (which should sit at the bottom) is declared
          FIRST and TicketActionsBar (which should sit at the top AND own
          its hit zone) is declared LAST.

          Without this, the Wallet Pressable was capturing taps in the
          Calendar / Share / Transfer row above it because it was the
          last sibling.
        */}

        {canAddToWallet && (
          <Pressable
            onPress={handleAddToWallet}
            disabled={walletState === "loading"}
            style={({ pressed }) => [
              styles.walletCta,
              pressed && walletState !== "loading" && { opacity: 0.88 },
              walletState === "success" && styles.walletCtaSuccess,
            ]}
          >
            <View
              style={[
                styles.walletCtaInner,
                walletState === "success" && {
                  backgroundColor: "rgba(63,220,255,0.14)",
                },
              ]}
            >
              {walletState === "loading" ? (
                <ActivityIndicator size="small" color={accent} />
              ) : walletState === "success" ? (
                <CheckCircle2 size={20} color={semantic.info} />
              ) : (
                <WalletCards size={20} color={accent} />
              )}
              <Text
                style={[
                  styles.walletCtaTitle,
                  walletState === "success" && { color: semantic.info },
                ]}
              >
                {walletTitle}
              </Text>
            </View>
          </Pressable>
        )}

        {/* Wallet refresh prompt after upgrade — renders between Wallet
            CTA (above visually) and TicketActionsBar (above visually too).
            With column-reverse, this middle JSX position translates to
            the middle visual slot. */}
        {needsWalletRefresh && (
          <Pressable
            onPress={handleAddToWallet}
            style={({ pressed }) => [
              styles.walletRefreshBanner,
              pressed && { opacity: 0.88 },
            ]}
          >
            <View style={styles.walletRefreshInner}>
              <Sparkles size={16} color={semantic.accent} />
              <View style={{ flex: 1 }}>
                <Text style={styles.walletRefreshTitle}>
                  Ticket upgraded — refresh wallet pass
                </Text>
                <Text style={styles.walletRefreshSubtitle}>
                  Tap to update your wallet with the new tier
                </Text>
              </View>
              <ChevronRight size={16} color={semantic.accent} />
            </View>
          </Pressable>
        )}

        <TicketActionsBar
          ticket={ticket}
          bottomInset={0}
          style={styles.ticketActionsBar}
        />
      </View>
    </View>
  );
}

// ── Owned add-on display (WS-3) ──
const OWNED_ADDON_CHIP: Record<
  OrderAddonRecord["status"],
  { bg: string; text: string; label: string }
> = {
  unfulfilled: { bg: "rgba(63,220,255,0.14)", text: "#3FDCFF", label: "Ready" },
  fulfilled: { bg: "rgba(34,197,94,0.14)", text: semantic.success, label: "Fulfilled" },
  redeemed: { bg: "rgba(138,64,207,0.16)", text: semantic.accent, label: "Redeemed" },
  refunded: { bg: "rgba(239,68,68,0.14)", text: semantic.danger, label: "Refunded" },
};

const ownedAddonStyles = StyleSheet.create({
  section: {
    marginBottom: 16,
    gap: 10,
  },
  eyebrow: {
    marginLeft: 4,
    color: "rgba(255,255,255,0.35)",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 2,
  },
  card: {
    borderRadius: 20,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    backgroundColor: color.surface,
    padding: 14,
    gap: 12,
  },
  cardRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 12,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  name: {
    color: color.text,
    fontSize: 14,
    fontWeight: "800",
  },
  variant: {
    color: "rgba(255,255,255,0.55)",
    fontWeight: "600",
  },
  sub: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 12,
    marginTop: 2,
  },
  qty: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  chip: {
    borderRadius: 8,
    borderCurve: "continuous",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  chipText: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  qrRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 12,
    borderCurve: "continuous",
    backgroundColor: "#0a0a0a",
    padding: 12,
  },
  qrBox: {
    padding: 4,
  },
  qrEyebrow: {
    color: "rgba(255,255,255,0.35)",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.5,
  },
  qrToken: {
    color: color.textFaint,
    fontSize: 10,
    letterSpacing: 0.5,
    fontVariant: ["tabular-nums"],
  },
});

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#0a0a0a",
    // Full-bleed. Capping the SCREEN also capped the floating back button and
    // drew the surface's edge inboard — the border you could see down each
    // side. The ticket body caps itself instead (`scrollContent`).
    width: "100%",
  },
  // The ticket is a document: centre it, but only it.
  scrollContent: {
    paddingTop: 0,
    width: "100%",
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: "center",
  },
  backButton: {
    position: "absolute",
    // `top` is set inline from the safe-area inset; 56 was a hardcoded guess
    // that only matched one device.
    left: 16,
    zIndex: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
  },

  bottomActionsWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(10,10,10,0.96)",
    paddingHorizontal: 16,
    paddingTop: 10,
    // Render bottom-up so the TicketActionsBar (rendered LAST in JSX)
    // wins the iOS hit-test against Add to Wallet (rendered FIRST). The
    // visual ordering is preserved by column-reverse since iOS hit-tests
    // the last sibling first.
    flexDirection: "column-reverse",
  },
  ticketActionsBar: {
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.06)",
    marginHorizontal: -16,
    // Ensure the Calendar / Share / Transfer Pressables always win the
    // hit-test against the Add to Wallet Pressable rendered below. iOS
    // Pressable hit-test on stacked sibling Views can leak downward
    // because the Wallet button's larger bounds + rounded border get
    // priority; explicit zIndex + elevation pins this row on top.
    zIndex: 2,
    elevation: 2,
  },
  heroWrap: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  viewEventRow: {
    marginHorizontal: 16,
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: color.hairline,
    backgroundColor: color.surface,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  viewEventText: {
    flex: 1,
    color: color.text,
    fontSize: 14,
    fontWeight: "700",
  },
  statusBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 20,
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  statusBannerText: {
    fontSize: 13,
    fontWeight: "600",
  },
  tearLine: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 20,
    marginVertical: 8,
    position: "relative",
  },
  tearCircleLeft: {
    position: "absolute",
    left: -28,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#0a0a0a",
  },
  tearCircleRight: {
    position: "absolute",
    right: -28,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#0a0a0a",
  },
  tearDash: {
    flex: 1,
    height: 2,
    borderRadius: 1,
    marginHorizontal: 2,
  },
  transferRow: {
    alignItems: "center",
    marginBottom: 20,
  },
  transferBadge: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  transferText: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  // Empty / error states
  emptyContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 40,
    gap: 12,
  },
  groupTitle: {
    color: "#F8FAFC",
    fontSize: 24,
    fontWeight: "800",
  },
  groupSubtitle: {
    color: "rgba(255,255,255,0.62)",
    fontSize: 14,
    marginTop: 8,
    lineHeight: 20,
  },
  groupRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: color.hairline,
    backgroundColor: color.surface,
  },
  groupRowTitle: {
    color: "#F8FAFC",
    fontSize: 15,
    fontWeight: "700",
  },
  groupRowMeta: {
    color: "rgba(255,255,255,0.62)",
    fontSize: 12,
    marginTop: 2,
  },
  passSwitcher: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 8,
  },
  passSwitcherLabel: {
    color: "rgba(255,255,255,0.62)",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  passSwitcherRow: {
    flexDirection: "row",
    gap: 8,
    flexWrap: "wrap",
  },
  passChip: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: color.surface,
  },
  passChipText: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 13,
    fontWeight: "700",
  },
  emptyTitle: {
    color: color.text,
    fontSize: 20,
    fontWeight: "700",
    marginTop: 8,
  },
  emptySubtitle: {
    color: color.textFaint,
    fontSize: 14,
    fontWeight: "500",
    textAlign: "center",
    lineHeight: 20,
  },
  retryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: color.surface2,
  },
  retryText: {
    color: color.text,
    fontSize: 14,
    fontWeight: "600",
  },
  walletCta: {
    marginTop: 6,
    borderRadius: 18,
    backgroundColor: "rgba(14,18,24,0.98)",
    borderWidth: 1,
    borderColor: "rgba(63,220,255,0.18)",
    overflow: "hidden",
    // Sits below the TicketActionsBar in z-order so the 3-button row
    // wins hit-tests in the overlap region.
    zIndex: 1,
    elevation: 1,
  },
  walletCtaSuccess: {
    backgroundColor: "rgba(10,28,34,0.98)",
    borderColor: "rgba(63,220,255,0.32)",
  },
  walletCtaInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 16,
    borderRadius: 18,
  },
  walletCtaTitle: {
    color: color.text,
    fontSize: 16,
    fontWeight: "700",
  },
  // Upgrade banner — links to dedicated upgrade screen
  // New upgrade card — prominent CTA, replaces the old upgradeBanner
  upgradeCard: {
    marginHorizontal: 20,
    marginBottom: 20,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    borderRadius: 20,
    backgroundColor: "rgba(138,64,207,0.12)",
    borderWidth: 1,
    borderColor: "rgba(192,132,252,0.30)",
    gap: 8,
  },
  upgradeCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  upgradeCardEyebrowWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(192,132,252,0.18)",
  },
  upgradeCardEyebrow: {
    color: semantic.accent,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.2,
  },
  upgradeCardPrice: {
    color: semantic.accent,
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: -0.5,
    fontVariant: ["tabular-nums"],
  },
  upgradeCardTier: {
    color: color.text,
    fontSize: 18,
    fontWeight: "700",
    marginTop: 2,
  },
  upgradeCardSub: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 4,
  },
  upgradeCardCta: {
    marginTop: 4,
    height: 48,
    borderRadius: 14,
    backgroundColor: semantic.accent,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  upgradeCardCtaText: {
    color: "#000",
    fontSize: 15,
    fontWeight: "800",
  },
  upgradeCardMore: {
    alignItems: "center",
    paddingVertical: 8,
  },
  upgradeCardMoreText: {
    color: "rgba(192,132,252,0.85)",
    fontSize: 12,
    fontWeight: "600",
  },
  // Add-ons card — routes to event detail to buy more passes/tokens
  addonsCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginHorizontal: 20,
    marginBottom: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: "rgba(255,109,193,0.10)",
    borderWidth: 1,
    borderColor: "rgba(255,109,193,0.30)",
  },
  addonsIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: "rgba(255,109,193,0.18)",
    alignItems: "center",
    justifyContent: "center",
  },
  addonsTitle: {
    color: color.text,
    fontSize: 14,
    fontWeight: "700",
  },
  addonsSub: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 12,
    marginTop: 2,
  },
  // Danger zone — refund
  dangerZone: {
    marginHorizontal: 20,
    marginTop: 8,
    marginBottom: 4,
    alignItems: "center",
  },
  refundButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.22)",
  },
  refundButtonText: {
    color: semantic.danger,
    fontSize: 13,
    fontWeight: "600",
  },
  refundConfirmCard: {
    width: "100%",
    padding: 16,
    borderRadius: 16,
    backgroundColor: "rgba(239,68,68,0.06)",
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.18)",
    gap: 10,
  },
  refundConfirmTitle: {
    color: color.text,
    fontSize: 15,
    fontWeight: "700",
  },
  refundConfirmSub: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    lineHeight: 18,
  },
  refundConfirmActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  refundKeepBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  refundKeepText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    fontWeight: "600",
  },
  refundConfirmBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: "center",
    backgroundColor: "rgba(239,68,68,0.18)",
  },
  refundConfirmText: {
    color: semantic.danger,
    fontSize: 14,
    fontWeight: "700",
  },
  refundLoadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 12,
  },
  refundLoadingText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
  },
  // Wallet refresh banner (shown after ticket upgrade)
  walletRefreshBanner: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 14,
    backgroundColor: "rgba(192,132,252,0.10)",
    borderWidth: 1,
    borderColor: "rgba(192,132,252,0.25)",
    overflow: "hidden",
  },
  walletRefreshInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  walletRefreshTitle: {
    color: semantic.accent,
    fontSize: 13,
    fontWeight: "600",
  },
  walletRefreshSubtitle: {
    color: "rgba(192,132,252,0.70)",
    fontSize: 11,
    marginTop: 1,
  },
});

// Wrap with ErrorBoundary for crash protection
export default function ViewTicketScreen() {
  const router = useRouter();

  return (
    <ErrorBoundary screenName="ViewTicket" onGoBack={() => router.back()}>
      <ViewTicketScreenContent />
    </ErrorBoundary>
  );
}
