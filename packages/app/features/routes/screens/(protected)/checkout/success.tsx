import { useCallback, useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@dvnt/app/lib/toast";
import {
  CalendarPlus,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  QrCode,
  Shirt,
  Sparkles,
  Ticket,
} from "lucide-react-native";
import { LegendList, type LegendListRenderItemProps } from "@dvnt/app/components/list";
import { AppTrace } from "@dvnt/app/lib/diagnostics/app-trace";
import { cartApi } from "@dvnt/app/lib/api/cart";
import { addCartTicketToCalendar } from "@dvnt/app/lib/calendar/cart-ticket-calendar";
import type {
  CartStatusResponse,
  MixedTicket,
} from "@dvnt/app/lib/contracts/dto";
import { normalizeRouteParams } from "@dvnt/app/lib/navigation/route-params";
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
import { ticketPath } from "@dvnt/app/lib/tickets/ticket-identity";
import { useFirstPostOffer } from "@dvnt/app/lib/hooks/use-first-post-offer";
import { checkoutSuccessStore } from "../../../stores/checkout-success-store";
import { color, semantic } from "@dvnt/app/lib/theme";

function ticketLabel(ticket: MixedTicket): string {
  if (ticket.category === "coat_check") return "Coat Check";
  return ticket.ticket_type_name || "Admission";
}

function ticketIcon(ticket: MixedTicket) {
  if (ticket.category === "coat_check") {
    return <Shirt size={20} color="#A78BFA" />;
  }
  return <Ticket size={20} color="#A78BFA" />;
}

type IssuedAddon = NonNullable<CartStatusResponse["addons"]>[number];

/**
 * An add-on bought in this cart. Same card as the holder's "Your add-ons" list
 * on the ticket screen, minus the QR: that code lives on the ticket screen.
 */
function IssuedAddonRow({ addon }: { addon: IssuedAddon }) {
  return (
    <View style={styles.addonRow}>
      <View style={styles.addonIcon}>
        <Sparkles size={15} color="rgb(255, 109, 193)" />
      </View>
      <View style={styles.ticketBody}>
        <Text style={styles.ticketTitle} numberOfLines={1}>
          {addon.addon_name}
          {addon.variant_name ? (
            <Text style={styles.addonVariant}> · {addon.variant_name}</Text>
          ) : null}
        </Text>
        <Text style={styles.ticketSubtitle} numberOfLines={1}>
          {addon.status === "refunded"
            ? "Refunded"
            : addon.status === "redeemed" ? "Redeemed"
            : addon.usable !== true ? `Order history · ${addon.status}`
            : addon.is_redeemable
              ? "Show its code at the door. Find it on your ticket."
              : "Pick up / fulfillment at the event"}
        </Text>
      </View>
      <Text style={styles.addonQty}>×{addon.quantity}</Text>
    </View>
  );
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
    <Pressable
      disabled={!available}
      onPress={() => { if (available) onPress(ticket); }}
      accessibilityRole="button"
      style={[styles.ticketRow, isCoatCheck && styles.coatCheckRow]}
    >
      <View style={styles.ticketIcon}>{ticketIcon(ticket)}</View>
      <View style={styles.ticketBody}>
        <Text style={styles.ticketTitle} numberOfLines={1}>
          {ticketLabel(ticket)}
        </Text>
        <Text style={styles.ticketSubtitle} numberOfLines={1}>
          {isCoatCheck ? "Claim pass" : "Admission ticket"} · {ticket.status}
        </Text>
      </View>
      <View style={styles.ticketMeta}>
        <Text style={styles.ticketAmount}>{formatCents(amount)}</Text>
        {isCoatCheck ? (
          <Shirt size={18} color="#94A3B8" />
        ) : (
          available ? <QrCode size={18} color="#94A3B8" /> : <Info size={18} color="#94A3B8" />
        )}
      </View>
      <ChevronRight size={18} color="#64748B" />
    </Pressable>
  );
}

export default function CheckoutSuccessScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const rawParams = useLocalSearchParams<{ cartId?: string }>();
  const { cartId } = useMemo(
    () => normalizeRouteParams(rawParams),
    [rawParams.cartId],
  );
  const storeCart = useCartStore((state) => state.cart);
  const markCompleted = useCartStore((state) => state.markCompleted);
  const viewerId = useAuthStore((state) => state.user?.id || "unknown");
  const queryClient = useQueryClient();
  const effectiveCartId = cartId || storeCart?.cartId || "";

  // When this screen started waiting. Drives the grace window after which an
  // unanswered cart becomes a stated outcome instead of an endless spinner.
  const startedAt = useRef(Date.now());
  const ui = checkoutSuccessStore.useCreate();
  const elapsedMs = useStore(ui, (s) => s.elapsedMs);
  const { setElapsedMs } = ui.getState();

  const statusQuery = useQuery({
    queryKey: qk.cart.status(viewerId, effectiveCartId),
    queryFn: () => cartApi.getStatus(effectiveCartId),
    enabled: !!effectiveCartId,
    staleTime: 0,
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

  const outcome = resolveCheckoutOutcome({
    status: statusQuery.data?.cart?.status as CartStatus | undefined,
    tickets: statusQuery.data?.tickets,
    addons: statusQuery.data?.addons,
    fulfillment: statusQuery.data?.fulfillment,
    isLoading: statusQuery.isLoading || statusQuery.isFetching || statusQuery.dataUpdatedAt < startedAt.current,
    isError: statusQuery.isError,
    elapsedMs,
  });
  const copy = checkoutCopy(outcome);
  const credentialsCurrent = !statusQuery.isError && !statusQuery.isFetching && statusQuery.dataUpdatedAt >= startedAt.current;

  // Tick only while an answer is still pending, so the grace window can expire
  // on a screen nobody is touching.
  useEffect(() => {
    if (!shouldPollCheckout(outcome)) return;
    const timer = setInterval(
      () => setElapsedMs(Date.now() - startedAt.current),
      1000,
    );
    return () => clearInterval(timer);
  }, [outcome]);

  useEffect(() => {
    if (!credentialsCurrent || !statusQuery.data?.completed) return;
    // An old return URL must never complete a newer active cart.
    if (useCartStore.getState().cart?.cartId === effectiveCartId) {
      markCompleted();
    }
    // Every ticket surface is now wrong: My Tickets, the event's own "you're
    // going" state and the per-event pass list all still describe a cart that
    // had not been paid for. One invalidate of the `tickets` root covers them.
    //
    // This is the query-client wiring the original screen had. It is NOT the
    // original's `setQueryData(qk.tickets.forEvent(event_id), ticket)` — that
    // seeded an event-keyed cache with whichever of the member's passes the
    // server happened to return first, which is the bug cfbf8cb removed.
    queryClient.invalidateQueries({ queryKey: qk.tickets.all() });
  }, [credentialsCurrent, effectiveCartId, storeCart?.cartId, markCompleted, queryClient, statusQuery.data?.completed]);

  const tickets = statusQuery.data?.tickets ?? [];
  const addons = statusQuery.data?.addons ?? [];

  const handleTicketPress = useCallback(
    (ticket: MixedTicket) => {
      // By ticket id. Pushing `event_id` here sent a member holding an
      // admission ticket and a coat-check claim to whichever row the server
      // returned first, and seeding an event-keyed cache with one of them made
      // that swap stick.
      router.push(ticketPath(ticket.id) as never);
    },
    [router],
  );

  const handleAddToCalendar = useCallback(() => {
    const ticket = credentialsCurrent ? tickets.find((item) => item.usable === true && item.status === "active" && item.event_date) : undefined;
    if (!ticket) return;

    AppTrace.trace("CART", "checkout_success_calendar_pressed", {
      cartId: effectiveCartId,
      ticketId: ticket.id,
    });

    addCartTicketToCalendar(ticket).then((result) => {
      if (result.success) {
        toast.success(
          result.alreadyAdded ? "Already in Calendar" : "Added to Calendar",
        );
        return;
      }

      const message =
        result.error === "permission_denied"
          ? "Calendar access is required"
          : result.error === "missing_event_date"
            ? "This event does not have a calendar date yet"
            : result.error === "no_calendar"
              ? "No writable calendar found"
              : "Calendar support is not available";
      toast.error(message);
    });
  }, [credentialsCurrent, effectiveCartId, tickets]);

  // Optional, and only for a first admission purchase to a public event. Null
  // the rest of the time, including whenever the event's visibility cannot be
  // confirmed. Nothing is posted from here — accepting fills the composer.
  const firstPost = useFirstPostOffer(outcome.kind === "issued" ? effectiveCartId : "", outcome.kind === "issued" ? tickets : []);

  const handleMakeFirstPost = useCallback(async () => {
    if (!firstPost.draft) return;
    try {
      const result = await firstPost.accept(firstPost.draft);
      if (result === "kept-existing") {
        toast.info("You already have a post in progress. We kept it.");
        return;
      }
      if (result === "unavailable") {
        toast.info("Your first-post offer has already been resolved.");
        return;
      }
      router.push("/(protected)/(tabs)/create" as never);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't start your post.");
    }
  }, [firstPost, router]);

  const renderTicket = useCallback(
    ({ item }: LegendListRenderItemProps<MixedTicket>) => (
      <IssuedTicketRow ticket={item} available={credentialsCurrent && item.usable === true && item.status === "active"} onPress={handleTicketPress} />
    ),
    [credentialsCurrent, handleTicketPress],
  );

  const firstPostCard = firstPost.draft ? (
    <View style={styles.firstPostCard}>
      <Text style={styles.firstPostTitle}>Make this your first post</Text>
      <Text style={styles.firstPostBody}>
        We can start a text post about this event for you to edit. It goes to
        your DVNT feed, where anyone can see it, and only when you tap Post.
      </Text>
      <Text style={styles.firstPostPreview} numberOfLines={4}>
        {firstPost.draft.content}
      </Text>
      <View style={styles.firstPostActions}>
        <Pressable
          onPress={() => void firstPost.skip()}
          accessibilityRole="button"
          style={[styles.secondaryButton, styles.firstPostAction]}
        >
          <Text style={styles.secondaryButtonText}>Skip</Text>
        </Pressable>
        <Pressable
          onPress={handleMakeFirstPost}
          accessibilityRole="button"
          style={[styles.primaryButton, styles.firstPostAction]}
        >
          <Text style={styles.primaryButtonText}>Edit my first post</Text>
        </Pressable>
      </View>
    </View>
  ) : null;

  const addonSection =
    addons.length > 0 ? (
      <View style={styles.addonSection}>
        <Text style={styles.addonHeading}>Add-ons</Text>
        {addons.map((addon) => (
          <IssuedAddonRow key={addon.id} addon={credentialsCurrent ? addon : {...addon, usable: false}} />
        ))}
      </View>
    ) : null;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* The green check belongs to exactly one outcome. It used to render
          unconditionally, over copy that said issuance was still processing. */}
      <View style={styles.hero}>
        <View
          style={[
            styles.successIcon,
            copy.tone === "working" && styles.workingIcon,
            copy.tone === "attention" && styles.attentionIcon,
          ]}
        >
          {copy.tone === "success" ? (
            <CheckCircle2 size={42} color={semantic.success} />
          ) : copy.tone === "working" ? (
            <Clock size={38} color="#93C5FD" />
          ) : (
            <Info size={38} color="#FCD34D" />
          )}
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          {copy.title}
        </Text>
        {copy.body ? <Text style={styles.subtitle}>{copy.body}</Text> : null}
      </View>

      {tickets.length === 0 && addons.length > 0 ? (
        // Add-on-only order: nothing to list as a ticket, and nothing pending.
        <View style={styles.listContent}>{addonSection}</View>
      ) : tickets.length === 0 ? (
        <View style={styles.centerState}>
          {outcome.kind === "unresolved" || outcome.kind === "issued-empty" ? (
            <Text style={styles.orderRef}>
              Order reference {effectiveCartId.slice(0, 8).toUpperCase()}
            </Text>
          ) : null}
          <Pressable
            onPress={() => statusQuery.refetch()}
            accessibilityRole="button"
            accessibilityLabel="Check again"
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryButtonText}>Check again</Text>
          </Pressable>
        </View>
      ) : (
        <LegendList
          data={tickets}
          renderItem={renderTicket}
          keyExtractor={(ticket) => ticket.id}
          estimatedItemSize={82}
          contentContainerStyle={styles.listContent}
          ListFooterComponent={
            <>
              {addonSection}
              {firstPostCard}
            </>
          }
        />
      )}

      {(outcome.kind === "history" || outcome.kind === "partial") && statusQuery.data?.lineItems?.length ? (
        <View style={styles.listContent}><Text style={styles.addonHeading}>Original order</Text>
          {statusQuery.data.lineItems.map(line => <Text key={line.id} style={styles.ticketSubtitle}>{line.tierName} × {line.quantity}</Text>)}
        </View>
      ) : null}
      {outcome.kind !== "issued" && tickets.length > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Check again" onPress={() => statusQuery.refetch()} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Check again</Text></Pressable>
      ) : null}

      <View
        style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}
      >
        {/* The calendar entry reads the event date off a ticket. An add-on-only
            order has none, and a button that silently does nothing is worse
            than no button. */}
        {credentialsCurrent && tickets.some(ticket => ticket.usable === true && ticket.status === "active") ? (
          <Pressable
            onPress={handleAddToCalendar}
            accessibilityRole="button"
            style={styles.secondaryButton}
          >
            <CalendarPlus size={18} color="#F8FAFC" />
            <Text style={styles.secondaryButtonText}>Add to Calendar</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() =>
            router.replace("/(protected)/events/my-tickets" as any)
          }
          accessibilityRole="button"
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>View My Tickets</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#050505",
  },
  hero: {
    alignItems: "center",
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 18,
  },
  successIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(34,197,94,0.12)",
    marginBottom: 16,
  },
  workingIcon: {
    backgroundColor: "rgba(147,197,253,0.12)",
  },
  attentionIcon: {
    backgroundColor: "rgba(252,211,77,0.12)",
  },
  orderRef: {
    color: "#CBD5E1",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 1,
  },
  title: {
    color: "#F8FAFC",
    fontSize: 28,
    fontWeight: "900",
  },
  subtitle: {
    color: "#94A3B8",
    fontSize: 14,
    marginTop: 6,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 150,
  },
  ticketRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    marginBottom: 10,
    borderRadius: 8,
    backgroundColor: "#111113",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  coatCheckRow: {
    backgroundColor: "#0F1218",
    borderColor: "rgba(167,139,250,0.18)",
  },
  ticketIcon: {
    width: 42,
    height: 42,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(167,139,250,0.14)",
  },
  addonSection: {
    marginTop: 6,
    gap: 10,
  },
  addonHeading: {
    marginLeft: 4,
    color: "#94A3B8",
    fontSize: 13,
    fontWeight: "800",
  },
  addonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#111113",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  addonIcon: {
    width: 42,
    height: 42,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  addonVariant: {
    color: "#94A3B8",
    fontWeight: "600",
  },
  addonQty: {
    color: "#E2E8F0",
    fontSize: 14,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  ticketBody: {
    flex: 1,
    minWidth: 0,
  },
  ticketTitle: {
    color: "#F8FAFC",
    fontSize: 15,
    fontWeight: "900",
  },
  ticketSubtitle: {
    color: "#94A3B8",
    fontSize: 12,
    marginTop: 3,
  },
  ticketMeta: {
    alignItems: "flex-end",
    gap: 6,
  },
  ticketAmount: {
    color: "#E2E8F0",
    fontSize: 12,
    fontWeight: "800",
  },
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 16,
  },
  centerText: {
    color: "#94A3B8",
    fontSize: 14,
    textAlign: "center",
  },
  footer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 14,
    backgroundColor: "#0A0A0B",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.12)",
  },
  firstPostCard: {
    marginTop: 16,
    gap: 10,
    padding: 16,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(167,139,250,0.28)",
    backgroundColor: "rgba(138,64,207,0.10)",
  },
  firstPostTitle: {
    color: "#F8FAFC",
    fontSize: 16,
    fontWeight: "900",
  },
  firstPostBody: {
    color: "#CBD5E1",
    fontSize: 13,
    lineHeight: 18,
  },
  firstPostPreview: {
    color: "#E2E8F0",
    fontSize: 13,
    lineHeight: 19,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  firstPostActions: {
    flexDirection: "row",
    gap: 10,
  },
  firstPostAction: {
    flex: 1,
    height: 46,
  },
  primaryButton: {
    height: 52,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#8A40CF",
  },
  primaryButtonText: {
    color: color.text,
    fontSize: 15,
    fontWeight: "900",
  },
  secondaryButton: {
    height: 48,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: color.surface2,
  },
  secondaryButtonText: {
    color: "#F8FAFC",
    fontSize: 14,
    fontWeight: "800",
  },
});
