import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { tokenAlpha } from "@dvnt/app/features/events/token-alpha";
import { useEventAttendeePrivacy } from "@dvnt/app/lib/hooks/use-event-attendee-privacy";
import { useDeleteEvent } from "@dvnt/app/lib/hooks/use-events";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Dimensions,
  useWindowDimensions,
  StatusBar,
  Platform,
  Alert,
  TextInput,
  type ScrollView,
} from "react-native";
import type { ScrollViewInstance } from "react-native";
// Galeria → MediaLightbox temporary swap (iOS 26 gesture issue, no native dep)
import { useEventLynkEntry } from "@dvnt/app/lib/hooks/use-event-lynk-entry";
import { MediaLightbox as Galeria } from "@dvnt/app/components/media/MediaLightbox";
import { LegendList } from "@dvnt/app/components/list";
import React, { useEffect, useCallback, useMemo, useRef } from "react";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { screenPrefetch } from "@dvnt/app/lib/prefetch";
import { eventKeys, useToggleEventLike } from "@dvnt/app/lib/hooks/use-events";
import { useEventRealtime } from "@dvnt/app/lib/hooks/use-event-realtime";
import {
  getCurrentUserIdSync,
  getCurrentUserAuthId,
} from "@dvnt/app/lib/api/auth-helper";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Share2,
  Heart,
  MapPin,
  Star,
  MessageCircle,
  ChevronRight,
  BadgeCheck,
  Trash2,
  QrCode,
  LayoutDashboard,
  ScanLine,
  CalendarPlus,
  Zap,
  Pencil,
  MoreHorizontal,
  Send,
  Ticket,
  EyeOff,
} from "lucide-react-native";
import { publicationBadge } from "@dvnt/app/lib/events/event-publication";
import { eventShareDecision } from "@dvnt/app/lib/events/event-share-action";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Motion } from "@legendapp/motion";
import Animated, {
  useAnimatedScrollHandler,
  useSharedValue,
  useAnimatedStyle,
  interpolate,
} from "react-native-reanimated";
import { useEventViewStore } from "@dvnt/app/lib/stores/event-store";
import { useEventsLocationStore } from "@dvnt/app/lib/stores/events-location-store";
import { usePromoterRefStore } from "@dvnt/app/lib/stores/promoter-ref-store";
import { promotersApi } from "@dvnt/app/lib/api/promoters";
import { useTicketStore } from "@dvnt/app/lib/stores/ticket-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import {
  useAgeVerificationStatus,
  needsAgeVerification,
} from "@dvnt/app/lib/hooks/use-age-verification";
import { VerificationInterstitial } from "@dvnt/app/components/verification-interstitial.native";
import { onboardingCheckpoint } from "@dvnt/observability/flows";
import { eventsApi } from "@dvnt/app/lib/api/events";
import { useCreateEventStore } from "@dvnt/app/lib/stores/create-event-store";
import { useEventDetailScreenStore } from "@dvnt/app/lib/stores/event-detail-screen-store";
import { normalizeRouteParams } from "@dvnt/app/lib/navigation/route-params";
import { routeToProfile } from "@dvnt/app/lib/utils/route-to-profile";
import {
  loopDetection,
  useRenderLoopDetector,
} from "@dvnt/app/lib/diagnostics/loop-detection";
import {
  normalizeEvent,
  normalizeArray,
} from "@dvnt/app/lib/normalization/safe-entity";
import { ticketsApi } from "@dvnt/app/lib/api/tickets";
import { formatCents } from "@dvnt/app/lib/stripe/fee-calculator";
import { resolveTicketAccess } from "@dvnt/app/lib/tickets/ticket-access";
import { useTicketViewerId, useTicketViewerAuthId } from "@dvnt/app/lib/hooks/use-tickets";
import { ticketPurchaseAllowance } from "@dvnt/app/lib/tickets/purchase-quantity";
import { filterBuyerVisibleTiers, tierAvailable, tierDisplayPriceCents, tierIsHiddenFromBuyers, tierIsLockedForBuyer, tierIsPurchasable } from "@dvnt/app/lib/tickets/pricing";
import { qk } from "@dvnt/app/lib/query/keys";
import * as WebBrowser from "expo-web-browser";
import { propagateEntity } from "@dvnt/app/lib/cache/propagate";
import { useCreateEventReview } from "@dvnt/app/lib/hooks/use-event-reviews";
import { EventRatingModal } from "@dvnt/app/components/event-rating-modal";
import { StarRatingDisplay } from "react-native-star-rating-widget";
import { shareEvent } from "@dvnt/app/lib/utils/sharing";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useSaleNotifyStore } from "@dvnt/app/lib/stores/sale-notify-store";
import { SafeCalendar as Calendar } from "@dvnt/app/lib/safe-native-modules";
import { addEventToCalendar } from "@dvnt/app/features/ticket/helpers/add-to-calendar";
import { useOfflineCheckinStore } from "@dvnt/app/lib/stores/offline-checkin-store";
import { useTicketCheckout } from "@dvnt/app/lib/hooks/use-ticket-checkout";
import { completeNativeTicketCheckout } from "@dvnt/app/lib/tickets/native-checkout-outcome";
import {
  nativeTicketCheckoutKey,
  useNativeTicketCheckoutStore,
} from "@dvnt/app/lib/stores/native-ticket-checkout-store";
import { CheckoutPhoneField } from "@dvnt/app/features/events/checkout-phone-field";
import { MENTION_COLOR } from "@dvnt/app/lib/constants/mentions";
import { usePromotionStore } from "@dvnt/app/lib/stores/promotion-store";
import { PromoteEventSheet } from "@dvnt/app/features/events";
import {
  CountdownTimer,
  GoingAccordion,
  WhoAllOverThere,
  CollapsibleRow,
  TicketTierCard,
  StickyCTA,
  EventDetailSkeleton,
  WeatherModule,
  EventMapSection,
  TicketsOpeningSoonCard,
  OrganizerCard,
} from "@dvnt/app/features/events/ui";
import { useEventRole } from "@dvnt/app/lib/hooks/use-event-role";
import { useEventLynkHost } from "@dvnt/app/lib/hooks/use-event-lynk-host";
import { canHostEventLynk, eventLynkOpensAt, isSneakyLynkEvent } from "@dvnt/app/lib/events/event-lynk";
import { useEventLynkLive } from "@dvnt/app/features/sneaky-lynk/useEventLynkLive";
import { useEventLynkStatus } from "@dvnt/app/lib/hooks/use-event-lynk-status";
import { eventLynkAdmission } from "@dvnt/app/features/events";
import { EventLynkCard } from "@dvnt/app/features/events/ui/EventLynkCard";
import { canEditEvent, canScanTickets } from "@dvnt/app/lib/events/event-role";
import { eventEnded, eventSalesClosed } from "@dvnt/app/lib/events/event-time";
import type {
  TicketTier,
  EventAttendee,
  EventDetail,
} from "@dvnt/app/features/events/types";
import { YouTubeEmbed } from "@dvnt/app/components/youtube-embed";
import { EventActionSheet } from "@dvnt/app/features/events";
import { EventEditSheet } from "@dvnt/app/features/events";
import { ShareEventSheet } from "@dvnt/app/features/events";
import { DVNTLiquidGlassIconButton } from "@dvnt/app/components/media/DVNTLiquidGlass";
import { DVNTAnimatedVideoView } from "@dvnt/app/components/media/DVNTAnimatedVideoView";
import { TranslateButton } from "@dvnt/app/components/ui/translate-button";
import { useContentTranslation } from "@dvnt/app/lib/stores/translation-store";
import { useTranslation } from "react-i18next";
import { shouldShowTranslateButton } from "@dvnt/app/lib/utils/language-detection";
import { UpgradeTierCard } from "@dvnt/app/features/events";
import { UpgradeConfirmationSheet } from "@dvnt/app/features/events";
import {
  useTicketUpgradeOptions,
  useInitiateUpgrade,
  type UpgradeTierOption,
} from "@dvnt/app/lib/hooks/use-ticket-upgrade";
import { useMyTicketStatusForEvent } from "@dvnt/app/lib/hooks/use-tickets";
import { useTicketTypes } from "@dvnt/app/lib/hooks/use-tickets";
import { useTicketSaleClock } from "@dvnt/app/lib/hooks/use-ticket-sale-clock";
import {
  useEventWaitlistStatus,
  useJoinWaitlist,
  useLeaveWaitlist,
} from "@dvnt/app/lib/hooks/use-event-waitlist";
import { ensureOnlineOrToast } from "@dvnt/app/lib/connectivity/guard";
import { ZoomTarget } from "@dvnt/app/components/ui/zoom-card";
import { CONTENT_MAX_WIDTH } from "@dvnt/app/components/layout/screen-shell";
import {
  deviceTimeZone,
  normalizeTimeZone,
  zonedIsoToLocalIso,
} from "@dvnt/app/lib/events/event-zone";
import {
  formatEventClock,
  formatEventDay,
} from "@dvnt/app/lib/events/event-time";
import { DetailBackButton } from "@dvnt/app/components/layout/detail-header";

/**
 * Fallback only. `StyleSheet.create` runs at module scope, so the image-grid
 * cells below were sized from the launch width and could not follow a
 * rotation — the one place in this screen where the frozen read is visible.
 * The grid overrides them inline from the live width.
 */
const { width: SCREEN_WIDTH } = Dimensions.get("window");
const HERO_HEIGHT = 420;

// ── Helpers ──────────────────────────────────────────────────────────

type CalendarRecord = {
  id: string;
  allowsModifications?: boolean;
  source?: { name?: string };
};

// Brand-aligned default glow per tier level. Used only when the DB
// row has no glow_color override.
const DEFAULT_TIER_GLOW: Record<string, string> = {
  free: semantic.info,
  ga: "#34A2DF",
  vip: palette.violet,
  table: palette.magenta,
};

const VALID_TIER_LEVELS = new Set(["free", "ga", "vip", "table"]);
const VALID_CATEGORIES = new Set(["admission", "product", "service"]);

function buildTicketTiers(event: EventDetail): TicketTier[] {
  // PREFERRED PATH: use the authoritative ticket_types rows the server
  // returned via get_event_detail. Each row carries the real UUID id
  // that create-payment-intent expects.
  const dbTiers = (event as any).ticketTiers as
    | Array<Record<string, any>>
    | undefined;

  if (Array.isArray(dbTiers) && dbTiers.length > 0) {
    return dbTiers
      .filter((t) => t.is_active !== false)
      .map((t) => {
        const level = VALID_TIER_LEVELS.has(t.tier) ? t.tier : "ga";
        const category = VALID_CATEGORIES.has(t.category)
          ? t.category
          : "admission";
        const priceCents = Number(t.price_cents ?? 0);
        const originalCents = t.original_price_cents
          ? Number(t.original_price_cents)
          : null;
        const remaining =
          typeof t.remaining === "number"
            ? t.remaining
            : Math.max(
                0,
                Number(t.quantity_total ?? 0) - Number(t.quantity_sold ?? 0),
              );
        const perks = Array.isArray(t.perks)
          ? t.perks
              .map((p: any) =>
                typeof p === "string" ? p : (p?.label ?? p?.text ?? ""),
              )
              .filter(Boolean)
          : [];
        return {
          id: String(t.id),
          name: String(t.name ?? "").trim() || "General Admission",
          description: t.description || undefined,
          price: priceCents / 100,
          originalPrice:
            originalCents != null && originalCents > priceCents
              ? originalCents / 100
              : undefined,
          perks,
          category: category as TicketTier["category"],
          remaining,
          maxPerOrder: Number(t.max_per_order ?? 4),
          isSoldOut: !!t.is_sold_out || remaining === 0,
          tier: level as TicketTier["tier"],
          glowColor: t.glow_color || DEFAULT_TIER_GLOW[level] || "#34A2DF",
        };
      })
      .sort((a, b) => a.price - b.price);
  }

  // LEGACY FALLBACK: event has no DB tiers configured (older row, or
  // a free event). Synthesize a single tier from the event's base price
  // so the UI still functions. Do NOT fabricate VIP/Table here — those
  // would have fake ids that fail at checkout. The "Tickets unavailable"
  // guard in handleGetTickets catches the mismatch upstream.
  const price = event.price || 0;
  const maxAttendees = event.maxAttendees || 200;
  const currentAttendees = event.attendees || 0;
  const remaining = Math.max(0, maxAttendees - currentAttendees);

  return [
    {
      id: price === 0 ? "free" : "ga",
      name: price === 0 ? "Free Entry" : "General Admission",
      price,
      perks:
        price === 0
          ? ["General admission", "Access to all areas"]
          : ["Standard entry", "Access to main floor"],
      category: "admission",
      remaining,
      maxPerOrder: price === 0 ? 4 : 6,
      isSoldOut: remaining === 0,
      tier: price === 0 ? "free" : "ga",
      glowColor: price === 0 ? semantic.info : "#34A2DF",
    },
  ];
}

function buildPlaceholderAttendees(count: number): EventAttendee[] {
  const colors = [
    semantic.success,
    "#f97316",
    "#06b6d4",
    "#14b8a6",
    "#f59e0b",
    "#8b5cf6",
    semantic.danger,
    "#ec4899",
    "#3b82f6",
    "#10b981",
  ];
  return Array.from({ length: Math.min(count, 8) }, (_, i) => ({
    id: String(i),
    avatar: "",
    color: colors[i % colors.length],
  }));
}


function EventDetailScreenContent() {
  // DEV-only loop detection
  useRenderLoopDetector("EventDetail");

  const rawParams = useLocalSearchParams<{ id: string; ref?: string; serviceTier?: string; section?: string }>();
  const requestedServiceTierId = Array.isArray(rawParams.serviceTier) ? rawParams.serviceTier[0] : rawParams.serviceTier;
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // FIX: Normalize params once to prevent string|string[] instability loops
  const normalizedParams = useMemo(
    () => normalizeRouteParams(rawParams),
    [rawParams.id],
  );
  const eventId = normalizedParams.id || "";
  const requestedSection = rawParams.section === "reviews" ? "reviews" : null;
  const detailsScrollRef = useRef<ScrollViewInstance>(null);
  const sectionLayout = useRef<{ eventId: string; contentY?: number; reviewsY?: number; handled: boolean }>({ eventId, handled: false });
  if (sectionLayout.current.eventId !== eventId) {
    sectionLayout.current = { eventId, handled: false };
  }
  const scrollToRequestedSection = useCallback(() => {
    const layout = sectionLayout.current;
    if (requestedSection !== "reviews" || layout.eventId !== eventId || layout.handled ||
      layout.contentY === undefined || layout.reviewsY === undefined || !detailsScrollRef.current) return;
    detailsScrollRef.current.scrollTo({
      y: Math.max(0, layout.contentY + layout.reviewsY - insets.top - 64),
      animated: false,
    });
    layout.handled = true;
  }, [eventId, requestedSection, insets.top]);
  useEffect(() => {
    sectionLayout.current.handled = false;
    scrollToRequestedSection();
  }, [scrollToRequestedSection]);

  // A tracked promoter ref follows the buyer into checkout and is also bound
  // to the signed-in account, so login/navigation/device changes do not drop
  // the discount. Server checkout revalidates the active promoter policy.
  const setPromoterRef = usePromoterRefStore((s) => s.setRef);
  useEffect(() => {
    const rawRef = Array.isArray(rawParams.ref)
      ? rawParams.ref[0]
      : rawParams.ref;
    if (eventId && rawRef) setPromoterRef(eventId, String(rawRef));

    const code =
      (rawRef ? String(rawRef) : null) ??
      (eventId ? usePromoterRefStore.getState().getRef(eventId) : null);
    const numericEventId = Number(eventId);
    if (Number.isInteger(numericEventId) && numericEventId > 0) {
      if (code) {
        void promotersApi
          .claimRef(numericEventId, code)
          .then((claim) => {
            setPromoterRef(
              eventId,
              claim.code,
              claim.customerDiscountBps,
            );
          })
          .catch((error) => {
            console.warn("[EventDetail] promoter ref claim failed:", error);
          });
      } else {
        void promotersApi
          .getClaim(numericEventId)
          .then((claim) => {
            if (!claim) return;
            setPromoterRef(
              eventId,
              claim.code,
              claim.customerDiscountBps,
            );
          })
          .catch((error) => {
            console.warn("[EventDetail] promoter claim hydrate failed:", error);
          });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, rawParams.ref, setPromoterRef]);

  // Live updates for this event: a host editing the title/date/price on
  // another device, or another buyer claiming the last tier, reflects
  // here without a manual refresh.
  useEventRealtime(eventId);

  loopDetection.log("EventDetail", "mount", { eventId });
  const { isRsvped, toggleRsvp } = useEventViewStore();
  const deviceLat = useEventsLocationStore(
    (s) => s.activeCity?.lat ?? s.deviceLat,
  );
  const deviceLng = useEventsLocationStore(
    (s) => s.activeCity?.lng ?? s.deviceLng,
  );
  const { hasValidTicket, clearTicket } = useTicketStore();
  const viewerId = useTicketViewerId();
  const viewerAuthId = useTicketViewerAuthId();
  const showToast = useUIStore((s) => s.showToast);
  const isSubscribedToSale = useSaleNotifyStore((s) => s.isSubscribed);
  const toggleSaleSubscription = useSaleNotifyStore((s) => s.toggle);
  const notifyOnSaleOpen = isSubscribedToSale(eventId);
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const deleteEventMutation = useDeleteEvent();
  const offlineCheckin = useOfflineCheckinStore();
  const offlineTokenCount = (offlineCheckin.tokensByEvent[eventId] || [])
    .length;
  const { checkout: nativeCheckout, isLoading: isNativeCheckoutLoading } =
    useTicketCheckout();

  const handleDownloadOffline = useCallback(async () => {
    if (!eventId) return;
    showToast("info", "Downloading...", "Fetching ticket data for offline use");
    try {
      const tokens = await ticketsApi.downloadOfflineTokens(eventId);
      if (tokens.length === 0) {
        showToast(
          "warning",
          "No Tickets",
          "No active tickets found for this event",
        );
        return;
      }
      showToast(
        "success",
        "Downloaded",
        `${tokens.length} tickets cached for offline check-in`,
      );
    } catch (err) {
      console.error("[EventDetail] Offline download error:", err);
      showToast("error", "Error", "Failed to download offline data");
    }
  }, [eventId, offlineCheckin, showToast]);

  // Selector-per-field. Destructuring the whole store subscribed the
  // entire event-detail screen to every field change — opening the rating
  // modal, tapping like, or picking a tier each forced a full-screen
  // re-render, which is why the screen felt laggy during checkout.
  const selectedTier = useEventDetailScreenStore((s) => s.selectedTier);
  const setSelectedTier = useEventDetailScreenStore((s) => s.setSelectedTier);
  const showRatingModal = useEventDetailScreenStore((s) => s.showRatingModal);
  const setShowRatingModal = useEventDetailScreenStore(
    (s) => s.setShowRatingModal,
  );
  const ticketQty = useEventDetailScreenStore((s) => s.ticketQty);
  const setTicketQty = useEventDetailScreenStore((s) => s.setTicketQty);
  const resetEventDetailScreen = useEventDetailScreenStore(
    (s) => s.resetEventDetailScreen,
  );

  // ── Ticket upgrade state ──────────────────────────────────────────────
  const upgradeSheetOption = useEventDetailScreenStore(
    (s) => s.upgradeSheetOption,
  );
  const setUpgradeSheetOption = useEventDetailScreenStore(
    (s) => s.setUpgradeSheetOption,
  );
  const showShareSheet = useEventDetailScreenStore((s) => s.showShareSheet);
  const setShowShareSheet = useEventDetailScreenStore(
    (s) => s.setShowShareSheet,
  );
  const showActionSheet = useEventDetailScreenStore((s) => s.showActionSheet);
  const setShowActionSheet = useEventDetailScreenStore(
    (s) => s.setShowActionSheet,
  );

  // Display only — drives the CTA, never opens a pass.
  const {
    primary: myTicketData,
    tickets: myTickets = [],
    isPending: ticketsPending,
    isError: ticketsFailed,
    isFetching: ticketsFetching,
    refetch: refetchAdmissionTickets,
  } = useMyTicketStatusForEvent(eventId);
  const { data: liveTicketTypes = [] } = useTicketTypes(eventId);
  // upgradeOptions computed after upgradeSourceTiers is defined below
  const { mutate: initiateUpgrade, isPending: isUpgradePending } =
    useInitiateUpgrade(eventId);

  const handleUpgradePress = useCallback(
    (option: UpgradeTierOption) => {
      setUpgradeSheetOption(option);
    },
    [setUpgradeSheetOption],
  );

  const handleUpgradeConfirm = useCallback(() => {
    if (!upgradeSheetOption || !myTicketData) return;
    // Route to the dedicated upgrade screen which uses native PaymentSheet.
    // The old `initiateUpgrade()` path opened a Stripe Checkout URL in
    // Safari, briefly exposing the Supabase function URL on a white loading
    // screen before payment. The native flow keeps everything in-app.
    setUpgradeSheetOption(null);
    router.push(`/(protected)/ticket/upgrade/${eventId}` as any);
  }, [
    upgradeSheetOption,
    myTicketData,
    eventId,
    router,
    setUpgradeSheetOption,
  ]);

  const scrollY = useSharedValue(0);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const headerBgStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scrollY.value,
      [HERO_HEIGHT - 150, HERO_HEIGHT - 80],
      [0, 1],
    ),
  }));

  const headerTitleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scrollY.value,
      [HERO_HEIGHT - 120, HERO_HEIGHT - 60],
      [0, 1],
    ),
  }));

  const heroParallaxStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(
          scrollY.value,
          [-200, 0, HERO_HEIGHT],
          [-100, 0, 80],
        ),
      },
    ],
  }));

  // ── Fetch event data via single batch RPC ─────────────────────────
  const createReview = useCreateEventReview();

  const {
    data: eventData,
    isLoading,
    isPending,
    isError: hasError,
    refetch: fetchEvent,
  } = useQuery({
    queryKey: eventKeys.detail(eventId),
    queryFn: () => eventsApi.getEventById(eventId),
    enabled: !!eventId,
    // Always background-revalidate on mount. The detail page is the
    // surface where a cancelled/deleted event would do the most damage
    // (showing a fake "Get Tickets" CTA, a stale countdown, etc.) so we
    // explicitly trust the server over any persisted MMKV cache.
    staleTime: 0,
    refetchOnMount: "always",
  });

  const saleNow = useTicketSaleClock([...(eventData?.ticketTiers ?? []), ...liveTicketTypes]);

  // Server-side RSVP status persists across app restarts
  const serverHasTicket = !!(
    eventData?.userRsvpStatus && eventData.userRsvpStatus !== "none"
  );

  // When the server tells us the ticket is refunded/cancelled, clear the
  // stale Zustand entry so hasValidTicket() no longer returns true.
  useEffect(() => {
    if (
      myTicketData &&
      myTicketData.status !== "active" &&
      myTicketData.status !== "scanned"
    ) {
      clearTicket(eventId);
    }
  }, [myTicketData?.status, eventId, clearTicket]);

  // myTicketData is the DB source of truth for paid Stripe tickets.
  // When present, treat it as authoritative — a refunded ticket must
  // not show "View Ticket" even if the Zustand store still says "valid".
  const hasTicket = myTicketData
    ? myTicketData.status === "active" || myTicketData.status === "scanned"
    : hasValidTicket(eventId) || isRsvped[eventId] || serverHasTicket;

  const ownedTickets = myTickets.filter((ticket) =>
    resolveTicketAccess({ ticket, viewerId, viewerAuthId }).isHolder,
  );
  const hasAdmissionTicket = ownedTickets.some((ticket) =>
    (ticket.category ?? "admission") === "admission" &&
    ["active", "scanned"].includes(ticket.status),
  );

  // Fall back to eventData.ticketTiers when the standalone ticket_types query returns empty
  const upgradeSourceTiers =
    useMemo((): import("@dvnt/app/lib/api/ticket-types").TicketTypeRecord[] => {
      if (liveTicketTypes.length > 0) return liveTicketTypes;
      const raw: any[] = eventData?.ticketTiers || [];
      return raw.map((t: any) => ({
        id: t.id,
        event_id: parseInt(String(eventId), 10),
        name: t.name,
        category: t.category || "admission",
        description: t.description || null,
        price_cents: t.price_cents || 0,
        currency: "usd",
        quantity_total: t.quantity_total ?? 0,
        quantity_sold: t.quantity_sold ?? 0,
        max_per_user: t.max_per_user || 4,
        sale_start: (t.sale_start !== undefined ? t.sale_start : t.saleStart) ?? null,
        sale_end: (t.sale_end !== undefined ? t.sale_end : t.saleEnd) ?? null,
        is_active: (t.is_active !== undefined ? t.is_active : t.isActive) !== false,
        tier_visibility: t.tier_visibility ?? t.tierVisibility,
        status: t.status,
        created_at: t.created_at || "",
      }));
    }, [liveTicketTypes, eventData?.ticketTiers, eventId]);
  const upgradeOptions = useTicketUpgradeOptions(
    upgradeSourceTiers,
    myTicketData ?? null,
  );

  // Read like state DIRECTLY from the cached event payload. The
  // useToggleEventLike mutation already patches `eventKeys.detail(id)`
  // + every `eventKeys.all` list on onMutate (optimistic) and re-patches
  // on onSuccess with the authoritative server result, so the cache is
  // the single source of truth. Mirroring it into a Zustand store +
  // syncing via useEffect (the previous approach) creates a race when
  // the user likes from the feed card while the detail screen is
  // mounted — the mirror lags one render behind the cache. See
  // docs/engineering-contract.md PREVENTION.md (banned pattern: cache-mirror useState/store).
  const isLiked = eventData?.isLiked ?? false;

  const toggleLikeMutation = useToggleEventLike();
  const handleToggleLike = useCallback(() => {
    if (!eventId) return;
    const wasLiked = eventData?.isLiked ?? false;
    toggleLikeMutation.mutate(
      { eventId, isLiked: wasLiked },
      {
        onSuccess: (result) => {
          if (result.liked && !wasLiked) {
            showToast("success", "Saved", "Event added to your liked events");
          }
        },
        onError: (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err || "");
          if (msg.includes("Not authenticated")) {
            showToast(
              "error",
              "Session expired",
              "Please log out and log back in",
            );
          } else {
            showToast("error", "Like failed", msg || "Failed to update like");
          }
        },
      },
    );
  }, [eventId, eventData?.isLiked, toggleLikeMutation, showToast]);

  // NORMALIZATION: Create safeEvent with guaranteed non-null values
  // This prevents crashes if TanStack Query updates eventData to null during render
  const safeEvent = useMemo(() => normalizeEvent(eventData), [eventData]);
  const showGoing = useEventAttendeePrivacy(eventId, safeEvent);

  // Derive reviews + comments from batch payload
  const reviews = normalizeArray(safeEvent?.topReviews);
  const comments = normalizeArray(safeEvent?.topComments);
  const isLoadingReviews = isLoading;
  const isLoadingComments = isLoading;

  // ── Derived data ────────────────────────────────────────────────────
  // Use real ticket tiers from DB when available, fall back to synthetic
  const ticketTiers = useMemo(() => {
    if (!eventData) return [];
    const dbTiers = eventData.ticketTiers;
    const buyerDbTiers = filterBuyerVisibleTiers(
      (Array.isArray(dbTiers) ? dbTiers : []).map((tier: any) => ({
        ...tier,
        ...liveTicketTypes.find((live) => String(live.id) === String(tier.id)),
      })),
      undefined,
      saleNow,
    ).visible;
    const hasDbTiers = buyerDbTiers.length > 0;
    // If the organizer turned ticketing ON but never configured tiers, don't
    // fabricate a synthetic GA card — it can't actually be sold (no real
    // ticket_type_id for Stripe) and tapping Get Tickets would just toast an
    // error. Better: show an empty state and disable the CTA.
    if (!hasDbTiers && (eventData.ticketingEnabled || (dbTiers?.length ?? 0) > 0)) return [];
    // If the organizer set a price but ticketing is OFF, also don't
    // fabricate synthetic tiers — sales aren't open yet (NOLA Red Dress Run
    // case: event 44 with price=30 + ticketing_enabled=false). Showing a
    // synthetic $30 card invited the user to "Get Tickets" only to hit a
    // guardrail toast. Show "Coming Soon" via the CTA instead.
    const eventPriceForSale = Number((eventData as any).price) || 0;
    if (!eventData.ticketingEnabled && eventPriceForSale > 0) return [];
    if (hasDbTiers) {
      const glowColors = ["#34A2DF", palette.violet, palette.magenta, "#f59e0b"];
      return buyerDbTiers.map((t: any, i: number) => {
        // remaining may be pre-computed by RPC or we derive it from qty fields
        const remaining =
          t.remaining != null
            ? t.remaining
            : t.quantity_total != null
              ? Math.max(0, (t.quantity_total || 0) - (t.quantity_sold || 0))
              : 999; // unknown — treat as available
        const isSoldOut =
          t.is_sold_out != null
            ? t.is_sold_out
            : t.quantity_total != null && remaining === 0;
        return {
          id: t.id,
          name: t.name,
          price: (t.price_cents || 0) / 100,
          originalPrice: t.original_price_cents
            ? t.original_price_cents / 100
            : undefined,
          description: t.description,
          perks: t.perks || [],
          category: t.category || "admission",
          remaining,
          maxPerOrder: t.max_per_order || t.max_per_user || 4,
          isSoldOut,
          tier: t.tier || (i === 0 ? "ga" : i === 1 ? "vip" : "table"),
          glowColor: t.glow_color || glowColors[i % glowColors.length],
        };
      });
    }
    // Fall back to synthetic tiers derived from event price/capacity
    return buildTicketTiers(eventData);
  }, [eventData, liveTicketTypes, saleNow]);

  const selectedDbTier = liveTicketTypes.find((tier) => tier.id === selectedTier?.id)
    ?? eventData?.ticketTiers?.find((tier: any) => tier.id === selectedTier?.id);
  const selectedAllowance = selectedDbTier
    ? ticketPurchaseAllowance(selectedDbTier, ownedTickets)
    : selectedTier?.maxPerOrder ?? 4;
  const purchaseDisabledReason = requestedServiceTierId && (!selectedTier ||
    (selectedTier.id === requestedServiceTierId && (!selectedDbTier ||
      selectedDbTier.category !== "service" || tierIsHiddenFromBuyers(selectedDbTier) || tierIsLockedForBuyer(selectedDbTier) ||
      (selectedDbTier.event_id != null && String(selectedDbTier.event_id) !== eventId))))
    ? "Requested service is unavailable. Select an available tier."
    : eventSalesClosed(eventData)
    ? "Ticket sales ended"
    : !selectedTier && (eventData?.ticketTiers?.length ?? 0) > 0
      ? "No ticket tiers are available yet"
    : selectedDbTier && (selectedDbTier.is_active === false || !tierIsPurchasable(selectedDbTier))
      ? "Currently unavailable"
      : selectedDbTier && selectedAllowance <= 0
        ? "Maximum per person reached"
        : undefined;

  // Use real attendee avatars from batch payload, fall back to mock
  const realAttendees = useMemo(() => {
    const avatars = safeEvent?.attendeeAvatars;
    if (Array.isArray(avatars) && avatars.length > 0) {
      return avatars.map((a: any, i: number) => ({
        // NEVER "" — an attendee row arriving without an id used to collapse to
        // the empty string, and two of them made React see duplicate keys
        // ("Encountered two children with the same key, ``"), which lets it
        // reuse the wrong row's state. Fall through id -> username -> position
        // so the key is stable across renders and still unique when the payload
        // is incomplete.
        id: String(a.id || a.username || `attendee-${i}`),
        // get_event_attendee_avatars has shipped both `avatar` and `image`
        // for the URL depending on version — accept either plus `url`.
        avatar: a.avatar || a.image || a.url || "",
        username: a.username || "",
        initials: a.initials || "",
        color: "#3b82f6",
      }));
    }
    return [];
  }, [safeEvent]);

  const handleAttendeePress = useCallback(
    (attendee: EventAttendee) => {
      const profileViewerId = String(getCurrentUserIdSync() ?? "");
      routeToProfile({
        targetUserId: attendee.id,
        targetUsername: attendee.username,
        targetAvatar: attendee.avatar,
        viewerId: profileViewerId,
        router,
        queryClient,
      });
    },
    [router, queryClient],
  );

  // A new wallet selection (including Back/Forward on this mounted route)
  // supersedes an older choice, but later manual selections remain untouched.
  useEffect(() => {
    setSelectedTier(null);
    setTicketQty(1);
  }, [eventId, requestedServiceTierId, setSelectedTier, setTicketQty]);

  // Clear a stale selection when its sale start is moved into the future.
  useEffect(() => {
    if (selectedTier && !ticketTiers.some((tier) => tier.id === selectedTier.id)) {
      setSelectedTier(null);
      setTicketQty(1);
    }
  }, [ticketTiers, selectedTier, setSelectedTier, setTicketQty]);

  // Auto-select first paid tier when paid tiers exist; fall back to first tier
  useEffect(() => {
    if (ticketTiers.length > 0 && !selectedTier) {
      // Wallet service links never silently select an admission instead.
      if (requestedServiceTierId) {
        const service = ticketTiers.find((tier) => tier.id === requestedServiceTierId && tier.category === "service");
        if (service) setSelectedTier(service);
        return;
      }
      const firstPaid = ticketTiers.find((t: any) => (t.price ?? 0) > 0);
      setSelectedTier(firstPaid || ticketTiers[0]);
    }
  }, [ticketTiers, selectedTier, requestedServiceTierId, setSelectedTier]);

  const handleSelectTier = useCallback((tier: TicketTier) => {
    setSelectedTier(tier);
    setTicketQty(1);
  }, [setSelectedTier, setTicketQty]);

  // ── Waitlist (visible only when the selected tier is sold out) ──
  const waitlistTierId = selectedTier?.id ? String(selectedTier.id) : null;
  const { data: waitlistStatus } = useEventWaitlistStatus(
    eventId,
    waitlistTierId,
  );
  const waitlistJoined = !!waitlistStatus?.joined;
  const joinWaitlistMutation = useJoinWaitlist();
  const leaveWaitlistMutation = useLeaveWaitlist();
  const isWaitlistBusy =
    joinWaitlistMutation.isPending || leaveWaitlistMutation.isPending;

  const handleJoinWaitlist = useCallback(() => {
    if (!eventId || isWaitlistBusy) return;
    joinWaitlistMutation.mutate(
      { eventId, ticketTypeId: waitlistTierId },
      {
        onSuccess: () => {
          showToast(
            "success",
            "You're on the waitlist",
            selectedTier?.name
              ? `We'll let you know if a ${selectedTier.name} spot opens up.`
              : "We'll let you know if a spot opens up.",
          );
        },
        onError: (err: any) => {
          showToast(
            "error",
            "Couldn't join waitlist",
            err?.message || "Try again in a moment.",
          );
        },
      },
    );
  }, [
    eventId,
    isWaitlistBusy,
    joinWaitlistMutation,
    selectedTier?.name,
    showToast,
    waitlistTierId,
  ]);

  const handleLeaveWaitlist = useCallback(() => {
    if (!eventId || isWaitlistBusy) return;
    leaveWaitlistMutation.mutate(
      { eventId, ticketTypeId: waitlistTierId },
      {
        onError: (err: any) => {
          showToast(
            "error",
            "Couldn't leave waitlist",
            err?.message || "Try again in a moment.",
          );
        },
      },
    );
  }, [
    eventId,
    isWaitlistBusy,
    leaveWaitlistMutation,
    showToast,
    waitlistTierId,
  ]);

  // Selector-per-field — typing a promo code should NOT re-render the
  // whole event detail screen on every keystroke.
  const isCheckingOut = useEventDetailScreenStore((s) => s.isCheckingOut);
  const setIsCheckingOut = useEventDetailScreenStore((s) => s.setIsCheckingOut);
  const nativeCheckoutKey = nativeTicketCheckoutKey(viewerId, eventId);
  const pendingNativeCheckout = useNativeTicketCheckoutStore(
    (s) => s.pending[nativeCheckoutKey],
  );
  // B3: deferred ID verification — gate age-restricted RSVP/tickets.
  const verifyOpen = useEventDetailScreenStore((s) => s.verifyOpen);
  const setVerifyOpen = useEventDetailScreenStore((s) => s.setVerifyOpen);
  const { data: verificationStatus } = useAgeVerificationStatus();
  const promoCode = useEventDetailScreenStore((s) => s.promoCode);
  const setPromoCode = useEventDetailScreenStore((s) => s.setPromoCode);
  const promoterRef = usePromoterRefStore(
    (s) => s.refs[String(eventId)] ?? null,
  );

  // FIX: Cleanup effect - reset all screen state on unmount
  useEffect(() => {
    return () => {
      loopDetection.log("EventDetail", "unmount", { eventId });
      resetEventDetailScreen();
    };
  }, [eventId, resetEventDetailScreen]);

  const handleNativeTicketCheckout = useCallback(async () => {
    // Read the live flag, not the last render, to close same-frame double taps.
    if (!eventData || useEventDetailScreenStore.getState().isCheckingOut) return;
    setIsCheckingOut(true);
    const pendingCopy = () =>
      showToast(
        "info",
        "Tickets processing",
        "Your checkout is still being confirmed. Please don't pay again. Check My Tickets shortly, or contact support.",
      );
    try {
      const checkoutStore = useNativeTicketCheckoutStore.getState();
      const outcome = await completeNativeTicketCheckout({
        eventId,
        ticketTypeId: selectedTier?.id || "",
        quantity: ticketQty,
        pending: checkoutStore.pending[nativeCheckoutKey],
        checkout: () =>
          nativeCheckout({
            eventId,
            ticketTypeId: selectedTier?.id || "",
            quantity: ticketQty,
            ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
          }),
        rememberPending: (purchase) =>
          checkoutStore.remember(nativeCheckoutKey, purchase),
        clearPending: () => checkoutStore.clear(nativeCheckoutKey),
        readTickets: () => ticketsApi.getMyTickets(),
      });
      if (outcome.kind === "cancelled") return;
      if (outcome.kind === "failed") {
        showToast("error", "Checkout Failed", outcome.error);
        return;
      }

      // Counts and RSVP state come back from the server. Never invent an
      // attendee while issuance is pending, or add the same purchase twice.
      queryClient.invalidateQueries({ queryKey: qk.tickets.mine(viewerId) });
      queryClient.invalidateQueries({
        queryKey: qk.tickets.forEvent(viewerId, eventId),
      });
      queryClient.invalidateQueries({ queryKey: eventKeys.all });
      if (outcome.kind === "pending") {
        pendingCopy();
        return;
      }
      setTicketQty(1);
      showToast(
        "success",
        outcome.ticketCount > 1
          ? `${outcome.ticketCount} Tickets Confirmed`
          : "Ticket Confirmed",
        selectedTier?.category === "service" || selectedTier?.category === "product"
          ? `${selectedTier.name} is confirmed. Event admission is sold separately.`
          : `You're going to ${eventData.title}!`,
      );
    } catch (err: any) {
      console.error("[EventDetail] Checkout error:", err);
      if (useNativeTicketCheckoutStore.getState().pending[nativeCheckoutKey]) {
        pendingCopy();
      } else {
        showToast("error", "Error", err.message || "Checkout failed");
      }
    } finally {
      setIsCheckingOut(false);
    }
  }, [
    eventData,
    eventId,
    nativeCheckoutKey,
    nativeCheckout,
    selectedTier?.id,
    selectedTier?.name,
    selectedTier?.category,
    ticketQty,
    setTicketQty,
    promoCode,
    queryClient,
    viewerId,
    setIsCheckingOut,
    showToast,
  ]);

  const handleGetTickets = useCallback(async () => {
    if (!eventData || useEventDetailScreenStore.getState().isCheckingOut) return;
    // A pending purchase is read-only recovery, even if sales have since ended.
    if (useNativeTicketCheckoutStore.getState().pending[nativeCheckoutKey]) {
      await handleNativeTicketCheckout();
      return;
    }
    loopDetection.log("EventDetail", "checkout:start", { eventId });
    // Block ticket purchase for cancelled events. The UI already hides
    // the CTA when cancelled, but a stale render or a deep-link tap
    // could still fire this — fail loudly instead of silently charging.
    if ((eventData as any).status === "cancelled") {
      showToast(
        "warning",
        "Event Cancelled",
        "This event has been cancelled. Tickets are no longer available.",
      );
      return;
    }
    // Block ticket purchase for ended events. End-aware via eventEnded:
    // a missing end_date means the event is assumed to run start+6h
    // (the get_events_home convention) — an 8pm event is still live at
    // 8:30pm, not "Ended" at doors or at viewer-local midnight.
    if (eventSalesClosed(eventData)) {
      showToast("warning", "Ticket sales ended", "Ticket sales are closed for this event.");
      return;
    }

    if (purchaseDisabledReason || (selectedDbTier && (ticketQty < 1 || ticketQty > selectedAllowance))) {
      showToast("warning", "Tickets unavailable", purchaseDisabledReason || "Review the quantity for this tier.");
      return;
    }

    // B3: the FIRST age-gated action triggers the verify interstitial —
    // verified users pass straight through, registration never asks.
    if (
      needsAgeVerification((eventData as any).ageRestriction, verificationStatus)
    ) {
      onboardingCheckpoint("verification.triggered", { surface: "event_detail" });
      setVerifyOpen(true);
      return;
    }

    // ── Stripe checkout path (only when real DB ticket tiers exist) ──
    const hasDbTiers =
      Array.isArray(eventData.ticketTiers) && eventData.ticketTiers.length > 0;

    // Price floor for this event — used to distinguish "free RSVP event"
    // (legitimate without tier rows) from "paid event without tiers
    // configured" (a configuration gap that must block checkout).
    const eventPriceNum = Number((eventData as any).price) || 0;

    // GUARD: paid event with ticketing flag on but no tier rows OR no
    // tier selected. Without this guard we used to fall through to the
    // legacy free-RSVP path and issue a free ticket on a paid event —
    // a real revenue bug. Free events bypass this guard so a $0 RSVP
    // event still issues an RSVP ticket without forcing the organizer
    // to set up tier rows just to say "free".
    if (
      eventData.ticketingEnabled &&
      eventPriceNum > 0 &&
      (!hasDbTiers || !selectedTier?.id)
    ) {
      showToast(
        "error",
        "Tickets unavailable",
        !hasDbTiers
          ? "This event has no ticket tiers configured yet."
          : "Pick a ticket tier first.",
      );
      return;
    }

    // GUARD: organizer set a price but never enabled ticketing/created tiers.
    // The legacy RSVP path would silently issue a free ticket — also a real
    // revenue bug. NOLA Red Dress Run (event 44) hit this in production:
    // price="30", ticketing_enabled=false, no tier rows.
    if (!eventData.ticketingEnabled && eventPriceNum > 0) {
      showToast(
        "error",
        "Tickets unavailable",
        "Ticket sales aren't open for this event yet.",
      );
      return;
    }

    if (eventData.ticketingEnabled && hasDbTiers && selectedTier?.id) {
      // Billable action — never fire while confirmed offline. The
      // PaymentSheet would open, the card confirm would fail, and the
      // user would be left wondering if they were charged.
      if (
        ensureOnlineOrToast(
          "Reconnect to finish your ticket purchase.",
          "No connection",
        )
      ) {
        return;
      }
      await handleNativeTicketCheckout();
      return;
    }

    // ── Legacy RSVP path (ticketing OFF) ──
    toggleRsvp(eventId);

    // Optimistically update local attendee count + RSVP status
    queryClient.setQueryData(eventKeys.detail(eventId), (old: any) =>
      old
        ? {
            ...old,
            attendees: (old.attendees || 0) + 1,
            rsvpCount: (old.rsvpCount || 0) + 1,
            userRsvpStatus: "going",
          }
        : old,
    );
    queryClient.setQueriesData({ queryKey: eventKeys.all }, (old: any) => {
      if (!Array.isArray(old)) return old;
      return old.map((e: any) =>
        String(e.id) === String(eventId)
          ? {
              ...e,
              attendees: (e.attendees || 0) + 1,
              totalAttendees: (e.totalAttendees || 0) + 1,
            }
          : e,
      );
    });

    // Persist RSVP to database (increments total_attendees via RPC)
    eventsApi.rsvpEvent(eventId, "going").catch((err) => {
      console.error("[EventDetail] rsvpEvent error:", err);
    });

    // Invalidate event queries so lists refresh
    queryClient.invalidateQueries({ queryKey: eventKeys.all });

    // Ask the server to issue a ticket with a crypto-random token.
    const resolvedAuthId =
      (await getCurrentUserAuthId()) || user?.authId || user?.id || "";
    const rsvpTicket = await ticketsApi.issueRsvpTicket({
      eventId,
      userId: resolvedAuthId,
    });

    /**
     * An RSVP and an issued credential are two different facts, and this is
     * the seam where they used to be conflated.
     *
     * The old code wrote a local ticket whenever issuance returned nothing:
     * `id: \`tkt_${Date.now()}\``, `qrToken: btoa(JSON.stringify({eid, uid}))`,
     * `status: "valid"`. That record then fed the pass screen's placeholder and
     * the My Tickets merge, so a manufactured code rendered as a valid pass and
     * failed at the door. A credential comes from the server or it does not
     * exist yet; the poll on the tickets query picks the real one up.
     */
    queryClient.invalidateQueries({ queryKey: qk.tickets.mine(viewerId) });
    queryClient.invalidateQueries({
      queryKey: qk.tickets.forEvent(viewerId, eventId),
    });

    if (rsvpTicket?.id && rsvpTicket?.qr_token) {
      showToast("success", "You're in", `See you at ${eventData.title}`);
    } else {
      showToast(
        "info",
        "You're in",
        "Your pass is being issued — it will appear in My Tickets shortly.",
      );
    }
  }, [
    eventId,
    eventData,
    selectedTier,
    user?.id,
    nativeCheckoutKey,
    handleNativeTicketCheckout,
    purchaseDisabledReason,
    selectedDbTier,
    selectedAllowance,
    ticketQty,
    verificationStatus,
    setVerifyOpen,
    toggleRsvp,
    showToast,
    queryClient,
    viewerId,
  ]);

  const handleViewTicket = useCallback(() => {
    // Prefetch the account's library so the pass screen can resolve which
    // credential this event's link means without a cold round trip.
    queryClient.prefetchQuery({
      queryKey: qk.tickets.mine(viewerId),
      queryFn: () => ticketsApi.getMyTickets(),
    });
    router.push(`/(protected)/ticket/${eventId}` as any);
  }, [eventId, queryClient, router, viewerId]);

  /**
   * Scanner access from the server's role ladder, not ownership.
   *
   * The organizer block below is gated on `isHost`, which hides the Scanner
   * button from every `scanner`-role co-organizer — the exact people the role
   * exists for. A hired door person is not the host and never will be, so on
   * their phone the scanner was unreachable from the UI entirely.
   */
  const { role: doorRole } = useEventRole(eventId);
  const mayScanTickets = canScanTickets(doorRole);
  const mayEditEvent = canEditEvent(doorRole);

  const isHost = useMemo(() => {
    if (!user?.id || !eventData?.host?.id) return false;
    const hostId = String(eventData.host.id);
    // Compare against all possible user ID formats
    if (String(user.id) === hostId) return true;
    const intId = getCurrentUserIdSync();
    if (intId != null && String(intId) === hostId) return true;
    // Also check auth_id (host_id in DB is auth_id text)
    const authId = (user as any)?.authId || (user as any)?.auth_id;
    if (authId && String(authId) === hostId) return true;
    return false;
  }, [user?.id, eventData?.host?.id]);

  // Event Lynk waiting room. Host = owner or accepted admin/editor
  // co-organizer, the server's rule; the server re-checks on every call.
  const mayHostLynk = canHostEventLynk(doorRole) || isHost;
  const lynkHost = useEventLynkHost(
    Number(eventId),
    mayHostLynk && !!(eventData as any)?.lynkRoomId,
  );

  const lynkEntry = useEventLynkEntry({
    eventId, roomId: eventData?.lynkRoomId, viewerId: user?.id, mayHost: mayHostLynk,
    start: lynkHost.start,
    navigate: (roomId) => router.push(`/(protected)/sneaky-lynk/room/${roomId}` as any),
    onError: (message) => showToast("error", "Couldn't open the Lynk", message),
  });
  const openEventLynk = lynkEntry.open;

  // A ticketed Sneaky Lynk event: the ticket is the pass, so the card shows the
  // guest their ticket, the start and whether the room is live. Every other
  // event keeps the card it had.
  const lynkTicketedEvent = !!eventData?.lynkRoomId && isSneakyLynkEvent(eventData) && eventData.ticketingEnabled === true;
  const lynkGuestCard = lynkTicketedEvent && !mayHostLynk;
  const lynkStartsAt: string | null = eventData?.fullDate || null;
  const lynkLive = useEventLynkLive(eventData?.lynkRoomId, {
    enabled: lynkGuestCard && eventData?.status !== "cancelled" && !eventEnded(eventData),
    startsAt: lynkStartsAt,
  });
  // Server lifecycle for whoever holds a seat: a ticket holder or the host.
  const lynkStatus = useEventLynkStatus(String(eventId), {
    enabled: lynkTicketedEvent && (mayHostLynk || hasAdmissionTicket) && eventData?.status !== "cancelled",
    startsAt: lynkStartsAt,
  });
  const lynkOpensAt = lynkStatus?.opensAt ?? eventLynkOpensAt(lynkStartsAt);
  // Price and seats for the buy card, from the live catalog only.
  const lynkAdmission = useMemo(() => {
    if (!lynkGuestCard || liveTicketTypes.length === 0) return null;
    return eventLynkAdmission(filterBuyerVisibleTiers(liveTicketTypes, undefined, saleNow).visible
      .filter((t) => (t.category ?? "admission") === "admission" && !(t.sale_end && Date.parse(t.sale_end) < saleNow))
      .map((t) => ({ priceCents: tierDisplayPriceCents(t, undefined, saleNow), available: tierAvailable(t) })));
  }, [lynkGuestCard, liveTicketTypes, saleNow]);

  // ── WS-9 safe destructive flows ──────────────────────────────────
  // Cancel (auto-refund) / Postpone (reversible, no refunds) / Delete
  // (blocked while paid tickets exist) each get their own confirmed
  // path. Server: event-cancel + event-postpone edge fns.

  const handleCancelEvent = useCallback(() => {
    Alert.alert(
      "Cancel Event",
      "Any paid orders are automatically refunded (whole payment, including fees). Free RSVPs have no charge to refund. Every attendee is notified. Guest buyers get an email. This can't be undone.",
      [
        { text: "Keep Event", style: "cancel" },
        {
          text: "Cancel event",
          style: "destructive",
          onPress: async () => {
            try {
              const result = await eventsApi.cancelEventWithRefunds(eventId);

              // Keep the row visible in every list with a
              // status='cancelled' label so ticket holders see the
              // cancellation in context (instead of the event quietly
              // disappearing from their feed).
              propagateEntity(queryClient, "event", eventId, {
                status: "cancelled",
                cancelled_at: new Date().toISOString(),
              });
              queryClient.invalidateQueries({ queryKey: eventKeys.all });

              const refundLine =
                result.refundsIssued > 0
                  ? `${result.refundsIssued} refund${result.refundsIssued === 1 ? "" : "s"} issued.`
                  : "";
              const failedLine =
                result.refundsFailed > 0
                  ? ` ${result.refundsFailed} refund${result.refundsFailed === 1 ? "" : "s"} couldn't be processed — re-run Cancel or check the host dashboard.`
                  : "";
              showToast(
                result.refundsFailed > 0 ? "warning" : "success",
                "Event cancelled",
                `${refundLine}${failedLine}`.trim() || "Done.",
              );
              router.back();
            } catch (err: any) {
              console.error("[EventDetail] Cancel error:", err);
              showToast(
                "error",
                "Couldn't cancel",
                err?.message || "Try again in a moment.",
              );
            }
          },
        },
      ],
    );
  }, [eventId, queryClient, showToast, router]);

  const handlePostponeEvent = useCallback(() => {
    Alert.alert(
      "Postpone Event",
      "Attendees are notified that the event is postponed. Tickets remain valid — no refunds are issued. You can resume the event any time.",
      [
        { text: "Not Now", style: "cancel" },
        {
          text: "Postpone",
          style: "destructive",
          onPress: async () => {
            try {
              await eventsApi.postponeEvent(eventId);
              propagateEntity(queryClient, "event", eventId, {
                status: "postponed",
              });
              queryClient.invalidateQueries({ queryKey: eventKeys.all });
              showToast(
                "success",
                "Event postponed",
                "Attendees have been notified. Tickets remain valid.",
              );
            } catch (err: any) {
              console.error("[EventDetail] Postpone error:", err);
              showToast(
                "error",
                "Couldn't postpone",
                err?.message || "Try again in a moment.",
              );
            }
          },
        },
      ],
    );
  }, [eventId, queryClient, showToast]);

  const handleResumeEvent = useCallback(() => {
    Alert.alert(
      "Resume Event",
      "The event goes back to active and attendees are notified their tickets are valid as issued.",
      [
        { text: "Not Now", style: "cancel" },
        {
          text: "Resume",
          onPress: async () => {
            try {
              await eventsApi.resumeEvent(eventId);
              propagateEntity(queryClient, "event", eventId, {
                status: "active",
              });
              queryClient.invalidateQueries({ queryKey: eventKeys.all });
              showToast("success", "Event resumed", "You're back on.");
            } catch (err: any) {
              console.error("[EventDetail] Resume error:", err);
              showToast(
                "error",
                "Couldn't resume",
                err?.message || "Try again in a moment.",
              );
            }
          },
        },
      ],
    );
  }, [eventId, queryClient, showToast]);

  const handleDeleteEvent = useCallback(() => {
    if (deleteEventMutation.isPending) return;
    Alert.alert(
      "Delete Event",
      "This permanently removes the event. Events with paid tickets can't be deleted — cancel instead, which refunds every attendee.",
      [
        { text: "Keep Event", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteEventMutation.mutateAsync(eventId);
              showToast("success", "Event deleted", "");
              router.back();
            } catch (err: any) {
              // Server 409 guard: paid/active tickets exist. Route the
              // host to the safe path instead of a dead end.
              const msg = String(err?.message || "");
              if (/ticket/i.test(msg)) {
                Alert.alert(
                  "Can't Delete — Tickets Sold",
                  "This event has active tickets. Cancel the event instead — every paid order is refunded and attendees are notified.",
                  [
                    { text: "Keep Event", style: "cancel" },
                    {
                      text: "Cancel & Refund…",
                      style: "destructive",
                      onPress: () => handleCancelEvent(),
                    },
                  ],
                );
                return;
              }
              console.error("[EventDetail] Delete error:", err);
              showToast(
                "error",
                "Couldn't delete",
                msg || "Try again in a moment.",
              );
            }
          },
        },
      ],
    );
  }, [eventId, deleteEventMutation, showToast, router, handleCancelEvent]);

  const handleDuplicateEvent = useCallback(() => {
    if (!eventData) return;
    // Prefill the create-event flow through the store's public setters
    // (never editing the store file). Tier/add-on duplication is left
    // to the host in the create flow — tier rows carry server ids that
    // must not be cloned.
    const store = useCreateEventStore.getState();
    store.resetDraft();
    store.setTitle(eventData.title || "");
    store.setDescription(eventData.description || "");
    store.setLocation(eventData.location || "");
    if (eventData.locationName || eventData.location) {
      store.setLocationData({
        name: eventData.locationName || eventData.location || "",
        latitude: eventData.locationLat,
        longitude: eventData.locationLng,
        address: (eventData as any).locationAddress,
      });
    }
    store.setIsOnline(eventData.locationType === "virtual");
    const galleryUrls = (eventData.images || [])
      .map((img) => img?.url)
      .filter((u): u is string => typeof u === "string" && u.length > 0);
    store.setEventImages(galleryUrls);
    if (eventData.flyerVideoUrl) {
      store.setFlyerImage(eventData.flyerVideoUrl);
      store.setFlyerMediaType("video");
      store.setFlyerFallbackImage(eventData.flyerImageUrl || eventData.image || null);
    } else if (eventData.flyerImageUrl || eventData.image) {
      store.setFlyerImage(eventData.flyerImageUrl || eventData.image);
      store.setFlyerMediaType("image");
    }
    // Only carry a date that's still in the future — a duplicated past
    // event must not default to a date that can't be booked.
    const srcDate = eventData.date ? new Date(eventData.date) : null;
    if (srcDate && srcDate.getTime() > Date.now()) {
      // The create store holds the wall clock; reopen it in the source
      // event's zone so a 9 PM Pacific event copies as 9 PM Pacific.
      const srcTz =
        normalizeTimeZone((eventData as any).event_tz) ?? deviceTimeZone();
      store.setEventTz(srcTz);
      store.setEventDate(zonedIsoToLocalIso(srcDate.toISOString(), srcTz));
      if (eventData.endDate) {
        store.setEndDate(zonedIsoToLocalIso(eventData.endDate, srcTz) || null);
      }
    }
    if (eventData.maxAttendees) {
      store.setMaxAttendees(String(eventData.maxAttendees));
    }
    if (eventData.visibility) store.setVisibility(eventData.visibility);
    if (eventData.ageRestriction) {
      store.setAgeRestriction(eventData.ageRestriction);
    }
    store.setIsNsfw(!!eventData.nsfw);
    store.setTicketingEnabled(!!eventData.ticketingEnabled);
    store.setDressCode(eventData.dressCode || "");
    store.setDoorPolicy(eventData.doorPolicy || "");
    store.setLineup(eventData.lineup || []);
    store.setPerks(eventData.perks || []);
    store.setCurrentStep(0);

    router.push("/(protected)/events/create" as any);
  }, [eventData, router]);

  const handleShare = useCallback(async () => {
    // Decided at tap time, not from the menu label: a scheduled event can go
    // public while the screen stays open. Private events share through
    // invites; hidden and not-yet-public events explain why the link would
    // not open instead of handing out one that lands on Not found.
    const decision = eventShareDecision(eventData, {
      isHost,
      canEdit: mayEditEvent,
    });
    if (decision.kind === "invite") {
      setShowShareSheet(true);
      return;
    }
    if (decision.notice) {
      showToast("info", decision.notice.title, decision.notice.message);
      return;
    }
    try {
      // visibility + shareSlug decide the URL: a link_only event is shared by
      // its random token, because after 20260917100000 that token is the only
      // thing that opens it.
      await shareEvent(eventId, eventData?.title || "Event", {
        visibility: eventData?.visibility,
        shareSlug: eventData?.shareSlug,
      });
      showToast("success", "Link Shared", "Event link has been shared!");
    } catch (error) {
      console.error("[EventDetail] Share error:", error);
      showToast("error", "Share Failed", "Unable to share event link.");
    }
  }, [eventId, eventData, showToast, setShowShareSheet, isHost, mayEditEvent]);
  const shareDecision = eventShareDecision(eventData, {
    isHost,
    canEdit: mayEditEvent,
  });

  const handleAddToCalendar = useCallback(async () => {
    if (!eventData) return;
    const result = await addEventToCalendar({
      eventId,
      title: eventData.title || "Event",
      startsAt: eventData.fullDate || eventData.date,
      endsAt: eventData.endDate,
      location: eventData.location || eventData.locationName || (isSneakyLynkEvent(eventData) ? "Sneaky Lynk" : null),
      notes: eventData.description || undefined,
    });
    if (result.success) {
      showToast("success", result.alreadyAdded ? "Already in your calendar" : "Added to your calendar",
        result.alreadyAdded ? `${eventData.title} is already in your calendar.` : `${eventData.title} is in your calendar.`);
    } else if (result.error !== "permission_denied") {
      showToast("error", "Couldn’t add to calendar",
        result.error === "calendar_not_available" ? "Calendar isn’t available in this version of the app." : "Try again in a moment.");
    }
  }, [eventData, eventId, showToast]);

  // Toggle sale-open notification subscription. Flip local store first
  // for snappy UX, then sync to the backend so the cron dispatcher
  // (notify-sale-open) can deliver an Expo push at sale_start. Rolls
  // back local state if the backend call fails so the on-device truth
  // never disagrees with what the server will actually deliver on.
  const handleToggleSaleNotify = useCallback(async () => {
    if (!eventData) return;
    const nowSubscribed = toggleSaleSubscription(eventId);
    if (nowSubscribed) {
      showToast(
        "success",
        "Reminder set",
        "We'll notify you the moment tickets go on sale.",
      );
    } else {
      showToast(
        "info",
        "Reminder removed",
        "You won't be notified when sales open.",
      );
    }
    try {
      const { supabase: sb } = await import("@dvnt/app/lib/supabase/client");
      const { getAuthToken } = await import("@dvnt/app/lib/auth-client");
      const token = await getAuthToken();
      if (!token) return; // local-only is fine if signed out
      const { error } = await sb.functions.invoke("toggle-sale-notify", {
        body: { event_id: Number(eventId), enabled: nowSubscribed },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (error) {
        console.error("[EventDetail] sale-notify sync error:", error);
        toggleSaleSubscription(eventId); // roll back
        showToast(
          "error",
          "Reminder failed",
          "Couldn't save your reminder. Try again.",
        );
      }
    } catch (e) {
      console.error("[EventDetail] sale-notify sync exception:", e);
      toggleSaleSubscription(eventId); // roll back
      showToast(
        "error",
        "Reminder failed",
        "Couldn't save your reminder. Try again.",
      );
    }
  }, [eventData, eventId, toggleSaleSubscription, showToast]);

  // Add the sale-open moment to the user's calendar (a 5-min event so it
  // shows up as a glanceable reminder, not an all-day block).
  const handleAddSaleToCalendar = useCallback(async () => {
    const saleStart = (eventData as any)?.ticketSaleStart;
    if (!saleStart || !eventData) return;
    if (
      !Calendar?.requestCalendarPermissionsAsync ||
      !Calendar?.getCalendarsAsync ||
      !Calendar?.createEventAsync
    ) {
      showToast(
        "error",
        "Calendar Unavailable",
        "Calendar support is not available in this build",
      );
      return;
    }
    try {
      const { status } = await Calendar.requestCalendarPermissionsAsync();
      if (status !== "granted") {
        showToast(
          "error",
          "Permission Denied",
          "Calendar access is required to add reminders",
        );
        return;
      }
      const calendars = await Calendar.getCalendarsAsync(
        Calendar.EntityTypes?.EVENT,
      );
      const cal =
        calendars.find(
          (c: CalendarRecord) =>
            c.allowsModifications && c.source?.name === "iCloud",
        ) ||
        calendars.find((c: CalendarRecord) => c.allowsModifications) ||
        calendars[0];
      if (!cal) {
        showToast("error", "No Calendar", "No writable calendar found");
        return;
      }
      const start = new Date(saleStart);
      const end = new Date(start.getTime() + 5 * 60 * 1000);
      await Calendar.createEventAsync(cal.id, {
        title: `🎟️ Sales open: ${eventData.title || "Event"}`,
        startDate: start,
        endDate: end,
        location: eventData.location || eventData.locationName || "",
        notes: `Ticket sales open for ${eventData.title}.`,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      showToast(
        "success",
        "Saved to Calendar",
        "We'll remind you when sales open.",
      );
    } catch (err) {
      console.error("[EventDetail] Sale-calendar error:", err);
      showToast("error", "Error", "Failed to add sale reminder");
    }
  }, [eventData, showToast]);

  // CRITICAL: ALL hooks must be called before any early returns (React hooks rules)
  // Translation hooks here — cannot be after early returns
  const { i18n } = useTranslation();
  const _targetLang = i18n.language;

  // Title translation
  const {
    displayText: translatedTitle,
    isTranslated: isTitleTranslated,
    translate: translateTitleFn,
    showOriginal: showOriginalTitle,
    isCapable: isTranslationCapable,
  } = useContentTranslation(
    `event-${eventId}-title`,
    safeEvent?.title || "",
    _targetLang,
  );

  // Description translation
  const {
    displayText: translatedDescription,
    isTranslated: isDescriptionTranslated,
    translate: translateDescriptionFn,
    showOriginal: showOriginalDescription,
  } = useContentTranslation(
    `event-${eventId}-description`,
    safeEvent?.description || "",
    _targetLang,
  );

  // Lineup translation — normalize array or string to plain text
  const lineupText = Array.isArray(safeEvent?.lineup)
    ? (safeEvent!.lineup as string[]).join("\n")
    : typeof safeEvent?.lineup === "string"
      ? safeEvent.lineup
      : "";
  const {
    displayText: translatedLineup,
    isTranslated: isLineupTranslated,
    translate: translateLineupFn,
    showOriginal: showOriginalLineup,
  } = useContentTranslation(`event-${eventId}-lineup`, lineupText, _targetLang);

  // Dress code translation
  const {
    displayText: translatedDressCode,
    isTranslated: isDressCodeTranslated,
    translate: translateDressCodeFn,
    showOriginal: showOriginalDressCode,
  } = useContentTranslation(
    `event-${eventId}-dressCode`,
    safeEvent?.dressCode || "",
    _targetLang,
  );

  // Door policy translation
  const {
    displayText: translatedDoorPolicy,
    isTranslated: isDoorPolicyTranslated,
    translate: translateDoorPolicyFn,
    showOriginal: showOriginalDoorPolicy,
  } = useContentTranslation(
    `event-${eventId}-doorPolicy`,
    safeEvent?.doorPolicy || "",
    _targetLang,
  );

  // Combined: translate all authored text fields together
  const isEventTranslated =
    isDescriptionTranslated ||
    isTitleTranslated ||
    isLineupTranslated ||
    isDressCodeTranslated ||
    isDoorPolicyTranslated;

  const handleTranslateEvent = useCallback(async () => {
    // Use void-casting to satisfy Promise<void>[] typing
    const jobs: Promise<unknown>[] = [
      translateDescriptionFn().catch(() => {}),
      translateTitleFn().catch(() => {}),
    ];
    if (lineupText) jobs.push(translateLineupFn().catch(() => {}));
    if (safeEvent?.dressCode) jobs.push(translateDressCodeFn().catch(() => {}));
    if (safeEvent?.doorPolicy)
      jobs.push(translateDoorPolicyFn().catch(() => {}));
    await Promise.all(jobs);
  }, [
    translateDescriptionFn,
    translateTitleFn,
    translateLineupFn,
    translateDressCodeFn,
    translateDoorPolicyFn,
    lineupText,
    safeEvent?.dressCode,
    safeEvent?.doorPolicy,
  ]);

  const showOriginalEvent = useCallback(() => {
    showOriginalDescription();
    showOriginalTitle();
    showOriginalLineup();
    showOriginalDressCode();
    showOriginalDoorPolicy();
  }, [
    showOriginalDescription,
    showOriginalTitle,
    showOriginalLineup,
    showOriginalDressCode,
    showOriginalDoorPolicy,
  ]);

  // Show translate button when native capability confirmed AND any authored field is foreign
  const showTranslateButton =
    shouldShowTranslateButton(safeEvent?.description || "", _targetLang) ||
    shouldShowTranslateButton(safeEvent?.title || "", _targetLang) ||
    shouldShowTranslateButton(lineupText, _targetLang) ||
    shouldShowTranslateButton(safeEvent?.dressCode || "", _targetLang) ||
    shouldShowTranslateButton(safeEvent?.doorPolicy || "", _targetLang);

  // End-aware: no end_date → assumed start+6h run (event-time.ts), not the
  // old viewer-local end-of-day check that marked live events "past".
  const isPast = useMemo(() => {
    if (!eventData) return false;
    try {
      return eventEnded(eventData);
    } catch {
      return false;
    }
  }, [eventData]);

  // Server flips events.status to "cancelled" via the cancel-event edge
  // function (refunds + push notifications already handled there). All
  // ticket-purchase paths must be suppressed when the event is cancelled.
  const isCancelled = useMemo(
    () => (eventData as any)?.status === "cancelled",
    [eventData],
  );

  // Rating eligibility: event ended + user has ticket/RSVP + not the host
  const isHostUser = isHost;

  const canRate = useMemo(() => {
    if (!isPast) return false;
    if (!hasTicket) return false;
    if (isHostUser) return false;
    return true;
  }, [isPast, hasTicket, isHostUser]);

  const ratingIneligibleReason = useMemo(() => {
    if (isHostUser) return "Hosts cannot rate their own event";
    if (!isPast) return "Ratings unlock after the event ends";
    if (!hasTicket) return "Only verified attendees can rate";
    return "";
  }, [isPast, hasTicket, isHostUser]);

  const event = safeEvent;

  /**
   * What the hero chip says about price. `unknown` renders nothing rather than
   * guessing — a chip that is wrong while loading is worse than no chip.
   */
  const heroPrice = useMemo<
    { kind: "free" } | { kind: "from"; label: string } | { kind: "unknown" }
  >(() => {
    const visibleLivePrices = filterBuyerVisibleTiers(liveTicketTypes, undefined, saleNow).visible
      .map((t) => t.price_cents || 0);
    const cents = visibleLivePrices.length
      ? visibleLivePrices
      : ticketTiers.length
        ? ticketTiers.map((t) => Math.round((t.price || 0) * 100))
        : null;

    if (cents && cents.length) {
      const paid = cents.filter((value) => value > 0);
      if (paid.length > 0) {
        return {
          kind: "from",
          label: `From ${formatCents(Math.min(...paid))}`,
        };
      }
      return { kind: "free" };
    }
    if (isLoading) return { kind: "unknown" };
    if (event?.price === 0) return { kind: "free" };
    if (typeof event?.price === "number" && event.price > 0) {
      return {
        kind: "from",
        label: `From ${formatCents(Math.round(event.price * 100))}`,
      };
    }
    return { kind: "unknown" };
  }, [liveTicketTypes, ticketTiers, isLoading, event?.price, saleNow]);

  // Gallery cells follow the window, not the width the app launched with.
  // MUST stay above the loading/error guards below: it used to sit after them,
  // so the skeleton render called one fewer hook than the loaded render and
  // React threw "Rendered more hooks than during the previous render" the
  // moment the event data arrived.
  const { width: liveScreenWidth } = useWindowDimensions();

  // ── Loading state ───────────────────────────────────────────────────
  // Show skeleton while: params not ready, query disabled/pending, or actively fetching
  if (!eventId || isPending || isLoading) {
    return <EventDetailSkeleton />;
  }

  // ── Error state ─────────────────────────────────────────────────────
  if (hasError || !eventData) {
    return (
      <View style={s.errorContainer}>
        <StatusBar barStyle="light-content" />
        <Text style={s.errorEmoji}>🔒</Text>
        <Text style={s.errorTitle}>Event Unavailable</Text>
        <Text style={s.errorSubtitle}>
          This event may be private, require an invite, or no longer exist.
        </Text>
        <Pressable onPress={() => fetchEvent()} style={s.retryButton}>
          <Text style={s.retryText}>Try Again</Text>
        </Pressable>
        <Pressable onPress={() => router.back()} style={s.backLink}>
          <Text style={s.backLinkText}>Go Back</Text>
        </Pressable>
      </View>
    );
  }

  // Two-up off the CONTENT column, not the window. `s.root` caps this screen at
  // CONTENT_MAX_WIDTH, so dividing the 1024pt window gave two 488pt cells that
  // could not both fit in a 768pt column — they wrapped to one photo per row.
  const imageCellSize =
    (Math.min(liveScreenWidth, CONTENT_MAX_WIDTH) - 40 - 8) / 2;
  const host = event.host;

  // CRITICAL: event.date is the day number ("22"), event.fullDate is the ISO string
  const isoDate = event.fullDate || event.date;
  // Day and time in the venue's zone with its abbreviation ("8:00 PM PDT"),
  // the same rule web detail uses. No recorded zone: viewer's zone, no label.
  const zoneFields = {
    event_tz: (event as any).event_tz,
    isOnline: (event as any).isOnline,
  };
  const dateStr = formatEventDay(isoDate, zoneFields).toUpperCase();
  const timeStr = formatEventClock(isoDate, zoneFields);

  // ── Render ──────────────────────────────────────────────────────────
  return (
    <View style={s.screen}>
      <StatusBar barStyle="light-content" />

      {/* Capped reading column. The header below is deliberately OUTSIDE it. */}
      <View style={s.root}>
      <Animated.ScrollView
        ref={detailsScrollRef}
        onContentSizeChange={scrollToRequestedSection}
        style={s.scroll}
        showsVerticalScrollIndicator={false}
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        // Required by the App Store zoom: without it iOS insets the scroll for
        // the nav bar, so the hero does NOT sit under the transparent header —
        // the content shifts by the header's height as the transition lands and
        // again on the way back, which is the jump on both directions.
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingBottom: 120 }}
      >
        {/* ── 1. HERO SECTION ──────────────────────────────────── */}
        <View style={s.heroWrapper}>
          {/* Parallax hero image — branded gradient fallback when the
              event hasn't been given a cover image yet. Without this
              the hero is just black behind the existing overlay
              gradient, which makes the screen look unfinished. */}
          {/* ZoomTarget marks the rect the feed card flies into. Without it
              the card expands into the whole screen instead of the hero
              landing in place. */}
          <ZoomTarget>
          <View style={s.heroImageContainer}>
            <Animated.View style={[s.heroImageContainer, !eventData.flyerVideoUrl && heroParallaxStyle]}>
              {/* Video flyer is the preferred hero medium when the organizer
                  uploaded one — it's the headline asset they crafted for the
                  event. Falls back to the static cover image, then to a brand
                  gradient placeholder. */}
              {eventData.flyerVideoUrl ? (
                <DVNTAnimatedVideoView
                  uri={eventData.flyerVideoUrl}
                  width="100%"
                  height="100%"
                  style={{ width: "100%", height: "100%" }}
                  contentFit="contain"
                  muted
                />
              ) : event.image ? (
                <Image
                  source={{ uri: event.image }}
                  style={s.heroImage}
                  contentFit="cover"
                  transition={200}
                  cachePolicy="memory-disk"
                />
              ) : (
                <LinearGradient
                  colors={[
                    tokenAlpha(palette.violet, 0.6),
                    "rgba(255,91,252,0.25)",
                    tokenAlpha(semantic.info, 0.15),
                  ]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={s.heroImage}
                />
              )}
            </Animated.View>
          </View>
          </ZoomTarget>

          {/* Dark gradient overlay */}
          <LinearGradient
            colors={[
              "rgba(52,162,223,0.25)",
              "transparent",
              tokenAlpha(palette.violet, 0.35),
              "#000",
            ]}
            locations={[0, 0.25, 0.7, 1]}
            style={s.heroGradient}
          />

          {/* Floating chips */}
          <View style={s.heroChips}>
            {/* The price, or nothing.
                This chip used to read the literal string "VIP" for anything
                that was not entirely free — so an event selling one $20
                General Admission tier announced itself as VIP, and while the
                tiers were still loading the `!isLoading` term made the
                condition false and EVERY event showed VIP, free ones included.
                A price is a fact; a tier name we invented is not. */}
            {heroPrice.kind === "free" ? (
              <View style={[s.chip, s.chipFree]}>
                <Text style={s.chipFreeText}>FREE</Text>
              </View>
            ) : heroPrice.kind === "from" ? (
              <View style={[s.chip, s.chipVip]}>
                <Text style={s.chipVipText}>{heroPrice.label}</Text>
              </View>
            ) : null}
            <View style={s.chip}>
              <Text style={s.chipText}>{dateStr}</Text>
            </View>
            {timeStr ? (
              <View style={s.chip}>
                <Text style={s.chipText}>{timeStr}</Text>
              </View>
            ) : null}
          </View>

          {/* Countdown */}
          <View style={s.heroCountdown}>
            <CountdownTimer
              targetDate={event.fullDate || event.date}
              endDate={event.endDate}
            />
          </View>
        </View>

        {/* ── 2. CORE INFO BLOCK ───────────────────────────────── */}
        <View key={eventId} style={s.content} onLayout={(event) => {
          if (sectionLayout.current.eventId !== eventId) return;
          sectionLayout.current.contentY = event.nativeEvent.layout.y;
          scrollToRequestedSection();
        }}>
          {/* Identity first. The title used to be the SEVENTH element on
              this screen — below the hero, a cancellation banner, a sale
              card, the tier selector, a promo-code field and an "Upgrade
              Your Ticket" upsell that named the tier you already held. An
              attendee's first read of an event was a commercial prompt. */}
          <View>
            <Text style={s.eventTitle}>{translatedTitle || event.title}</Text>

            {/* Translate button — adjacent to title, only when foreign text detected */}
            {showTranslateButton && (
              <View style={{ marginTop: 8, marginBottom: 4 }}>
                <TranslateButton
                  onTranslate={handleTranslateEvent}
                  isTranslated={isEventTranslated}
                  onToggleOriginal={showOriginalEvent}
                  size="md"
                  showLabel
                />
              </View>
            )}

            {/* Host */}
            <Pressable style={s.hostRow}>
              <Image
                source={{
                  uri: host?.avatar || "",
                }}
                style={s.hostAvatar}
              />
              <Text style={s.hostName}>
                {host?.name || host?.username || "Organizer"}
              </Text>
              {host?.verified && <BadgeCheck size={16} color="#34A2DF" />}
            </Pressable>
          </View>

          {/* Host-only: the event is hidden, or not public until publish_at.
              Nobody else can open it, so nobody else needs telling. */}
          {isHost && publicationBadge(eventData as any) ? (
            <View style={s.section}>
              <View
                accessibilityRole="text"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  alignSelf: "flex-start",
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: "rgba(192,132,252,0.12)",
                  borderWidth: 1,
                  borderColor: "rgba(192,132,252,0.4)",
                }}
              >
                <EyeOff size={14} color={semantic.accent} />
                <Text style={{ color: semantic.accent, fontSize: 13, fontWeight: "600" }}>
                  {publicationBadge(eventData as any)}
                </Text>
              </View>
            </View>
          ) : null}

          {/* ── CANCELLED — premium full-bleed banner that replaces
                 the entire ticketing surface. The cancel-event edge
                 function already refunded buyers + sent push notifs;
                 this is the visible takeover for the detail screen. */}
          {isCancelled && (
            <View style={s.section}>
              <LinearGradient
                colors={["rgba(239,68,68,0.18)", "rgba(239,68,68,0.06)"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  borderRadius: 20,
                  padding: 20,
                  borderWidth: 1,
                  borderColor: "rgba(239,68,68,0.45)",
                  gap: 10,
                }}
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: "rgba(239,68,68,0.25)",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Trash2 size={18} color={semantic.danger} />
                  </View>
                  <Text
                    style={{
                      color: semantic.text,
                      fontSize: 20,
                      fontFamily: "InterBold",
                      letterSpacing: 0.2,
                    }}
                  >
                    Event Cancelled
                  </Text>
                </View>
                <Text
                  style={{
                    color: "rgba(255,255,255,0.78)",
                    fontSize: 14,
                    lineHeight: 20,
                  }}
                >
                  {hasTicket
                    ? "The organizer cancelled this event. A refund has been issued to your original payment method — it can take up to 10 business days to appear."
                    : "The organizer cancelled this event. Tickets are no longer available."}
                </Text>
              </LinearGradient>
            </View>
          )}

          {/* ── TICKETS NOT YET ON SALE — premium "Sale Starts" card ──
              Shows only for PAID events without tier rows. FREE events
              (price=0) use the normal RSVP CTA instead — gating a free
              RSVP behind tier setup was the polish issue Micah hit on
              NYC "Euphoria". Hidden once the viewer holds a ticket —
              "Tickets coming soon" above their own ticket reads as a bug. */}
          {!isCancelled &&
            !myTicketData &&
            ticketTiers.length === 0 &&
            (Number((eventData as any).price) || 0) > 0 && (
            <TicketsOpeningSoonCard
              saleStart={(eventData as any).ticketSaleStart || null}
              notifyEnabled={notifyOnSaleOpen}
              onToggleNotify={handleToggleSaleNotify}
              onAddToCalendar={
                (eventData as any).ticketSaleStart
                  ? handleAddSaleToCalendar
                  : undefined
              }
            />
          )}
          {/* ── TICKET TIERS — hidden once cancelled ───────────── */}
          {!isCancelled && ticketTiers.length > 0 && (
            <View style={s.section}>
              <Text style={s.sectionTitle}>Select Your Tier</Text>
              <LegendList
                data={ticketTiers}
                horizontal
                showsHorizontalScrollIndicator={false}
                keyExtractor={(item) => item.id}
                contentContainerStyle={s.tierList}
                estimatedItemSize={200}
                renderItem={({ item }) => (
                  <TicketTierCard
                    tier={item}
                    isSelected={selectedTier?.id === item.id}
                    onSelect={handleSelectTier}
                  />
                )}
              />

              {/* Promo code input */}
              {selectedTier && selectedTier.price > 0 && (
                <View style={{ marginTop: 12, gap: 8 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <TextInput
                      value={promoCode}
                      onChangeText={setPromoCode}
                      placeholder="Promo code"
                      placeholderTextColor="#71717a"
                      autoCapitalize="characters"
                      autoCorrect={false}
                      style={{
                        flex: 1,
                        height: 40,
                        borderRadius: 10,
                        backgroundColor: "rgba(255,255,255,0.06)",
                        borderWidth: 1,
                        borderColor: promoCode.trim()
                          ? `${palette.violet}60`
                          : palette.surface2,
                        paddingHorizontal: 12,
                        color: semantic.text,
                        fontSize: 14,
                        fontFamily: "InterSemiBold",
                        letterSpacing: 1,
                      }}
                    />
                    {promoCode.trim() ? (
                      <Pressable
                        onPress={() => setPromoCode("")}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          borderRadius: 8,
                          backgroundColor: "rgba(255,255,255,0.06)",
                        }}
                      >
                        <Text
                          style={{
                            color: "#a1a1aa",
                            fontSize: 13,
                            fontFamily: "InterSemiBold",
                          }}
                        >
                          Clear
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {promoterRef?.code ? (
                    <View
                      accessibilityRole="text"
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: 12,
                        paddingVertical: 9,
                        borderRadius: 10,
                        backgroundColor: tokenAlpha(palette.violet, 0.12),
                        borderWidth: 1,
                        borderColor: tokenAlpha(palette.violet, 0.35),
                      }}
                    >
                      <Text
                        style={{
                          color: "#d8b4fe",
                          fontSize: 12,
                          fontFamily: "InterSemiBold",
                        }}
                      >
                        Promoter code {promoterRef.code}
                      </Text>
                      <Text
                        style={{
                          color: "#d8b4fe",
                          fontSize: 12,
                          fontFamily: "InterBold",
                        }}
                      >
                        {promoterRef.customerDiscountBps != null
                          ? `${promoterRef.customerDiscountBps / 100}% off · applied`
                          : "Applied at checkout"}
                      </Text>
                    </View>
                  ) : null}
                </View>
              )}

              {/* Signed-in buyer with no phone on file: shown after checkout asks. */}
              {selectedTier ? <CheckoutPhoneField /> : null}
              {purchaseDisabledReason ? <Text style={{ color: "#a1a1aa", marginTop: 8 }}>{purchaseDisabledReason}</Text> : null}

              {/* Quantity selector — shown for all real DB tiers (free and paid).
                  Excluded for the synthetic "free" id which uses the legacy RSVP path. */}
              {selectedTier &&
                selectedTier.id !== "free" &&
                selectedAllowance > 0 && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginTop: 12,
                      paddingHorizontal: 4,
                    }}
                  >
                    <Text
                      style={{ color: palette.textDim, fontSize: 14 }}
                    >
                      Quantity
                    </Text>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 16,
                      }}
                    >
                      <Pressable
                        onPress={() => setTicketQty(ticketQty - 1)}
                        disabled={ticketQty <= 1}
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: 16,
                          backgroundColor:
                            ticketQty <= 1
                              ? "rgba(255,255,255,0.06)"
                              : "rgba(255,255,255,0.12)",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={{
                            color: ticketQty <= 1 ? "#555" : semantic.text,
                            fontSize: 20,
                            lineHeight: 22,
                          }}
                        >
                          −
                        </Text>
                      </Pressable>
                      <Text
                        style={{
                          color: semantic.text,
                          fontSize: 18,
                          fontWeight: "700",
                          minWidth: 24,
                          textAlign: "center",
                        }}
                      >
                        {ticketQty}
                      </Text>
                      <Pressable
                        onPress={() => setTicketQty(Math.min(selectedAllowance, ticketQty + 1))}
                        disabled={ticketQty >= selectedAllowance}
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: 16,
                          backgroundColor:
                            ticketQty >= selectedAllowance
                              ? "rgba(255,255,255,0.06)"
                              : "rgba(255,255,255,0.12)",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={{
                            color:
                              ticketQty >= selectedAllowance
                                ? "#555"
                                : semantic.text,
                            fontSize: 20,
                            lineHeight: 22,
                          }}
                        >
                          +
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}
            </View>
          )}

          {/* ── Upgrade options ────────────────────────────────── */}
          {hasTicket &&
            myTicketData &&
            upgradeOptions.length > 0 &&
            !isPast && (
              <View style={s.section}>
                <Text style={s.sectionTitle}>Upgrade Your Ticket</Text>
                <Text
                  style={[
                    s.sectionSubtitle,
                    { color: "#71717a", marginBottom: 12 },
                  ]}
                >
                  You have:{" "}
                  {myTicketData.ticket_type_name || "General Admission"}
                </Text>
                {upgradeOptions.map((option) => (
                  <View key={option.tier.id} style={{ marginBottom: 10 }}>
                    <UpgradeTierCard
                      option={option}
                      onPress={handleUpgradePress}
                    />
                  </View>
                ))}
              </View>
            )}

          {/* ── 3. GOING — expandable attendees grid ─────────────── */}
          {showGoing ? <View style={s.section}>
            <GoingAccordion
              event={safeEvent}
              eventId={eventId}
              visibility={(eventData as any)?.visibility}
              attendees={realAttendees}
              totalCount={
                typeof event.attendees === "number"
                  ? event.attendees
                  : realAttendees.length || 0
              }
              isLoggedIn={true}
              onAttendeePress={handleAttendeePress}
            />
          </View> : null}

          {/* ── Hosted by — organizer card (posh-style) ──────────── */}
          <OrganizerCard eventId={eventId} />

          {/* ── 3.25 DOOR STAFF — scanner only, for non-host staff ──── */}
          {!isHost && mayScanTickets ? (
            <View style={s.section}>
              <Pressable
                onPress={() =>
                  router.push(`/(protected)/events/${eventId}/scanner` as any)
                }
                style={s.organizerButton}
              >
                <ScanLine size={16} color={semantic.success} />
                <Text style={s.organizerButtonText}>Scan tickets</Text>
              </Pressable>
            </View>
          ) : null}

          {!isHost && mayEditEvent ? (
            <View style={s.section}>
              <Pressable onPress={() => router.push(`/(protected)/events/${eventId}/edit` as any)} style={s.organizerButton}>
                <Pencil size={16} color={semantic.info} />
                <Text style={s.organizerButtonText}>Edit Event</Text>
              </Pressable>
            </View>
          ) : null}

          {/* ── 3.25 HOST ORGANIZER TOOLS ──────────────────────────── */}
          {isHost ? (
            <View style={s.section}>
              <Pressable
                onPress={() =>
                  router.push(`/(protected)/events/${eventId}/edit` as any)
                }
                style={[
                  s.organizerButton,
                  { marginBottom: 10, flexDirection: "row", gap: 6 },
                ]}
              >
                <Pencil size={16} color={semantic.info} />
                <Text style={s.organizerButtonText}>Edit Event</Text>
              </Pressable>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Pressable
                  onPress={() =>
                    router.push(
                      `/(protected)/events/${eventId}/organizer` as any,
                    )
                  }
                  style={[s.organizerButton, { flex: 1 }]}
                >
                  <LayoutDashboard size={16} color={palette.violet} />
                  <Text style={s.organizerButtonText}>Dashboard</Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    router.push(`/(protected)/events/${eventId}/scanner` as any)
                  }
                  style={[s.organizerButton, { flex: 1 }]}
                >
                  <ScanLine size={16} color={semantic.success} />
                  <Text style={s.organizerButtonText}>Scanner</Text>
                </Pressable>
              </View>
              <Pressable
                onPress={() =>
                  usePromotionStore
                    .getState()
                    .openSheet(
                      eventId,
                      eventData?.title || "Event",
                      eventData?.image,
                      eventData?.flyerVideoUrl,
                    )
                }
                style={[
                  s.organizerButton,
                  { marginTop: 8, flexDirection: "row", gap: 6 },
                ]}
              >
                <Zap size={16} color="#f59e0b" />
                <Text style={s.organizerButtonText}>Promote to Spotlight</Text>
              </Pressable>
              <Pressable
                onPress={handleDownloadOffline}
                style={[s.organizerButton, { marginTop: 8 }]}
              >
                <Text style={s.organizerButtonText}>
                  {offlineTokenCount > 0
                    ? `✅ ${offlineTokenCount} tickets cached for offline`
                    : "📲 Download for Offline Check-in"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {/* ── 3.5 WEATHER FORECAST ─────────────────────────────── */}
          {(event.locationLat && event.locationLng) ||
          (event.location && deviceLat && deviceLng) ? (
            <View style={s.section}>
              <WeatherModule
                lat={event.locationLat ?? deviceLat ?? 0}
                lng={event.locationLng ?? deviceLng ?? 0}
                locationName={event.locationName || event.location}
                eventDate={event.fullDate || undefined}
              />
            </View>
          ) : null}

          {/* ── 3.6 EVENT MAP & DIRECTIONS ───────────────────────── */}
          {event.locationLat && event.locationLng && (
            <View style={s.section}>
              <EventMapSection
                location={{
                  placeId: `event_${eventId}`,
                  provider: "google",
                  name:
                    event.locationName || event.location || "Event Location",
                  formattedAddress: event.location || "",
                  latitude: event.locationLat,
                  longitude: event.locationLng,
                }}
                eventTitle={event.title}
                fallbackAddress={event.location}
              />
            </View>
          )}

          {event.lynkRoomId ? (
            <EventLynkCard roomId={event.lynkRoomId} signedIn={!!user?.id}
              mayHost={mayHostLynk} view={lynkHost.view} isLoading={lynkHost.isLoading}
              isError={lynkHost.isError} isLive={lynkHost.isLive} isTerminal={lynkHost.isTerminal}
              isOpening={lynkEntry.isOpening} onOpen={() => void openEventLynk()}
              guest={lynkGuestCard ? {
                hasTicket: hasAdmissionTicket,
                ticketUnknown: !hasAdmissionTicket && (ticketsPending || (ticketsFailed && ticketsFetching)),
                ticketLookupFailed: ticketsFailed,
                startsAt: lynkStartsAt,
                startLabel: lynkStartsAt ? `${formatEventDay(lynkStartsAt, zoneFields)}, ${formatEventClock(lynkStartsAt, zoneFields)}` : null,
                live: lynkLive,
                ended: isPast,
                cancelled: isCancelled,
                hostNoShow: eventData?.hostNoShow === true,
                hostNoShowKind: eventData?.hostNoShowKind ?? null,
                lifecycle: lynkStatus?.state ?? null,
                admission: lynkAdmission,
              } : null}
              schedule={lynkTicketedEvent && mayHostLynk ? {
                startsAt: lynkStartsAt,
                startLabel: lynkStartsAt ? `${formatEventDay(lynkStartsAt, zoneFields)}, ${formatEventClock(lynkStartsAt, zoneFields)}` : null,
                opensAt: lynkOpensAt,
                opensLabel: lynkOpensAt ? formatEventClock(lynkOpensAt, zoneFields) : null,
              } : null}
              onAddToCalendar={lynkTicketedEvent ? () => void handleAddToCalendar() : undefined}
              onBuy={() => void handleGetTickets()}
              onRetry={() => { if (mayHostLynk) void lynkHost.refetch(); else void refetchAdmissionTickets(); }} />
          ) : null}

          {/* ── 4. COLLAPSIBLE EVENT DETAILS ─────────────────────── */}
          <View style={s.collapsibleSection}>
            {event.description ? (
              <CollapsibleRow
                icon="📝"
                title="About"
                content={translatedDescription}
              />
            ) : null}
            {event.lineup && event.lineup.length > 0 ? (
              <CollapsibleRow
                icon="🎧"
                title="Lineup"
                content={isLineupTranslated ? translatedLineup : event.lineup}
              />
            ) : null}
            {event.dressCode ? (
              <CollapsibleRow
                icon="👔"
                title="Dress Code"
                content={
                  isLineupTranslated ? translatedDressCode : event.dressCode
                }
              />
            ) : null}
            {event.doorPolicy ? (
              <CollapsibleRow
                icon="🚪"
                title="Door Policy"
                content={
                  isDoorPolicyTranslated
                    ? translatedDoorPolicy
                    : event.doorPolicy
                }
              />
            ) : null}
            {event.entryWindow ? (
              <CollapsibleRow
                icon="🕘"
                title="Entry Window"
                content={event.entryWindow}
              />
            ) : null}
            {event.perks && event.perks.length > 0 ? (
              <CollapsibleRow
                icon="🍾"
                title="What's Included"
                content={event.perks}
              />
            ) : null}
          </View>

          {/* ── 4b. YOUTUBE VIDEO ──────────────────────────────── */}
          {event.youtubeVideoUrl ? (
            <View style={s.section}>
              <Text style={s.sectionTitle}>Video</Text>
              <YouTubeEmbed url={event.youtubeVideoUrl} height={220} />
            </View>
          ) : null}

          {/* ── 4c. EVENT IMAGES ───────────────────────────────── */}
          {event.images && event.images.length > 0 ? (
            <View style={s.section}>
              <Text style={s.sectionTitle}>Photos</Text>
              <Galeria
                urls={event.images
                  .map((img: any) => (typeof img === "string" ? img : img?.url))
                  .filter(Boolean)}
                theme="dark"
              >
                <View style={s.imageGrid}>
                  {event.images.map((img: any, idx: number) => {
                    const imageUrl = typeof img === "string" ? img : img?.url;
                    if (!imageUrl) return null;
                    return (
                      <Galeria.Image index={idx} key={idx}>
                        <Image
                          source={{ uri: imageUrl }}
                          // Inline override of the StyleSheet size, which is
                          // frozen at the launch width. Same 2-up maths, live.
                          style={[
                            s.imageGridImage,
                            { width: imageCellSize, height: imageCellSize },
                          ]}
                        />
                      </Galeria.Image>
                    );
                  })}
                </View>
              </Galeria>
            </View>
          ) : null}

          {/* ── Who's Over Here (ephemeral event moments) ─────────── */}
          <View style={s.section}>
            <WhoAllOverThere
              eventId={eventId}
              canUpload={isHost || hasAdmissionTicket}
            />
          </View>

          {/* ── Ratings & Reviews ─────────────────────────────────── */}
          <View style={s.section} onLayout={(event) => {
            if (sectionLayout.current.eventId !== eventId) return;
            sectionLayout.current.reviewsY = event.nativeEvent.layout.y;
            scrollToRequestedSection();
          }}>
            <View style={s.sectionHeader}>
              <View style={s.sectionHeaderLeft}>
                <Star size={18} color="#FFD700" />
                <Text style={[s.sectionTitle, { marginBottom: 0 }]}>
                  Ratings & Reviews
                </Text>
              </View>
              {eventData?.averageRating != null &&
                eventData.averageRating > 0 && (
                  <View style={s.ratingBadge}>
                    <StarRatingDisplay
                      rating={eventData.averageRating}
                      starSize={14}
                      color="#FFD700"
                      emptyColor="#333"
                    />
                    <Text style={s.ratingText}>
                      {eventData.averageRating.toFixed(1)}
                    </Text>
                  </View>
                )}
            </View>

            {canRate ? (
              <Pressable
                onPress={() => setShowRatingModal(true)}
                style={s.rateButton}
              >
                <Star size={16} color={palette.magenta} />
                <Text style={s.rateButtonText}>Rate This Event</Text>
              </Pressable>
            ) : (
              <View
                style={[s.rateButton, { opacity: 0.4 }]}
                pointerEvents="none"
              >
                <Star size={16} color="#666" />
                <Text style={[s.rateButtonText, { color: "#666" }]}>
                  {ratingIneligibleReason}
                </Text>
              </View>
            )}

            {isLoadingReviews ? (
              <Text style={s.mutedText}>Loading reviews...</Text>
            ) : reviews.length > 0 ? (
              <View style={{ gap: 10 }}>
                {reviews.length > 3 ? (
                  <Pressable
                    onPress={() =>
                      router.push(
                        `/(protected)/events/${eventId}/reviews` as any,
                      )
                    }
                    hitSlop={8}
                    style={{ alignSelf: "flex-end", paddingVertical: 4 }}
                  >
                    <Text
                      style={{
                        color: palette.magenta,
                        fontSize: 13,
                        fontWeight: "700",
                      }}
                    >
                      See all {reviews.length} reviews →
                    </Text>
                  </Pressable>
                ) : null}
                {reviews.slice(0, 3).map((review: any) => (
                  <View key={review.id} style={s.reviewCard}>
                    <View style={s.reviewHeader}>
                      <Text style={s.reviewAuthor}>
                        {review.username ||
                          review.user?.username ||
                          review.user?.name ||
                          "Anonymous"}
                      </Text>
                      <StarRatingDisplay
                        rating={review.rating || 0}
                        starSize={12}
                        color="#FFD700"
                        emptyColor="#333"
                      />
                    </View>
                    {review.comment && (
                      <Text style={s.reviewComment}>{review.comment}</Text>
                    )}
                  </View>
                ))}
              </View>
            ) : (
              <View
                style={{ alignItems: "center", paddingVertical: 20, gap: 6 }}
              >
                <Star size={28} color="#333" strokeWidth={1.5} />
                <Text style={[s.mutedText, { marginTop: 4 }]}>
                  No ratings yet
                </Text>
                {canRate && (
                  <Text
                    style={{
                      color: palette.magenta,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    Be the first to rate this event
                  </Text>
                )}
              </View>
            )}
          </View>

          {/* ── Comments ──────────────────────────────────────────── */}
          <View style={s.section}>
            <View style={s.sectionHeader}>
              <View style={s.sectionHeaderLeft}>
                <MessageCircle size={18} color="#34A2DF" />
                <Text style={[s.sectionTitle, { marginBottom: 0 }]}>
                  Comments
                </Text>
                {comments.length > 0 && (
                  <Text style={s.commentCount}>({comments.length})</Text>
                )}
              </View>
              {comments.length > 5 && (
                <Pressable
                  onPress={() =>
                    router.push(
                      `/(protected)/events/${eventId}/comments` as any,
                    )
                  }
                  style={s.viewAllButton}
                >
                  <Text style={s.viewAllText}>View All</Text>
                  <ChevronRight size={14} color="#34A2DF" />
                </Pressable>
              )}
            </View>

            {isLoadingComments ? (
              <Text style={s.mutedText}>Loading comments...</Text>
            ) : comments.length > 0 ? (
              <View style={{ gap: 14 }}>
                {comments.slice(0, 5).map((comment: any) => (
                  <View key={comment.id} style={s.commentRow}>
                    <Image
                      source={{
                        uri:
                          comment.user?.avatar ||
                          comment.avatar ||
                          comment.author?.avatar ||
                          "",
                      }}
                      style={s.commentAvatar}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={s.commentAuthor}>
                        {comment.user?.username ||
                          comment.username ||
                          comment.author?.username ||
                          "User"}
                      </Text>
                      <Text style={s.commentContent}>
                        {(comment.content || "")
                          .split(/(@\w+)/g)
                          .map((part: string, i: number) =>
                            part.startsWith("@") ? (
                              <Text
                                key={i}
                                onPress={() =>
                                  router.push(
                                    `/(protected)/profile/${part.slice(1)}` as any,
                                  )
                                }
                                style={{
                                  color: MENTION_COLOR,
                                  fontWeight: "600",
                                }}
                              >
                                {part}
                              </Text>
                            ) : (
                              <Text key={i}>{part}</Text>
                            ),
                          )}
                      </Text>
                      {(comment.created_at || comment.createdAt) && (
                        <Text style={s.commentDate}>
                          {new Date(
                            comment.created_at || comment.createdAt,
                          ).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          })}
                        </Text>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View
                style={{ alignItems: "center", paddingVertical: 20, gap: 6 }}
              >
                <MessageCircle size={28} color="#333" strokeWidth={1.5} />
                <Text style={[s.mutedText, { marginTop: 4 }]}>
                  No comments yet
                </Text>
                <Text
                  style={{ color: "#34A2DF", fontSize: 13, fontWeight: "600" }}
                >
                  Start the conversation
                </Text>
              </View>
            )}

            <Pressable
              onPress={() => {
                screenPrefetch.eventComments(queryClient, eventId);
                router.push(`/(protected)/events/${eventId}/comments` as any);
              }}
              style={s.addCommentButton}
            >
              <MessageCircle size={16} color="#34A2DF" />
              <Text style={s.addCommentText}>Add a Comment</Text>
            </Pressable>
          </View>

          {/* ── Disclaimers — organiser fine print ─────────────────
              The create form has always captured this and the events
              table has a `disclaimers` column, but only web ever showed
              it, so anything a host wrote here was invisible to every
              app user. Last, quiet, and low-contrast: it is fine print,
              not a section competing with the event. */}
          {(event as any).disclaimers ? (
            <View style={s.section}>
              <Text selectable style={s.disclaimersText}>
                {(event as any).disclaimers}
              </Text>
            </View>
          ) : null}
        </View>
      </Animated.ScrollView>
      </View>

      {/* ── Floating Header — full-bleed, so it reaches the screen corners it is
           anchored to. Its INNER row still caps to the content column, so the
           back button stays beside the content rather than at the far edge. */}
      <View
        style={[s.headerContainer, { paddingTop: insets.top }]}
        pointerEvents="box-none"
      >
        <Animated.View
          style={[s.headerBg, headerBgStyle]}
          pointerEvents="none"
        />
        <View style={s.headerInner} pointerEvents="box-none">
          <View style={s.headerSide}>
            <DetailBackButton />
          </View>
          <Animated.Text
            style={[s.headerTitle, headerTitleStyle]}
            numberOfLines={1}
          >
            {event.title}
          </Animated.Text>
          <View style={[s.headerSide, s.headerActions]}>
            {/*
              Header buttons collapsed into a single overflow menu. Heart
              stays inline for one-tap like/unlike since it's the highest-
              frequency action. Everything else (edit/delete/calendar/
              share/send) lives in the EventActionSheet to keep the chrome
              uncluttered.
            */}
            <Pressable accessibilityRole="button" accessibilityLabel={isLiked ? "Unlike event" : "Like event"} onPress={handleToggleLike} hitSlop={12}>
              <DVNTLiquidGlassIconButton size={40}>
                <Heart
                  size={18}
                  color={isLiked ? palette.magenta : semantic.text}
                  fill={isLiked ? palette.magenta : "transparent"}
                />
              </DVNTLiquidGlassIconButton>
            </Pressable>
            <Pressable
              onPress={() => setShowActionSheet(true)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="More options"
            >
              <DVNTLiquidGlassIconButton size={40}>
                <MoreHorizontal size={20} color={semantic.text} />
              </DVNTLiquidGlassIconButton>
            </Pressable>
          </View>
        </View>
      </View>

      {/* ── Sticky CTA ─────────────────────────────────────────── */}
      <StickyCTA
        checkoutState={
          isCheckingOut || isNativeCheckoutLoading
            ? "checking"
            : pendingNativeCheckout
              ? "pending"
              : undefined
        }
        selectedTier={selectedTier}
        hasTicket={hasTicket}
        isPast={isPast}
        ticketQty={ticketQty}
        onGetTickets={handleGetTickets}
        onViewTicket={handleViewTicket}
        onBuyMore={
          selectedDbTier ? handleGetTickets : undefined
        }
        purchaseDisabledReason={purchaseDisabledReason}
        waitlistJoined={waitlistJoined}
        onJoinWaitlist={handleJoinWaitlist}
        onLeaveWaitlist={handleLeaveWaitlist}
        isWaitlistBusy={isWaitlistBusy}
        tiersUnavailable={
          // Show "Sale Starts ..." CTA only for PAID events with no
          // tier rows. FREE events (price=0) always show the RSVP CTA
          // even when ticketing_enabled=true with no tier rows —
          // gating a free RSVP behind tier setup was the polish issue
          // Micah hit on NYC "Euphoria".
          ticketTiers.length === 0 &&
          (Number((eventData as any).price) || 0) > 0
        }
        ticketSaleStart={(eventData as any).ticketSaleStart || null}
        notifyEnabled={notifyOnSaleOpen}
        onToggleNotify={handleToggleSaleNotify}
        isCancelled={isCancelled}
      />

      {/* Rating Modal */}
      <EventRatingModal
        visible={showRatingModal}
        onClose={() => setShowRatingModal(false)}
        eventId={eventId}
        onSubmit={async (rating, comment) => {
          await createReview.mutateAsync({
            eventId,
            rating,
            comment,
            authorUsername: user?.username,
          });
        }}
      />

      {/* Promote Event Sheet (organizer) */}
      <PromoteEventSheet />

      {/* Ticket Upgrade Confirmation Sheet */}
      <UpgradeConfirmationSheet
        visible={!!upgradeSheetOption}
        option={upgradeSheetOption}
        onClose={() => setUpgradeSheetOption(null)}
        onConfirm={handleUpgradeConfirm}
        isPending={isUpgradePending}
      />

      {/* Share Event to DM Inbox — private events use it as the guest-list
          invite sheet, because a copied link cannot open a private event. */}
      <ShareEventSheet
        visible={showShareSheet}
        onClose={() => setShowShareSheet(false)}
        eventId={eventId}
        eventTitle={eventData?.title || ""}
        eventDate={eventData?.fullDate || eventData?.date || undefined}
        eventImage={eventData?.image || undefined}
        eventLocation={eventData?.location || undefined}
        visibility={eventData?.visibility}
      />

      {/* Header overflow — calendar / share / edit / delete / promote */}
      <EventActionSheet
        visible={showActionSheet}
        onClose={() => setShowActionSheet(false)}
        isHost={isHost}
        canEdit={mayEditEvent}
        isLiked={isLiked}
        eventStatus={(eventData as any)?.status}
        shareLabel={
          shareDecision.kind === "invite" ? shareDecision.menuLabel : undefined
        }
        shareHint={shareDecision.menuHint}
        onShare={handleShare}
        onToggleLike={handleToggleLike}
        onAddToCalendar={handleAddToCalendar}
        onEdit={() =>
          router.push(`/(protected)/events/${eventId}/edit` as any)
        }
        onDelete={handleDeleteEvent}
        onDuplicate={isHost ? handleDuplicateEvent : undefined}
        onCancelEvent={isHost ? handleCancelEvent : undefined}
        onPostponeEvent={isHost ? handlePostponeEvent : undefined}
        onResumeEvent={isHost ? handleResumeEvent : undefined}
        onDashboard={
          isHost
            ? () =>
                router.push(
                  `/(protected)/events/${eventId}/organizer` as any,
                )
            : undefined
        }
        onScanner={
          isHost
            ? () =>
                router.push(
                  `/(protected)/events/${eventId}/scanner` as any,
                )
            : undefined
        }
        onStaff={
          isHost
            ? () =>
                router.push(
                  `/(protected)/events/${eventId}/staff` as any,
                )
            : undefined
        }
        onAttendees={
          isHost
            ? () =>
                router.push(
                  `/(protected)/events/${eventId}/attendees` as any,
                )
            : undefined
        }
        onLive={
          isHost
            ? () =>
                router.push(
                  `/(protected)/events/${eventId}/live` as any,
                )
            : undefined
        }
      />

      {/* B3: age-gate interstitial (Didit hosted capture). */}
      <VerificationInterstitial
        visible={verifyOpen}
        onClose={() => setVerifyOpen(false)}
        status={verificationStatus}
        ageLabel={(eventData as any)?.ageRestriction || "18+"}
      />
    </View>
  );
}

// ── Styles ──────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  // Full-bleed. Only the HEADER lives at this level, so it reaches the screen
  // edges; the scrolling content sits in `root` below and stays capped.
  screen: {
    flex: 1,
    backgroundColor: "#000",
    width: "100%",
  },
  root: {
    flex: 1,
    backgroundColor: "#000",
    maxWidth: CONTENT_MAX_WIDTH,
    width: "100%",
    alignSelf: "center",
  },

  // Header
  headerContainer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 50,
  },
  headerBg: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.95)",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  headerInner: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    // Full width, contents included — back in the screen's top-left corner,
    // actions in the top-right. The body below stays capped; chrome and content
    // follow different rules.
    width: "100%",
  },
  // Equal-weight side slots, so the title is centred on the BAR rather than on
  // whatever the actions happen to measure.
  headerSide: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  headerButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: palette.surface2,
  },
  headerTitle: {
    // No `flex: 1` — that made the title a left-aligned column that grew into
    // the space instead of a centred label.
    flexShrink: 1,
    maxWidth: "55%",
    marginHorizontal: 12,
    fontSize: 17,
    fontWeight: "700",
    color: semantic.text,
    textAlign: "center",
  },
  headerActions: {
    flexDirection: "row",
    gap: 8,
    justifyContent: "flex-end",
  },

  // Scroll
  scroll: {
    flex: 1,
  },

  // Hero
  heroWrapper: {
    height: HERO_HEIGHT,
    overflow: "hidden",
  },
  heroImageContainer: {
    ...StyleSheet.absoluteFill,
  },
  heroImage: {
    width: "100%",
    height: "120%",
  },
  heroGradient: {
    ...StyleSheet.absoluteFill,
  },
  heroChips: {
    position: "absolute",
    bottom: 70,
    left: 20,
    flexDirection: "row",
    gap: 8,
  },
  chip: {
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: palette.surface2,
  },
  chipText: {
    color: semantic.text,
    fontSize: 12,
    fontWeight: "600",
  },
  chipVip: {
    backgroundColor: tokenAlpha(palette.violet, 0.2),
    borderColor: tokenAlpha(palette.violet, 0.3),
  },
  chipVipText: {
    color: palette.violet,
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1,
  },
  chipFree: {
    backgroundColor: tokenAlpha(semantic.info, 0.15),
    borderColor: tokenAlpha(semantic.info, 0.3),
  },
  chipFreeText: {
    color: semantic.info,
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1,
  },
  heroCountdown: {
    position: "absolute",
    bottom: 24,
    left: 20,
  },

  // Content
  content: {
    paddingHorizontal: 20,
    paddingTop: 4,
  },
  eventTitle: {
    fontSize: 30,
    fontWeight: "800",
    color: semantic.text,
    letterSpacing: -0.5,
    marginBottom: 10,
  },
  venueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 14,
  },
  venueText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 15,
  },
  hostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  hostAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(52,162,223,0.3)",
  },
  hostName: {
    color: semantic.text,
    fontSize: 14,
    fontWeight: "600",
  },

  // Sections
  section: {
    marginTop: 24,
  },
  // Fine print: deliberately the quietest text on the screen, mirroring
  // web's text-white/35 text-xs. Not a section header — it should read as
  // a footnote to the event, not another block competing with it.
  disclaimersText: {
    color: "rgba(255,255,255,0.35)",
    fontSize: 12,
    lineHeight: 17,
  },
  collapsibleSection: {
    marginTop: 24,
    gap: 8,
  },
  sectionTitle: {
    color: semantic.text,
    fontSize: 18,
    fontWeight: "700",
    marginBottom: 12,
  },
  sectionSubtitle: {
    fontSize: 13,
    marginTop: -8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sectionHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },

  // Ticket tiers
  tierList: {
    paddingRight: 20,
  },

  // Ratings
  ratingBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  ratingText: {
    color: semantic.text,
    fontSize: 14,
    fontWeight: "600",
  },
  rateButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "rgba(255, 91, 252, 0.1)",
    paddingVertical: 12,
    borderRadius: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 91, 252, 0.15)",
  },
  rateButtonText: {
    color: palette.magenta,
    fontSize: 14,
    fontWeight: "600",
  },
  reviewCard: {
    backgroundColor: palette.surface,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
  },
  reviewHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  reviewAuthor: {
    color: semantic.text,
    fontSize: 13,
    fontWeight: "600",
  },
  reviewComment: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 13,
    lineHeight: 18,
  },

  // Comments
  commentCount: {
    color: palette.textFaint,
    fontSize: 14,
  },
  viewAllButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  viewAllText: {
    color: "#34A2DF",
    fontSize: 14,
    fontWeight: "500",
  },
  commentRow: {
    flexDirection: "row",
    gap: 10,
  },
  commentAvatar: {
    width: 30,
    height: 30,
    borderRadius: 8,
  },
  commentAuthor: {
    color: semantic.text,
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 2,
  },
  commentContent: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    lineHeight: 18,
  },
  commentDate: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 11,
    marginTop: 3,
  },
  addCommentButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(52,162,223,0.15)",
    backgroundColor: "rgba(52,162,223,0.06)",
  },
  addCommentText: {
    color: "#34A2DF",
    fontSize: 14,
    fontWeight: "500",
  },

  // Image grid
  imageGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  imageGridItem: {
    width: (SCREEN_WIDTH - 40 - 8) / 2,
    height: (SCREEN_WIDTH - 40 - 8) / 2,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: palette.surface,
  },
  imageGridImage: {
    width: (SCREEN_WIDTH - 40 - 8) / 2,
    height: (SCREEN_WIDTH - 40 - 8) / 2,
    borderRadius: 14,
  },

  // Shared
  mutedText: {
    color: palette.textFaint,
    fontSize: 14,
  },

  // Error state
  errorContainer: {
    flex: 1,
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "center",
    padding: 40,
  },
  errorEmoji: {
    fontSize: 48,
    marginBottom: 16,
  },
  errorTitle: {
    color: semantic.text,
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 8,
  },
  errorSubtitle: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 15,
    textAlign: "center",
    marginBottom: 24,
    lineHeight: 22,
  },
  retryButton: {
    backgroundColor: "#34A2DF",
    paddingHorizontal: 32,
    paddingVertical: 14,
    borderRadius: 16,
    marginBottom: 12,
  },
  retryText: {
    color: semantic.text,
    fontSize: 16,
    fontWeight: "700",
  },
  backLink: {
    paddingVertical: 8,
  },
  backLinkText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
  },
  organizerButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: palette.surface2,
  },
  organizerButtonText: {
    color: semantic.text,
    fontSize: 13,
    fontWeight: "600",
  },
});

// Wrap with ErrorBoundary for crash protection
export default function EventDetailScreen() {
  const router = useRouter();

  return (
    <ErrorBoundary
      screenName="EventDetail"
      onGoHome={() => router.replace("/(protected)/(tabs)/feed" as any)}
    >
      <EventDetailScreenContent />
    </ErrorBoundary>
  );
}
