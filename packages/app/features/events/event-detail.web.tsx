import { formatEventCardAdmission, formatPublicAdmissionTier, resolveEventCardAdmission } from "@dvnt/app/lib/events/event-card-admission";
import { EventLynkCard } from "./ui/EventLynkCard.web";
import { useEventDetailSection, useReviewSection } from "./use-review-section.web";
import { useEventLynkEntry } from "@dvnt/app/lib/hooks/use-event-lynk-entry";
import { useEventAttendeePrivacy } from "@dvnt/app/lib/hooks/use-event-attendee-privacy";
import { EVENT_FLYER_ASPECT } from "@dvnt/app/lib/events/flyer-layout";
import { useCheckoutCode } from "./use-checkout-code.web";
import { canContinueWithCheckoutCode } from "@dvnt/app/lib/payments/checkout-code";
import { useDeleteEvent } from "@dvnt/app/lib/hooks/use-events";
import { ShareEventToStoryMenuItem } from "./ui/share-event-to-story.web";
import { useEventRole } from "@dvnt/app/lib/hooks/use-event-role";
import { useEventLynkHost } from "@dvnt/app/lib/hooks/use-event-lynk-host";
import { canHostEventLynk } from "@dvnt/app/lib/events/event-lynk";
import { promotersApi } from "@dvnt/app/lib/api/promoters";
import { canEditEvent, canScanTickets, canViewFullRoster } from "@dvnt/app/lib/events/event-role";
/**
 * Event detail — WEB (@dvnt/app/features/events/event-detail). URL /events/{slug}.
 * Resolves the slug to an event id from the list, then loads the FULL event via
 * useEvent(id) and renders every section the mobile detail shows: cover (video),
 * host, About, YouTube embed, Lineup, Perks, Dress code / Door policy, Ticket
 * tiers, Attendees, Location (+ Maps), Tags, Disclaimers — plus a header menu
 * popover (Share / Edit / Report / Delete). Raw semantic tags + Tailwind; Solito.
 */
import { useCallback, useEffect, useState } from "react";
import { useTicketSaleClock } from "@dvnt/app/lib/hooks/use-ticket-sale-clock";
import { useQuery } from "@tanstack/react-query";
import { useParams, useRouter, usePathname, useSearchParams } from "solito/navigation";
import { loginPathWithReturn } from "@dvnt/app/lib/auth/return-to";
import { shouldResumeEventPaymentCart, shouldShowGuestEventCheckout, webEventPurchaseLogin, webEventPurchaseRoute } from "@dvnt/app/lib/tickets/web-event-purchase-route";
import {
  formatEventTime,
  eventEnded,
  eventSalesClosed,
} from "@dvnt/app/lib/events/event-time";
import {
  deviceTimeZone,
  normalizeTimeZone,
  zonedIsoToLocalIso,
} from "@dvnt/app/lib/events/event-zone";
import {
  ArrowLeft,
  ArrowUpCircle,
  Ban,
  Calendar,
  CalendarX2,
  Check,
  Clock,
  CloudSun,
  Copy,
  DoorOpen,
  ExternalLink,
  Flag,
  Heart,
  ImageIcon,
  Languages,
  LayoutDashboard,
  Lock,
  MapPin,
  Megaphone,
  MessageCircle,
  Minus,
  MoreHorizontal,
  Music2,
  Pencil,
  Plus,
  Radio,
  RotateCcw,
  ScanLine,
  Share2,
  Shirt,
  Sparkles,
  Star,
  Ticket,
  Trash2,
  Users,
  EyeOff,
} from "lucide-react";
import { publicationBadge } from "@dvnt/app/lib/events/event-publication";
import { useQueryClient } from "@tanstack/react-query";

import { eventsApi } from "@dvnt/app/lib/api/events";
import { useCreateEventStore } from "@dvnt/app/lib/stores/create-event-store";
import { qk } from "@dvnt/app/lib/query/keys";
import { eventKeys } from "@dvnt/app/lib/hooks/use-events";
import { propagateEntity } from "@dvnt/app/lib/cache/propagate";
import { useEvents, useEvent, useToggleEventLike, useRsvpEvent } from "@dvnt/app/lib/hooks/use-events";
import { useEventTitleRoute } from "@dvnt/app/lib/hooks/use-event-title-route";
import { matchingEventDetailPreview, resolveEventDetailId } from "@dvnt/app/lib/events/event-detail-route";
import { useEventRealtime } from "@dvnt/app/lib/hooks/use-event-realtime";
import { useEventDominantColor } from "@dvnt/app/lib/color/useEventDominantColor";
import { invokeEdge } from "@dvnt/app/lib/api/invoke-edge";
import { promoLabel } from "@dvnt/app/lib/payments/promo-discount";
import { computeCheckoutSheetTotals } from "@dvnt/app/lib/payments/checkout-sheet-totals";
import { WhoAllOverThere } from "@dvnt/app/components/event/WhoAllOverThere.web";
import { GoingAccordion } from "@dvnt/app/components/event/GoingAccordion.web";
import { WeatherStrip } from "./ui/weather-strip.web";
import { OrganizerCard } from "./ui/OrganizerCard.web";
import {
  useTicketTypes,
  useMyTicketStatusForEvent,
  useTicketViewerAuthId,
  useTicketViewerId,
  useTicketViewerIdentityPending,
} from "@dvnt/app/lib/hooks/use-tickets";
import { resolveTicketAccess } from "@dvnt/app/lib/tickets/ticket-access";
import { ticketPurchaseAllowance } from "@dvnt/app/lib/tickets/purchase-quantity";
import { requestedGuestCheckoutSection } from "@dvnt/app/lib/tickets/guest-checkout-link";
import { resolveGuestPurchase } from "@dvnt/app/lib/tickets/guest-purchase-state";
import { eventDetailIsResolving } from "@dvnt/app/lib/events/event-detail-state";
import { publicEventAttendanceCount } from "@dvnt/app/lib/events/event-attendee-visibility";
import { useTicketCheckout } from "@dvnt/app/lib/hooks/use-ticket-checkout";
import { CheckoutPhoneField } from "./checkout-phone-field.web";
import { useCheckoutPhoneStore } from "@dvnt/app/lib/stores/checkout-phone-store";
import { isPhoneRequiredError } from "@dvnt/app/lib/checkout/member-phone";
import {
  useTicketUpgradeOptions,
  useInitiateUpgrade,
} from "@dvnt/app/lib/hooks/use-ticket-upgrade";
import {
  useEventWaitlistStatus,
  useJoinWaitlist,
  useLeaveWaitlist,
} from "@dvnt/app/lib/hooks/use-event-waitlist";
import { useEventFeedbackSettings, useSubmitPrivateEventFeedback } from "@dvnt/app/lib/hooks/use-event-private-feedback.web";
import { useCreateEventReview } from "@dvnt/app/lib/hooks/use-event-reviews";
import { useContentTranslation } from "@dvnt/app/lib/stores/translation-store";
import { shouldShowTranslateButton } from "@dvnt/app/lib/utils/language-detection";
import { useTicketStore } from "@dvnt/app/lib/stores/ticket-store";
import { usePromotionStore } from "@dvnt/app/lib/stores/promotion-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useEventDetailUiStore } from "@dvnt/app/lib/stores/event-detail-ui-store";
import {
  useAgeVerificationStatus,
  needsAgeVerification,
} from "@dvnt/app/lib/hooks/use-age-verification";
import { VerificationInterstitial } from "@dvnt/app/components/verification-interstitial.web";
import { onboardingCheckpoint } from "@dvnt/observability/flows";
import { useLightboxStore } from "@dvnt/app/lib/stores/lightbox-store";
import { Lightbox } from "@dvnt/app/components/lightbox.web";
import { Dialog } from "@dvnt/ui";
import { BottomSheet } from "@dvnt/app/components/bottom-sheet.web";
import { GuestRsvpSheet } from "./guest-rsvp-sheet.web";
import { ticketUpgradeBenefits as ticketTierBenefits } from "./ticket-upgrade-benefits";
import { InviteGuestsSheet } from "./ui/invite-guests-sheet.web";
import { TicketsOpeningSoonCard } from "@dvnt/app/components/event/TicketsOpeningSoonCard.web";
import { useSaleNotifyStore } from "@dvnt/app/lib/stores/sale-notify-store";
import { useGuestRsvpStore } from "@dvnt/app/lib/stores/guest-rsvp-store";
import { GuestCheckoutSheet } from "./guest-checkout-sheet.web";
import { useGuestCheckoutStore } from "@dvnt/app/lib/stores/guest-checkout-store";
import { usePromoterRefStore } from "@dvnt/app/lib/stores/promoter-ref-store";
import {
  ticketTypesApi,
  type TicketTypeRecord,
} from "@dvnt/app/lib/api/ticket-types";
import {
  filterBuyerVisibleTiers,
  effectiveAddonUnitPriceCents,
  tierDisplayPriceCents,
  tierAvailable,
  tierIsPurchasable,
} from "@dvnt/app/lib/tickets/pricing";
import { addonsApi, type AddonRecord } from "@dvnt/app/lib/api/addons";
import {
  AddonUpsellStrip,
  addonSelectionsTotalCents,
} from "./addon-upsell.web";
import { useAddonUpsellStore } from "@dvnt/app/lib/stores/addon-upsell-store";
import { useCartStore } from "@dvnt/app/lib/stores/cart";
import LiteYouTubeEmbed from "react-lite-youtube-embed";
import "react-lite-youtube-embed/dist/LiteYouTubeEmbed.css";
import {
  eventSharePath,
  isEventShareToken,
  resolveEventByPathSegment,
  slugResolvesOnlyToHiddenEvent,
} from "@dvnt/app/lib/events/event-discovery";
import {
  resolvePosterUrl,
  resolveRenderableMedia,
} from "@dvnt/app/lib/media/resolve-renderable";

// Route the event cover flyer through the single render-side resolver — same
// contract as events-list.web.tsx `flyerFor`: a videoUrl is only handed back
// when Chrome/Firefox/Edge can actually paint it (QuickTime/.mov dropped), and a
// posterUrl is NEVER a video URL and is null for HEIC, so those fall through to
// the empty cover box instead of a broken <img>/<video>. Falls back across
// flyerVideoUrl → image → coverImageUrl → gallery.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function coverFor(e: any): { videoUrl: string | null; posterUrl: string | null } {
  const images: any[] = Array.isArray(e?.images) ? e.images : [];
  const rawVideo =
    e?.flyerVideoUrl ||
    (e?.image && VIDEO_RE.test(e.image) ? e.image : null) ||
    images.find(
      (m) => resolveRenderableMedia({ url: m?.url, type: m?.type }).kind === "video",
    )?.url ||
    null;

  const video = rawVideo
    ? resolveRenderableMedia({ url: rawVideo, type: "video" })
    : null;
  const videoUrl = video && !video.browserUnsupported ? video.videoUrl : null;

  const posterUrl =
    (video ? video.posterUrl : null) ||
    resolvePosterUrl({ url: e?.image }) ||
    resolvePosterUrl({ url: e?.coverImageUrl }) ||
    images
      .map((m) => resolvePosterUrl({ url: m?.url, type: m?.type }))
      .find((u: string | null): u is string => !!u) ||
    null;

  return { videoUrl, posterUrl };
}

function Stars({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <span className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          size={size}
          color="#F5C518"
          fill={i <= Math.round(rating) ? "#F5C518" : "transparent"}
        />
      ))}
    </span>
  );
}

function timeAgo(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

const VIDEO_RE = /post-video|flyer-video|\.(mp4|mov|webm)(\?|$)/i;

// Timezone-correct: physical events render event-local (same door time for
// everyone, "9:00 PM PDT"); online events render in the viewer's zone. A
// physical event with no recorded zone (older rows) renders in the viewer's
// zone with no abbreviation, since nobody picked one.
function fmt(
  iso?: string,
  eventTz?: string | null,
  isOnline?: boolean | null,
): string {
  if (!iso) return "Date TBA";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Date TBA";
  const mode = isOnline ? "viewer-local" : "event-local";
  return formatEventTime(d, eventTz ?? null, mode);
}

function ytId(url?: string | null): string | null {
  if (!url) return null;
  const m = url.match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/,
  );
  return m?.[1] ?? null;
}

function Section({
  title,
  Icon,
  children,
}: {
  title: string;
  Icon?: typeof Music2;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-6">
      <div className="flex items-center gap-2 mb-2">
        {Icon ? <Icon size={16} color="#379ED8" /> : null}
        <h2 className="text-base font-bold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-[#02030A] flex items-center justify-center">
      <span className="text-white/50">{children}</span>
    </div>
  );
}

export function EventDetailScreen() {
  const params = useParams();
  const searchParams = useSearchParams();
  const requestedServiceTierId = searchParams?.get("serviceTier") || undefined;
  const requestedReviews = searchParams?.getAll("section").length === 1 && searchParams.get("section") === "reviews";
  const router = useRouter();
  const pathname = usePathname() ?? "";
  // This screen mounts at BOTH /events/[slug] and /feed/events/[id]. The [id]
  // route hands us a numeric id directly — read it, or the slug-only path below
  // leaves resolvedId undefined, useEvent("") never fetches, and the detail
  // silently never loads (no get_event_detail call, no hero, no flyer).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const slug = String((params as any)?.slug ?? "");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const idParam = String((params as any)?.id ?? "");
  const directId = /^\d+$/.test(idParam) && Number.isSafeInteger(Number(idParam)) && Number(idParam) > 0
    ? Number(idParam)
    : undefined;
  const eventsQuery = useEvents();
  const { data: events } = eventsQuery;
  const listEvent = resolveEventByPathSegment(events ?? [], slug);
  // Token lane. A link_only event is invisible to the anon REST list below —
  // that is the point of the tightened events_select_anon policy — so the only
  // way in is the SECURITY DEFINER RPC keyed on the 32-hex share token.
  const tokenQuery = useQuery<{ id: number } | null>({
    queryKey: ["events", "share-token", slug],
    enabled: isEventShareToken(slug),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
      const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      if (!url || !key) return null;
      const res = await fetch(`${url}/rest/v1/rpc/get_event_by_share_token?select=id`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_token: slug }),
      });
      if (!res.ok) return null;
      const rows = (await res.json()) as Array<{ id: number }>;
      return rows?.[0] ?? null;
    },
  });
  // Shared with story/DM links: resolve titles from the complete public index,
  // not the partial upcoming list, which may still carry a renamed/duplicate row.
  const slugIndexQuery = useEventTitleRoute(
    slug, directId === undefined && !!slug && !isEventShareToken(slug),
  );
  const tokenEvent = tokenQuery.data;
  const slugIndex = slugIndexQuery.routingIndex;
  // directId first: /feed/events/[id] is the ownership path. A ticket holder,
  // host or staff member opening a cancelled event by id still resolves here —
  // only the slug lane applies the discovery gate.
  const resolvedId = resolveEventDetailId({
    directId, slug, tokenId: tokenEvent?.id, titleId: slugIndexQuery.resolvedTitleId, listEvent, index: slugIndex,
  });
  const listPreview = matchingEventDetailPreview(listEvent, resolvedId);
  const eventQuery = useEvent(resolvedId ? String(resolvedId) : "");
  const { data: full } = eventQuery;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = (full ?? listPreview) as any;
  const showGoing = useEventAttendeePrivacy(resolvedId ? String(resolvedId) : undefined, e);

  // Cover dominant color: db value if the edge fn already set it, else extract
  // on-device (video → thumbnail frame) and persist via set-event-color so this
  // event is colored for every future viewer. Called before early returns to
  // keep hook order stable; degrades to the brand gradient. See
  // docs/color-extraction-fit.md.
  const coverVideoSrc = e?.flyerVideoUrl || (e?.image && VIDEO_RE.test(e.image) ? e.image : null);
  const { color: coverColor } = useEventDominantColor({
    eventId: e?.id,
    dominantColor: e?.dominantColor,
    imageUrl: !coverVideoSrc ? e?.image || e?.coverImageUrl : null,
    videoUrl: coverVideoSrc,
  });

  const me = useAuthStore((s) => s.user?.username);
  const userId = useAuthStore((s) => s.user?.id) || "";
  // Comments + the "who's going" attendee list are members-only: logged-out
  // visitors see a blurred teaser with a sign-in prompt, never the real content.
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authHydrated = useAuthStore((s) => s._hasHydrated);
  // Member-only writes require a session. Public ticket purchases use the
  // guest handlers below and never treat missing ticket data as an auth gate.
  const gateAuth = (action: () => void) => {
    if (!isAuthenticated) {
      router.push(loginPathWithReturn(requestedReviews && resolvedId
        ? `/feed/events/${resolvedId}?section=reviews` : pathname));
      return;
    }
    action();
  };
  // Guest RSVP (free public events) — no account required (Phase 5.6.3b).
  const openGuestRsvp = useGuestRsvpStore((s) => s.openSheet);
  // Guest paid checkout (paid public events) — no account required (Phase 5.6.3).
  const openGuestCheckout = useGuestCheckoutStore((s) => s.openSheet);
  const guestCheckoutEventId = useGuestCheckoutStore((s) => s.eventId);
  const menuOpen = useEventDetailUiStore((s) => s.menuOpen);
  const setMenuOpen = useEventDetailUiStore((s) => s.setMenuOpen);
  const inviteOpen = useEventDetailUiStore((s) => s.inviteOpen);
  const setInviteOpen = useEventDetailUiStore((s) => s.setInviteOpen);
  const openAt = useLightboxStore((s) => s.openAt);
  const showToast = useUIStore((s) => s.showToast);

  // ── event-detail UI flags (Zustand, no useState) ─────────────────────
  const checkoutOpen = useEventDetailUiStore((s) => s.checkoutOpen);
  const setCheckoutOpen = useEventDetailUiStore((s) => s.setCheckoutOpen);
  // B3: deferred ID verification — gate age-restricted RSVP/tickets, never registration.
  const verifyOpen = useEventDetailUiStore((s) => s.verifyOpen);
  const setVerifyOpen = useEventDetailUiStore((s) => s.setVerifyOpen);
  const { data: verificationStatus } = useAgeVerificationStatus();
  const selectedTierId = useEventDetailUiStore((s) => s.selectedTierId);
  const setSelectedTierId = useEventDetailUiStore((s) => s.setSelectedTierId);
  const ticketQty = useEventDetailUiStore((s) => s.ticketQty);
  const setTicketQty = useEventDetailUiStore((s) => s.setTicketQty);
  const promoCode = useEventDetailUiStore((s) => s.promoCode);
  const setPromoCode = useEventDetailUiStore((s) => s.setPromoCode);
  const upgradeTierId = useEventDetailUiStore((s) => s.upgradeTierId);
  const setUpgradeTierId = useEventDetailUiStore((s) => s.setUpgradeTierId);
  const reviewOpen = useEventDetailUiStore((s) => s.reviewOpen);
  const setReviewOpen = useEventDetailUiStore((s) => s.setReviewOpen);
  const reviewRating = useEventDetailUiStore((s) => s.reviewRating);
  const setReviewRating = useEventDetailUiStore((s) => s.setReviewRating);
  const reviewText = useEventDetailUiStore((s) => s.reviewText);
  const setReviewText = useEventDetailUiStore((s) => s.setReviewText);
  const translated = useEventDetailUiStore((s) => s.translated);
  const setTranslated = useEventDetailUiStore((s) => s.setTranslated);
  // Locked-tier unlock ("Have a code?") — validation is server-side only.
  const unlockOpen = useEventDetailUiStore((s) => s.unlockOpen);
  const setUnlockOpen = useEventDetailUiStore((s) => s.setUnlockOpen);
  const unlockCodeInput = useEventDetailUiStore((s) => s.unlockCodeInput);
  const setUnlockCodeInput = useEventDetailUiStore((s) => s.setUnlockCodeInput);
  const unlockError = useEventDetailUiStore((s) => s.unlockError);
  const setUnlockError = useEventDetailUiStore((s) => s.setUnlockError);
  const unlockBusy = useEventDetailUiStore((s) => s.unlockBusy);
  const setUnlockBusy = useEventDetailUiStore((s) => s.setUnlockBusy);
  const unlockedTierIds = useEventDetailUiStore((s) => s.unlockedTierIds);
  const addUnlockedTierIds = useEventDetailUiStore((s) => s.addUnlockedTierIds);
  const resetUi = useEventDetailUiStore((s) => s.reset);
  // WS-9 host lifecycle/destructive action dialogs (Zustand, no useState).
  const hostAction = useEventDetailUiStore((s) => s.hostAction);
  const setHostAction = useEventDetailUiStore((s) => s.setHostAction);
  const hostActionBusy = useEventDetailUiStore((s) => s.hostActionBusy);
  const setHostActionBusy = useEventDetailUiStore((s) => s.setHostActionBusy);
  const queryClient = useQueryClient();
  const deleteEventMutation = useDeleteEvent();

  // Reset transient flags when leaving the screen.
  useEffect(() => () => resetUi(), [resetUi]);

  const eventId = resolvedId ? String(resolvedId) : "";
  const { data: publicAdmission } = useQuery({
    queryKey: ["event-admission-display", eventId],
    enabled: !!eventId && !!full,
    queryFn: () => eventsApi.getEventAdmissionDisplay(eventId),
    staleTime: 0,
  });
  const publicAdmissionLabel = formatEventCardAdmission(resolveEventCardAdmission(publicAdmission));
  const purchaseRoute = webEventPurchaseRoute(isAuthenticated, full);
  // Shared links reveal the real ticket picker, never a payment or a hold.
  // Signed-in visitors keep their member checkout; the URL grants no access.
  const guestCheckoutSectionRequested = requestedGuestCheckoutSection(searchParams);
  const ticketSectionRef = useEventDetailSection(
    eventId,
    guestCheckoutSectionRequested,
    authHydrated && !!full && webEventPurchaseRoute(false, full) === "guest",
  );
  // Zustand keeps the guest sheet across route and auth changes. Close a
  // leftover sheet before it can keep quoting or cover the member checkout.
  useEffect(() => {
    if (!authHydrated || !eventId) return;
    const guest = useGuestCheckoutStore.getState();
    if (guest.open && (guest.eventId !== eventId || (full && purchaseRoute !== "guest"))) {
      guest.close();
    }
  }, [authHydrated, eventId, full, purchaseRoute]);
  // Tickets links select a service, not an upgrade and never an automatic payment.
  // Keep a missing/sold-out request selected so it cannot silently become GA.
  useEffect(() => {
    if (!eventId) return;
    // A different URL selection never inherits consent from an open sheet.
    setCheckoutOpen(false);
    setSelectedTierId(requestedServiceTierId ?? null);
    setTicketQty(1);
  }, [requestedServiceTierId, eventId, setSelectedTierId, setTicketQty, setCheckoutOpen]);


  // Sale-open reminder. Same store and same `toggle-sale-notify` edge function
  // as native, so a reminder set on the phone is the same subscription here.
  // Optimistic with rollback, matching native: local truth must never claim a
  // reminder the server will not actually deliver.
  const saleNotifyOn = useSaleNotifyStore((st) => st.subscribedEventIds.includes(eventId));
  const toggleSaleSubscription = useSaleNotifyStore((st) => st.toggle);
  const handleToggleSaleNotify = useCallback(async () => {
    const nowSubscribed = toggleSaleSubscription(eventId);
    showToast(
      nowSubscribed ? "success" : "info",
      nowSubscribed ? "Reminder set" : "Reminder removed",
      nowSubscribed
        ? "We'll notify you the moment tickets go on sale."
        : "You won't be notified when tickets go on sale.",
    );
    try {
      const { supabase: sb } = await import("@dvnt/app/lib/supabase/client");
      const { error } = await sb.functions.invoke("toggle-sale-notify", {
        body: { eventId, subscribe: nowSubscribed },
      });
      if (error) throw error;
    } catch {
      toggleSaleSubscription(eventId); // roll back
      showToast("error", "Couldn't save reminder", "Try again in a moment.");
    }
  }, [eventId, toggleSaleSubscription, showToast]);



  // Promoter attribution: a tracked ?ref=CODE is persisted locally for
  // guest checkout and, when the viewer is signed in, bound to their account.
  // Checkout revalidates the active promoter policy server-side and applies the
  // customer discount automatically.
  const setPromoterRef = usePromoterRefStore((s) => s.setRef);
  useEffect(() => {
    if (!eventId || typeof window === "undefined") return;
    try {
      const rawRef = new URLSearchParams(window.location.search).get("ref");
      if (rawRef) setPromoterRef(eventId, rawRef);

      if (isAuthenticated) {
        const code =
          rawRef ?? usePromoterRefStore.getState().getRef(eventId);
        if (code) {
          void promotersApi
            .claimRef(Number(eventId), code)
            .then((claim) => {
              if (usePromoterRefStore.getState().getRef(eventId) !== code.trim().toUpperCase()) return;
              setPromoterRef(
                eventId,
                claim.code,
                claim.customerDiscountBps,
              );
            })
            .catch((error) => {
              console.warn("[event-detail] promoter ref claim failed:", error);
            });
        } else {
          void promotersApi
            .getClaim(Number(eventId))
            .then((claim) => {
              if (!claim || usePromoterRefStore.getState().getRef(eventId)) return;
              setPromoterRef(
                eventId,
                claim.code,
                claim.customerDiscountBps,
              );
            })
            .catch((error) => {
              console.warn("[event-detail] promoter claim hydrate failed:", error);
            });
        }
      }
    } catch {
      /* malformed URL — ignore */
    }
  }, [eventId, isAuthenticated, setPromoterRef]);

  // Phase 2 — live propagation: subscribe to this event's row + tier/ticket
  // changes so a host edit (time/venue/price/cancel) reflects here without a
  // refetch. RLS-respecting (anon only gets public events).
  useEventRealtime(eventId);

  // ── 3. LIKE — real toggle mutation ───────────────────────────────────
  const toggleLike = useToggleEventLike();
  const isLiked = !!(full as any)?.isLiked;
  const handleToggleLike = () => {
    if (!isAuthenticated) {
      router.push(loginPathWithReturn(pathname));
      return;
    }
    if (!eventId) return;
    toggleLike.mutate(
      { eventId, isLiked },
      {
        onSuccess: (result: any) => {
          if (result?.liked && !isLiked) {
            showToast("success", "Saved", "Event added to your liked events");
          }
        },
        onError: (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err || "");
          showToast("error", "Like failed", msg || "Failed to update like");
        },
      },
    );
  };

  // ── 1. TICKETS — live ticket types + checkout + my-ticket + upgrade ──
  const ticketTypesQuery = useTicketTypes(eventId);
  const { data: liveTicketTypes = [] } = ticketTypesQuery;
  const saleNow = useTicketSaleClock([...(full?.ticketTiers ?? []), ...liveTicketTypes]);
  // Display only — drives the CTA, never opens a pass.
  const {
    primary: myTicketData,
    tickets: myTickets = [],
    isPending: ticketsPending,
    isError: ticketsFailed,
  } = useMyTicketStatusForEvent(eventId);
  const { checkout, isLoading: isCheckingOut } = useTicketCheckout();
  // Authed RSVP for free, tier-less events (no checkout sheet to open).
  const rsvpMutation = useRsvpEvent();
  const confirmWebRsvp = () => {
    const phone = useCheckoutPhoneStore.getState().forRequest();
    if (!phone.ok) { showToast("error", "Couldn't RSVP", phone.message); return; }
    rsvpMutation.mutate({ eventId, status: "going", webContact: { phone: phone.phone } }, {
      onSuccess: () => useCheckoutPhoneStore.getState().reset(),
      onError: (error) => {
        if (isPhoneRequiredError(error)) useCheckoutPhoneStore.getState().markNeeded();
        showToast("error", "Couldn't RSVP", error instanceof Error ? error.message : "Please try again.");
      },
    });
  };
  const { setTicket } = useTicketStore();
  // Who is reading this page, per the auth store — `"anon"` when signed out.
  // Native's `(protected)/events/[id]/index.tsx` holds the same value.
  const viewerId = useTicketViewerId();
  // The id the pass is actually stamped with — see useTicketViewerAuthId.
  const viewerAuthId = useTicketViewerAuthId();
  const identityPending = useTicketViewerIdentityPending();
  // The CTA below routes to `/feed/ticket/:id`, which renders a QR credential,
  // so "do they hold a pass" is an authorization question, not a status string.
  // `status === "active" || "scanned"` answered it without ever asking WHOSE
  // row it was: a `useMyTicketsForEvent` cache that outlived a logout or an
  // account switch put another member's "View ticket" in front of this viewer.
  // `resolveTicketAccess` is the one fail-closed answer both platforms use —
  // it re-checks `ticket.user_id` against the viewer, refuses a signed-out
  // read, and freezes a pass that is mid-transfer or spent.
  const ticketAccess = resolveTicketAccess({
    ticket: myTicketData ?? null,
    viewerId,
    viewerAuthId,
  });
  const hasTicket = ticketAccess.canShowCredential;
  const ownedTickets = myTickets.filter((ticket) =>
    resolveTicketAccess({ ticket, viewerId, viewerAuthId }).isHolder,
  );
  const hasAdmissionTicket = ownedTickets.some((ticket) =>
    (ticket.category ?? "admission") === "admission" &&
    ["active", "scanned"].includes(ticket.status),
  );
  // "Do they hold a pass" has three answers, not two, and the third one used to
  // be rendered as "no". While the ticket read is in flight — or the viewer's
  // auth id is still being resolved for a session persisted without it — the
  // honest state is UNKNOWN, and showing a buy button then tells a holder they
  // own nothing. Offline (`ticketsFailed`) is deliberately not unknown: the
  // query has given its answer and the cached rows are what we have.
  const ownershipUnknown =
    isAuthenticated && !hasTicket && !ticketsFailed && (ticketsPending || identityPending);

  // Upgrade options derived from live tiers + the user's current ticket.
  const upgradeOptions = useTicketUpgradeOptions(
    liveTicketTypes as TicketTypeRecord[],
    myTicketData ?? null,
  );
  const { mutate: initiateUpgrade, isPending: isUpgradePending } =
    useInitiateUpgrade(eventId);

  // ── 1b. ADD-ONS — catalog for the upsell strip (WS-3). Public read; the
  //    hold RPC reprices + tier-gates every line server-side, so this list is
  //    display + preview only.
  const { data: eventAddons = [] } = useQuery<AddonRecord[]>({
    queryKey: ["event-addons", eventId],
    enabled: !!eventId,
    staleTime: 60 * 1000,
    queryFn: () => addonsApi.getByEvent(eventId),
  });
  const resetAddonSelections = useAddonUpsellStore((s) => s.reset);

  // ── 2. WAITLIST — status + join/leave for the selected tier ──────────
  const { data: waitlistStatus } = useEventWaitlistStatus(
    eventId || null,
    selectedTierId,
  );
  const waitlistJoined = !!waitlistStatus?.joined;
  const joinWaitlist = useJoinWaitlist();
  const leaveWaitlist = useLeaveWaitlist();
  const isWaitlistBusy = joinWaitlist.isPending || leaveWaitlist.isPending;
  const handleJoinWaitlist = () => {
    if (!isAuthenticated) {
      router.push(loginPathWithReturn(pathname));
      return;
    }
    if (!eventId || isWaitlistBusy) return;
    joinWaitlist.mutate(
      { eventId, ticketTypeId: selectedTierId },
      {
        onSuccess: () =>
          showToast(
            "success",
            "You're on the waitlist",
            "We'll let you know if a spot opens up.",
          ),
        onError: (err: any) =>
          showToast(
            "error",
            "Couldn't join waitlist",
            err?.message || "Try again in a moment.",
          ),
      },
    );
  };
  const handleLeaveWaitlist = () => {
    if (!eventId || isWaitlistBusy) return;
    leaveWaitlist.mutate(
      { eventId, ticketTypeId: selectedTierId },
      {
        onError: (err: any) =>
          showToast(
            "error",
            "Couldn't leave waitlist",
            err?.message || "Try again in a moment.",
          ),
      },
    );
  };

  // ── 4. REVIEW SUBMIT — real create-review mutation ───────────────────
  const createReview = useCreateEventReview();
  const feedbackViewer = String(useAuthStore((state) => state.user?.authId || state.user?.id || ""));
  const feedbackMode = useEventFeedbackSettings(eventId, feedbackViewer);
  const showPublicReviews = feedbackMode.data?.showPublicReviews === true;
  const collectPrivateFeedback = feedbackMode.data?.privateFeedback === true;
  const showReviewSurface = showPublicReviews || collectPrivateFeedback || feedbackMode.isError;
  const reviewSectionRef = useReviewSection(resolvedId, requestedReviews, !!full && showReviewSurface);
  const privateFeedback = useSubmitPrivateEventFeedback(eventId, feedbackViewer);
  const [reviewIntent, setReviewIntent] = useState<{ eventId: string; viewer: string; private: boolean } | null>(null);
  const reviewComposerOpen = reviewOpen && !!reviewIntent && reviewIntent.eventId === eventId && reviewIntent.viewer === feedbackViewer && (reviewIntent.private || showPublicReviews);
  const reviewBusy = createReview.isPending || privateFeedback.isPending;
  const openReviewComposer = () => {
    if (!showPublicReviews && !collectPrivateFeedback) return;
    gateAuth(() => {
      privateFeedback.reset();
      setReviewIntent({ eventId, viewer: feedbackViewer, private: collectPrivateFeedback });
      setReviewOpen(true);
    });
  };
  const handleSubmitReview = () => {
    if (!reviewComposerOpen || !eventId || reviewBusy) return;
    const onSuccess = () => {
      setReviewOpen(false);
      setReviewText("");
      setReviewRating(5);
      showToast("success", reviewIntent.private ? "Private feedback sent" : "Review posted", "Thanks for the feedback!");
    };
    const onError = () => {
      void feedbackMode.refetch();
      showToast("error", "Feedback not sent", "Check the event’s feedback setting and try again.");
    };
    if (reviewIntent.private) {
      privateFeedback.mutate({ rating: reviewRating, comment: reviewText.trim() }, { onSuccess, onError });
      return;
    }
    createReview.mutate(
      { eventId, rating: reviewRating, comment: reviewText.trim() || undefined, authorUsername: me },
      { onSuccess, onError },
    );
  };
  const feedbackAction = collectPrivateFeedback ? "Send private feedback" : "Write a review";

  // ── 5. TRANSLATION — caption/description translate toggle ────────────
  const descText = ((full ?? listPreview) as any)?.description ?? "";
  const {
    displayText: translatedDescription,
    isTranslated: isDescriptionTranslated,
    translate: translateDescription,
    showOriginal: showOriginalDescription,
  } = useContentTranslation(`event-${eventId}-description`, descText, "en");
  // Only offer translation when the description is detectably non-English —
  // same gate as the native feed/event cards.
  const showTranslate = shouldShowTranslateButton(descText, "en");
  const handleToggleTranslate = () => {
    if (isDescriptionTranslated) {
      showOriginalDescription();
      setTranslated(false);
    } else {
      void translateDescription();
      setTranslated(true);
    }
  };

  // ── 6. PROMOTION — open the promote-event sheet (host only) ──────────
  const openPromotionSheet = usePromotionStore((s) => s.openSheet);

  // ── 7. LOCKED TIERS — "Have a code?" unlock. The code is validated
  //    SERVER-side (ticketTypesApi.unlockTier → `unlock-ticket-tier` edge fn,
  //    a payments-wave seam); we never compare against a fetched unlock_code.
  const unlockedSet = new Set(unlockedTierIds);
  const handleUnlockSubmit = async () => {
    const code = unlockCodeInput.trim();
    if (!code || unlockBusy || !eventId) return;
    setUnlockBusy(true);
    setUnlockError(null);
    const { tierIds, error } = await ticketTypesApi.unlockTier(eventId, code);
    setUnlockBusy(false);
    if (error || tierIds.length === 0) {
      setUnlockError(error || "That code didn't unlock a tier.");
      return;
    }
    addUnlockedTierIds(tierIds);
    setUnlockOpen(false);
    setUnlockCodeInput("");
    showToast("success", "Unlocked", "A hidden tier is now available.");
  };

  const resolving = eventDetailIsResolving({
    hasResolvedId: !!resolvedId,
    hasSlug: !!slug,
    detail: eventQuery,
    isTokenRoute: isEventShareToken(slug),
    token: tokenQuery,
    list: eventsQuery,
    index: slugIndexQuery,
  });
  const retryEvent = () => {
    if (resolvedId) {
      void eventQuery.refetch();
    } else if (isEventShareToken(slug)) {
      void tokenQuery.refetch();
    } else {
      void eventsQuery.refetch();
      void slugIndexQuery.refetch();
    }
  };
  // isHost and the callback below BOTH sit above the guards now. The
  // callback is a hook, and it used to run only after `if (!e) return` —
  // so the render where the event resolved called one hook more than the
  // render before it and React threw.
  const isHost = !!me && me === e?.host?.username;

  /**
   * Door tools, from the server's role ladder rather than event ownership.
   *
   * Web had NO entry point to the organizer dashboard or the scanner at all —
   * both screens existed and neither was reachable from the UI, so a host on a
   * phone had no way to open the thing they were standing at the door to use.
   *
   * Role, not `isHost`, because the native screen gates its Scanner button on
   * ownership and therefore hides it from every `scanner`-role staffer — the
   * exact people the role was created for. A hired door person is not the host
   * and never will be.
   */
  const { role: doorRole } = useEventRole(eventId);
  const mayScan = canScanTickets(doorRole);
  const mayManage = isHost || canViewFullRoster(doorRole);
  const mayEdit = canEditEvent(doorRole);

  // Event Lynk waiting room. Host = owner or accepted admin/editor
  // co-organizer, the server's rule; the server re-checks on every call.
  const mayHostLynk = isHost || canHostEventLynk(doorRole);
  const lynkHost = useEventLynkHost(Number(eventId), mayHostLynk && !!e?.lynkRoomId);

  // Promoters get their own door back to the promoter dashboard — the
  // payout-setup screen must always be reachable, not just from the push
  // notification that says they were added.
  const promoterEventId = parseInt(eventId || "0", 10);
  const promoterSelfQuery = useQuery({
    queryKey: ["promoter-self", promoterEventId],
    queryFn: () => promotersApi.me(promoterEventId),
    enabled: isAuthenticated && Number.isFinite(promoterEventId) && promoterEventId > 0,
    staleTime: 60_000,
    retry: false,
  });
  const isPromoter = promoterSelfQuery.data?.isPromoter === true;

  const lynkEntry = useEventLynkEntry({
    eventId, roomId: e?.lynkRoomId, viewerId: userId, mayHost: mayHostLynk,
    start: lynkHost.start,
    navigate: (roomId) => router.push(`/feed/sneaky-lynk/room/${roomId}${mayHostLynk ? "?isHost=1" : ""}`),
    onError: (message) => showToast("error", "Couldn't open the Lynk", message),
  });
  const openEventLynk = lynkEntry.open;

  if (!e && resolving) return <Centered>Loading…</Centered>;
  if (!e) {
    // Missing, private and failed anonymous reads get the same neutral state.
    // A completed null result is not still loading or evidence of an auth gate.
    if (!userId) {
      return (
        <Centered>
          <span className="flex flex-col items-center gap-3 text-center">
            <span>
              This event is unavailable. It may no longer be public, or it
              couldn&apos;t be loaded.
            </span>
            <button
              type="button"
              onClick={retryEvent}
              className="rounded-xl bg-[#a855f7] px-6 py-3 text-sm font-semibold text-white"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => router.push("/events")}
              className="text-white/80 underline underline-offset-4"
            >
              Browse events
            </button>
          </span>
        </Centered>
      );
    }
    // A cancelled event is deliberately unreachable by slug now, but "not
    // found" is the wrong answer for the person most likely to arrive here —
    // someone who bookmarked the link or holds a ticket. Name what happened,
    // and give them a way onward instead of a dead end.
    return (
      <Centered>
        <span className="flex flex-col items-center gap-3 text-center">
          <span>
            {slugResolvesOnlyToHiddenEvent(slugIndex ?? [], slug)
              ? "This event has been cancelled. If you bought a ticket, it's still in your tickets."
              : "Event not found"}
          </span>
          <button
            type="button"
            onClick={() => router.push("/events")}
            className="text-white/80 underline underline-offset-4"
          >
            Browse events
          </button>
        </span>
      </Centered>
    );
  }


  const { videoUrl: coverVideoUrl, posterUrl: coverPosterUrl } = coverFor(e);
  const yt = ytId(e.youtubeVideoUrl || e.youtubeUrl);
  const lineup: string[] = Array.isArray(e.lineup) ? e.lineup : [];
  const perks: string[] = Array.isArray(e.perks) ? e.perks : [];
  const tags: string[] = Array.isArray(e.tags) ? e.tags : [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tiers: any[] = Array.isArray(e.ticketTiers) ? e.ticketTiers : [];
  // Buyer-facing tier visibility (v2 tier model): hidden tiers NEVER render;
  // locked tiers collapse into the "Have a code?" affordance until the server
  // unlocks them. Live ticket_types rows are authoritative for the flags; the
  // event payload's copy is the fallback for older aggregates.
  const liveList = liveTicketTypes as TicketTypeRecord[];
  const guestPurchaseInput = {
    event: full,
    eventPending: eventQuery.isPending || (!full && eventQuery.isFetching),
    eventError: eventQuery.isError,
    tiers: Array.isArray(ticketTypesQuery.data) ? liveList.filter(t => !isLinkedProduct(t)) : undefined,
    tiersPending:
      ticketTypesQuery.isPending ||
      (ticketTypesQuery.isFetching &&
        (ticketTypesQuery.isError || liveList.length === 0)),
    tiersError: ticketTypesQuery.isError,
    unlockedTierIds: unlockedSet,
  };
  const guestPurchase = resolveGuestPurchase(guestPurchaseInput);
  // The highlighted choice and the adjacent purchase action share one source
  // of truth. Never replace an explicit choice silently if its stock changes.
  const requestedPurchase = selectedTierId
    ? resolveGuestPurchase({ ...guestPurchaseInput, selectedTierId })
    : guestPurchase;
  const selectedPurchase = requestedServiceTierId && selectedTierId === requestedServiceTierId &&
    requestedPurchase.kind === "checkout" && (requestedPurchase.tier.category !== "service" ||
      String(requestedPurchase.tier.event_id) !== eventId)
      ? { kind: "unavailable" as const }
      : requestedPurchase;
  const selectedCheckoutTier =
    selectedPurchase.kind === "checkout" ? selectedPurchase.tier : undefined;
  const displayedSelectionId = selectedTierId ?? selectedCheckoutTier?.id;
  const selectedAllowance = selectedCheckoutTier ? ticketPurchaseAllowance(selectedCheckoutTier, ownedTickets) : 0;
  const retryGuestTickets = () => {
    retryEvent();
    void ticketTypesQuery.refetch();
  };
  const openGuestPurchase = (selectedId?: string) => {
    const auth = useAuthStore.getState();
    if (!auth._hasHydrated || webEventPurchaseRoute(auth.isAuthenticated, full) !== "guest") return;
    const purchase = resolveGuestPurchase({
      ...guestPurchaseInput,
      selectedTierId: selectedId,
    });
    if (purchase.kind === "rsvp") {
      openGuestRsvp(eventId, e.title ?? "Event");
    } else if (purchase.kind === "checkout") {
      openGuestCheckout({
        eventId,
        eventTitle: e.title ?? "Event",
        tierId: String(purchase.tier.id),
        tierName: purchase.tier.name,
        priceCents: tierDisplayPriceCents(purchase.tier),
      });
    }
  };
  const liveById = (tid: unknown) =>
    liveList.find((lt) => String(lt.id) === String(tid));
  // A successful catalog read owns membership as well as tier flags. Deleted
  // rows must not survive in the older event aggregate. Keep display-only
  // aggregate fallback only before catalog data exists; checkout stays gated
  // above. Retained successful data stays authoritative during refresh/errors.
  const hasAuthoritativeCatalog = Array.isArray(ticketTypesQuery.data);
  const displayTiers = [
    ...tiers.filter((tier) => !hasAuthoritativeCatalog || liveById(tier.id)),
    ...liveList.filter((live) => !tiers.some((t) => String(t.id) === String(live.id))),
  ];
  // A live null start also overrides an older delayed date in the aggregate.
  const { visible: buyerVisibleTiers, hasLockedTiers } = filterBuyerVisibleTiers(
    displayTiers.map((tier) => ({ ...tier, ...liveById(tier.id) })).filter(t => !isLinkedProduct(t)),
    unlockedSet,
    saleNow,
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const attendeeAvatars: any[] = showGoing && Array.isArray(e.attendeeAvatars)
    ? e.attendeeAvatars
    : [];
  // Normalized for GoingAccordion — the RPC has shipped the photo URL under
  // `avatar`, `image`, and `url` depending on version; accept all three.
  const goingAttendees = attendeeAvatars.map((a: any, i: number) => ({
    id: String(a.id || a.username || `attendee-${i}`),
    username: a.username || "",
    avatar: a.avatar || a.image || a.url || "",
    initials: a.initials || "",
    color: "#3b82f6",
  }));
  const going = publicEventAttendanceCount(e);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reviews: any[] = Array.isArray(e.topReviews) ? e.topReviews : [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const comments: any[] = Array.isArray(e.topComments) ? e.topComments : [];
  const avgRating = Number(e.averageRating) || 0;
  const reviewCount = Number(e.reviewCount) || reviews.length;
  // Gallery photos routed through the resolver: resolvePosterUrl never yields a
  // video URL and returns null for HEIC/unsupported, so videos + dead Live-Photo
  // rows drop out honestly (subsumes the old `type !== "video"` + VIDEO_RE guard)
  // and a browser-safe <img> URL is guaranteed for the rest.
  const gallery: string[] = (Array.isArray(e.images) ? e.images : [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((m: any) => resolvePosterUrl({ url: m?.url, type: m?.type }))
    .filter((u: string | null): u is string => !!u);
  const countdown = (() => {
    // `fullDate` FIRST. `e.date` is the day-of-month chip the event CARD
    // draws ("18"), not a date — `new Date("18")` is either invalid or the
    // year 2018, and since it is truthy the real ISO value was never reached.
    // Every other screen already orders these correctly; this one rendered
    // "Date TBA" on an event that has a date.
    const start = new Date(e.fullDate || e.date || "");
    if (Number.isNaN(start.getTime())) return "";
    const ms = start.getTime() - Date.now();
    if (ms <= 0) return "";
    const days = Math.floor(ms / 86_400_000);
    const hrs = Math.floor((ms % 86_400_000) / 3_600_000);
    const mins = Math.floor((ms % 3_600_000) / 60_000);
    return days > 0 ? `${days}d ${hrs}h` : hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  })();
  const mapEmbed =
    e.locationLat && e.locationLng
      ? `https://maps.google.com/maps?q=${e.locationLat},${e.locationLng}&z=15&output=embed`
      : e.location
        ? `https://maps.google.com/maps?q=${encodeURIComponent(e.location)}&z=14&output=embed`
        : null;

  const share = async () => {
    setMenuOpen(false);
    // A private event has no shareable link: can_view_event refuses anyone
    // without an event_invites row, so a copied URL opens a refusal for every
    // recipient. The host shares by inviting guests instead.
    if (e?.visibility === "private") {
      if (isHost) {
        setInviteOpen(true);
      } else {
        showToast(
          "info",
          "Private event",
          "Only the host can invite guests to this event.",
        );
      }
      return;
    }
    // Canonical path, not the route we happen to be mounted on: this screen
    // serves BOTH /events/[slug] and /feed/events/[id], and on the id route
    // `slug` is "" — the old template minted a bare /events/ link that opened
    // the list, not this event. link_only keeps its token lane; everything
    // else shares /e/<id>, matching shareUrls.event and already-shared links.
    const url = `https://dvntapp.live${eventSharePath({
      id: e.id,
      visibility: e.visibility,
      shareSlug: e.shareSlug,
    })}`;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((navigator as any).share) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (navigator as any).share({ title: e.title, url });
      } else {
        await navigator.clipboard.writeText(url);
      }
    } catch {
      /* cancelled */
    }
  };

  const mapsHref =
    e.locationLat && e.locationLng
      ? `https://maps.google.com/?q=${e.locationLat},${e.locationLng}`
      : e.location
        ? `https://maps.google.com/?q=${encodeURIComponent(e.location)}`
        : null;

  // ── WS-9 host lifecycle/destructive actions (web parity with the native
  //    action sheet). Owner-gated (isHost) + status-aware. Cancel loops the
  //    resumable event-cancel fn via eventsApi.cancelEventWithRefunds;
  //    Postpone/Resume are reversible; Delete is blocked server-side once
  //    tickets exist and routes the host to Cancel. ──────────────────────
  const status: string | undefined = e.status;
  const isCancelledEvent = status === "cancelled";
  const isPostponedEvent = status === "postponed";

  // Duplicate → clone scalars + tiers + add-ons into the create-event draft
  // as fresh unsaved rows, then open the create flow (WS-9, item 2).
  const handleDuplicate = async () => {
    setMenuOpen(false);
    try {
      const draft = await eventsApi.buildDuplicateDraft(eventId);
      const store = useCreateEventStore.getState();
      store.resetDraft();
      store.setTitle(e.title || "");
      store.setDescription(e.description || "");
      store.setLocation(e.location || "");
      if (e.locationName || e.location) {
        store.setLocationData({
          name: e.locationName || e.location || "",
          latitude: e.locationLat,
          longitude: e.locationLng,
          address: e.locationAddress,
        });
      }
      store.setIsOnline(e.locationType === "virtual" || !!e.isOnline);
      const galleryUrls: string[] = (Array.isArray(e.images) ? e.images : [])
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((m: any) => m?.url)
        .filter((u: unknown): u is string => typeof u === "string" && u.length > 0);
      store.setEventImages(galleryUrls);
      if (e.flyerVideoUrl) {
        store.setFlyerImage(e.flyerVideoUrl);
        store.setFlyerMediaType("video");
        store.setFlyerFallbackImage(e.flyerImageUrl || e.image || null);
      } else if (e.flyerImageUrl || e.image) {
        store.setFlyerImage(e.flyerImageUrl || e.image);
        store.setFlyerMediaType("image");
      }
      // Only carry a future date — a duplicated past event must not default
      // to an unbookable date.
      const srcDate = e.fullDate || e.date ? new Date(e.fullDate || e.date) : null;
      if (srcDate && !Number.isNaN(srcDate.getTime()) && srcDate.getTime() > Date.now()) {
        // The create store holds the wall clock; reopen it in the source
        // event's zone so a 9 PM Pacific event copies as 9 PM Pacific.
        const srcTz =
          normalizeTimeZone((e as any).event_tz ?? (e as any).eventTz) ?? deviceTimeZone();
        store.setEventTz(srcTz);
        store.setEventDate(zonedIsoToLocalIso(srcDate.toISOString(), srcTz));
        if (e.endDate) store.setEndDate(zonedIsoToLocalIso(e.endDate, srcTz) || null);
      }
      if (e.maxAttendees) store.setMaxAttendees(String(e.maxAttendees));
      if (e.visibility) store.setVisibility(e.visibility);
      if (e.ageRestriction) store.setAgeRestriction(e.ageRestriction);
      store.setIsNsfw(!!e.nsfw);
      store.setTicketingEnabled(
        !!e.ticketingEnabled || draft.ticketTiers.length > 0,
      );
      store.setDressCode(e.dressCode || "");
      store.setDoorPolicy(e.doorPolicy || "");
      store.setLineup(Array.isArray(e.lineup) ? e.lineup : []);
      store.setPerks(Array.isArray(e.perks) ? e.perks : []);
      // NEW (WS-9): tiers + add-ons cloned as fresh unsaved draft rows.
      store.setTicketTiers(draft.ticketTiers);
      store.setAddons(draft.addons);
      store.setCurrentStep(0);
      router.push("/feed/events/create");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || "");
      showToast("error", "Couldn't duplicate", msg || "Try again in a moment.");
    }
  };

  const handleCancel = async () => {
    if (hostActionBusy) return;
    setHostActionBusy(true);
    try {
      const result = await eventsApi.cancelEventWithRefunds(eventId);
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
      setHostAction(null);
      showToast(
        result.refundsFailed > 0 ? "warning" : "success",
        "Event cancelled",
        `${refundLine}${failedLine}`.trim() || "Done.",
      );
      router.back();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || "");
      showToast("error", "Couldn't cancel", msg || "Try again in a moment.");
    } finally {
      setHostActionBusy(false);
    }
  };

  const handlePostpone = async () => {
    if (hostActionBusy) return;
    setHostActionBusy(true);
    try {
      await eventsApi.postponeEvent(eventId);
      propagateEntity(queryClient, "event", eventId, { status: "postponed" });
      queryClient.invalidateQueries({ queryKey: eventKeys.all });
      setHostAction(null);
      showToast(
        "success",
        "Event postponed",
        "Attendees have been notified. Tickets remain valid.",
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || "");
      showToast("error", "Couldn't postpone", msg || "Try again in a moment.");
    } finally {
      setHostActionBusy(false);
    }
  };

  const handleResume = async () => {
    if (hostActionBusy) return;
    setHostActionBusy(true);
    try {
      await eventsApi.resumeEvent(eventId);
      propagateEntity(queryClient, "event", eventId, { status: "active" });
      queryClient.invalidateQueries({ queryKey: eventKeys.all });
      setHostAction(null);
      showToast("success", "Event resumed", "You're back on.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || "");
      showToast("error", "Couldn't resume", msg || "Try again in a moment.");
    } finally {
      setHostActionBusy(false);
    }
  };

  const handleDelete = async () => {
    if (hostActionBusy) return;
    setHostActionBusy(true);
    try {
      await deleteEventMutation.mutateAsync(eventId);
      setHostAction(null);
      showToast("success", "Event deleted", "");
      router.back();
    } catch (err: unknown) {
      // Server/client guard: paid tickets exist → route to the safe path.
      const msg = err instanceof Error ? err.message : String(err || "");
      if (/ticket/i.test(msg)) {
        setHostAction("delete_blocked");
        return;
      }
      showToast("error", "Couldn't delete", msg || "Try again in a moment.");
    } finally {
      setHostActionBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#02030A] text-white">
      <div className="mx-auto max-w-[680px] pb-28">
        {/* Cover + back + menu */}
        <div className="relative" style={{ backgroundColor: coverColor }}>
          {coverVideoUrl ? (
            <video
              src={coverVideoUrl}
              poster={coverPosterUrl ?? undefined}
              autoPlay
              muted
              loop
              playsInline
              className="mx-auto w-full max-w-sm object-contain"
              style={{ aspectRatio: EVENT_FLYER_ASPECT }}
            />
          ) : coverPosterUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coverPosterUrl} alt={e.title} className="w-full aspect-video object-cover" />
          ) : (
            <div className="w-full aspect-video bg-white/[0.06]" />
          )}
          <button
            onClick={() => router.back()}
            aria-label="Back"
            className="absolute top-3 left-3 w-9 h-9 rounded-xl bg-black/50 backdrop-blur flex items-center justify-center"
          >
            <ArrowLeft size={20} color="#fff" />
          </button>
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="More"
            className="absolute top-3 right-3 w-9 h-9 rounded-xl bg-black/50 backdrop-blur flex items-center justify-center"
          >
            <MoreHorizontal size={20} color="#fff" />
          </button>
          {menuOpen ? (
            <>
              <button
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
                className="fixed inset-0 z-40 cursor-default"
              />
              <div className="absolute right-3 top-14 z-50 w-48 rounded-xl border border-white/12 bg-[#0b0d16] py-1 shadow-2xl">
                <MenuItem
                  Icon={Share2}
                  label={
                    e?.visibility === "private" && isHost
                      ? "Invite guests"
                      : "Share event"
                  }
                  onClick={share}
                />
                <ShareEventToStoryMenuItem event={e} onShared={() => setMenuOpen(false)} />
                {/* 5. TRANSLATION — toggle the About copy via useContentTranslation. */}
                {showTranslate ? (
                  <MenuItem
                    Icon={Languages}
                    label={
                      isDescriptionTranslated
                        ? "Show original"
                        : "Translate event"
                    }
                    onClick={() => {
                      setMenuOpen(false);
                      handleToggleTranslate();
                    }}
                  />
                ) : null}
                {mayEdit ? (
                  <MenuItem
                    Icon={Pencil}
                    label="Edit event"
                    onClick={() => router.push(`/feed/events/${eventId}/edit`)}
                  />
                ) : null}
                {/* 6. PROMOTION — host-only; opens the promotion sheet store. */}
                {isHost ? (
                  <MenuItem
                    Icon={Megaphone}
                    label="Promote event"
                    onClick={() => {
                      setMenuOpen(false);
                      openPromotionSheet(
                        eventId,
                        e.title ?? "Event",
                        e.image ?? e.coverImageUrl ?? null,
                        e.flyerVideoUrl ?? null,
                      );
                    }}
                  />
                ) : null}
                {/* WS-9 host lifecycle/destructive actions — owner-gated,
                    status-aware. Confirms route through Zustand dialog state. */}
                {isHost ? (
                  <>
                    <div className="my-1 h-px bg-white/10" />
                    <MenuItem
                      Icon={Copy}
                      label="Duplicate event"
                      onClick={handleDuplicate}
                    />
                    {isPostponedEvent ? (
                      <MenuItem
                        Icon={RotateCcw}
                        label="Resume event"
                        onClick={() => {
                          setMenuOpen(false);
                          setHostAction("resume");
                        }}
                      />
                    ) : !isCancelledEvent ? (
                      <MenuItem
                        Icon={CalendarX2}
                        label="Postpone event…"
                        onClick={() => {
                          setMenuOpen(false);
                          setHostAction("postpone");
                        }}
                      />
                    ) : null}
                    {!isCancelledEvent ? (
                      <MenuItem
                        Icon={Ban}
                        label="Cancel event…"
                        destructive
                        onClick={() => {
                          setMenuOpen(false);
                          setHostAction("cancel");
                        }}
                      />
                    ) : null}
                    {!isCancelledEvent ? (
                      <MenuItem
                        Icon={Trash2}
                        label="Delete event…"
                        destructive
                        onClick={() => {
                          setMenuOpen(false);
                          setHostAction("delete");
                        }}
                      />
                    ) : null}
                  </>
                ) : null}
                <MenuItem Icon={Flag} label="Report" onClick={() => setMenuOpen(false)} />
              </div>
            </>
          ) : null}
        </div>

        <div className="px-4 pt-4">
          <div className="flex items-center gap-1.5 text-[#379ED8] text-sm font-semibold">
            <Calendar size={15} />
            {fmt(
              e.fullDate || e.date,
              (e as any).event_tz ?? (e as any).eventTz,
              (e as any).is_online ?? (e as any).isOnline,
            )}
          </div>
          <h1 className="text-2xl font-extrabold mt-1 leading-tight">{e.title}</h1>
          {/* Host-only: hidden, or not public until publish_at. Nobody else
              can open the event, so nobody else needs telling. */}
          {isHost && publicationBadge(e as any) ? (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#C084FC]/40 bg-[#C084FC]/10 px-3 py-1 text-[13px] font-semibold text-[#C084FC]">
              <EyeOff size={14} aria-hidden />
              {publicationBadge(e as any)}
            </div>
          ) : null}
          {e.location ? (
            <div className="flex items-center gap-1.5 text-white/60 text-sm mt-2">
              <MapPin size={15} />
              {e.location}
            </div>
          ) : null}

          {/* host + price/going */}
          <div className="flex items-center justify-between mt-4">
            {e.host?.username ? (
              <button
                onClick={() => router.push(`/profile/${e.host.username}`)}
                className="flex items-center gap-2"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={e.host.avatar}
                  alt=""
                  className="w-8 h-8 rounded-xl object-cover bg-white/10"
                />
                <span className="text-sm text-white/80">
                  Hosted by{" "}
                  <span className="font-semibold text-white">@{e.host.username}</span>
                </span>
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              {/* 3. LIKE — real useToggleEventLike mutation. */}
              <button
                onClick={handleToggleLike}
                disabled={toggleLike.isPending}
                aria-label={isLiked ? "Unlike event" : "Like event"}
                aria-pressed={isLiked}
                className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center disabled:opacity-50"
              >
                <Heart
                  size={18}
                  color={isLiked ? "#f43f5e" : "#fff"}
                  fill={isLiked ? "#f43f5e" : "transparent"}
                />
              </button>
              {publicAdmissionLabel ? (
                <span className="px-3 py-1 rounded-lg bg-white/10 text-sm font-medium">
                  {publicAdmissionLabel}
                </span>
              ) : null}
            </div>
          </div>

          {/* Countdown */}
          {countdown ? (
            <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] py-3 text-center">
              <div className="text-white/50 text-xs uppercase tracking-wider">
                Starts in
              </div>
              <div className="text-xl font-extrabold mt-0.5">{countdown}</div>
            </div>
          ) : null}

          {/* Door tools — the entry point web did not have at all.
              Above the buy/RSVP CTA, not below it and not in the overflow
              menu: someone who can scan opened this page to work the door, and
              making them scroll past "RSVP" to find it is the wrong order.
              Scanner shows for anyone the server says may scan, so hired door
              staff can reach it; the dashboard stays at editor and above. */}
          {mayScan || mayManage ? (
            <div className="mt-4 flex gap-2">
              {mayManage ? (
                <button
                  type="button"
                  onClick={() => router.push(`/feed/events/${eventId}/organizer`)}
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 text-[15px] font-semibold text-white active:bg-white/10"
                >
                  <LayoutDashboard size={17} color="#8A40CF" />
                  Dashboard
                </button>
              ) : null}
              {mayScan ? (
                <button
                  type="button"
                  onClick={() => router.push(`/feed/events/${eventId}/scanner`)}
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-white text-[15px] font-semibold text-black active:scale-[0.98]"
                >
                  <ScanLine size={17} color="#000" />
                  Scan tickets
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Promoter door — code, earnings, payout setup. Always reachable
              here for a linked promoter, not only via the "you were added"
              notification. */}
          {isPromoter ? (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => router.push(`/feed/events/${eventId}/promoter`)}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#8A40CF]/60 text-[15px] font-semibold text-white active:bg-white/10"
              >
                <Megaphone size={17} color="#C084FC" />
                My promoter dashboard
              </button>
            </div>
          ) : null}

          <div
            ref={ticketSectionRef}
            tabIndex={guestCheckoutSectionRequested ? -1 : undefined}
            className={guestCheckoutSectionRequested ? "scroll-mt-24" : undefined}
            data-testid="event-purchase"
            role="group"
            aria-label="Ticket selection and purchase"
          >
            {guestCheckoutSectionRequested && authHydrated && purchaseRoute === "guest" ? (
              <p className="mt-4 text-sm font-medium text-white/75">Get tickets without a DVNT account.</p>
            ) : null}
            {/* Choose a ticket here, then continue with the adjacent action.
                Selection alone does not open a second purchase flow. The live
                ticket_types query (useTicketTypes) is the source of truth for
                sold-out + the real UUID id checkout needs; falls back to the
                event payload tiers for display only. */}
            {buyerVisibleTiers.length > 0 || hasLockedTiers ? (
              <Section title="Tickets">
                <div className="flex flex-col gap-2">
                  {buyerVisibleTiers.map((t, i) => {
                    // Resolve the live tier so we get sold-out + the real id.
                    const live = (liveTicketTypes as TicketTypeRecord[]).find(
                      (lt) => String(lt.id) === String(t.id),
                    );
                    const tperks = ticketTierBenefits(live ?? t);
                    const tierId = String(live?.id ?? t.id ?? i);
                    const tierPriceLabel = formatPublicAdmissionTier(publicAdmission, tierId);
                    const soldOut = live
                      ? tierAvailable(live) <= 0
                      : false;
                    const isSelected = displayedSelectionId === tierId;
                    const tierPurchase = resolveGuestPurchase({
                      ...guestPurchaseInput,
                      selectedTierId: String(t.id),
                    });
                    const tierUnavailable = tierPurchase.kind !== "checkout";
                    const atLimit = !!live && ticketPurchaseAllowance(live, ownedTickets) <= 0 && !soldOut;
                    return (
                      <button
                        key={t.id ?? i}
                        type="button"
                        data-testid={`ticket-tier-${tierId}`}
                        aria-pressed={isSelected}
                        disabled={soldOut || atLimit || ownershipUnknown || tierUnavailable || eventSalesClosed(e) || isCancelledEvent}
                        onClick={() => {
                          setSelectedTierId(tierId);
                          // A different tier may have a lower quantity cap.
                          setTicketQty(1);
                        }}
                        className={`w-full text-left rounded-xl border p-4 disabled:opacity-50 ${
                          isSelected
                            ? "border-[#379ED8] bg-[#379ED8]/[0.06]"
                            : "border-white/10 bg-white/[0.03]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-4">
                          <span className="min-w-0 break-words font-bold">{t.name || t.title || "Ticket"}</span>
                          <span className="shrink-0 text-[#379ED8] font-bold">
                            {soldOut ? "Sold out" : !tierUnavailable ? tierPriceLabel ?? "See total" : null}
                          </span>
                        </div>
                        {atLimit ? <p className="mt-1 text-xs text-white/50">Maximum per person reached</p> : null}
                        {(live?.category ?? t.category) === "service" ? <p className="mt-1 text-xs text-white/60">Service · Does not include event admission</p> : null}
                        {tierUnavailable && !soldOut ? (
                          <p className="mt-1 text-xs text-white/50">
                            {tierPurchase.kind === "loading"
                              ? "Loading ticket availability…"
                              : "Currently unavailable"}
                          </p>
                        ) : null}
                        {t.description ? (
                          <p className="text-white/55 text-sm mt-1">{t.description}</p>
                        ) : null}
                        {tperks.length > 0 ? (
                          <ul className="mt-2 flex flex-col gap-1">
                            {tperks.map((p, j) => (
                              <li key={j} className="text-white/70 text-sm flex items-center gap-2">
                                <span className="w-1 h-1 rounded-full bg-white/40" />
                                {p}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </button>
                    );
                  })}

                  {/* Locked tiers — "Have a code?" affordance. The code goes to
                      the server for validation; on success the unlocked tier(s)
                      appear in the list above. Never a client-side comparison. */}
                  {hasLockedTiers ? (
                    <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] p-4">
                      {!unlockOpen ? (
                        <button
                          type="button"
                          onClick={() => {
                            setUnlockError(null);
                            setUnlockOpen(true);
                          }}
                          className="flex w-full items-center gap-2 text-left text-sm font-medium text-white/70 hover:text-white"
                        >
                          <Lock size={14} color="#F5C518" />
                          Have a code? Unlock a hidden tier
                        </button>
                      ) : (
                        <div className="flex flex-col gap-2">
                          <span className="flex items-center gap-2 text-sm font-medium text-white/85">
                            <Lock size={14} color="#F5C518" /> Enter your access
                            code
                          </span>
                          <div className="flex items-center gap-2">
                            <input
                              value={unlockCodeInput}
                              onChange={(ev) =>
                                setUnlockCodeInput(ev.target.value.toUpperCase())
                              }
                              onKeyDown={(ev) => {
                                if (ev.key === "Enter") {
                                  ev.preventDefault();
                                  void handleUnlockSubmit();
                                }
                              }}
                              placeholder="ACCESS CODE"
                              autoCapitalize="characters"
                              className="flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 font-mono text-sm uppercase tracking-widest text-white placeholder:text-white/30 outline-none focus:border-[#F5C518]/60"
                            />
                            <button
                              type="button"
                              onClick={() => void handleUnlockSubmit()}
                              disabled={unlockBusy || !unlockCodeInput.trim()}
                              className="h-10 shrink-0 rounded-xl border border-[#F5C518]/40 bg-[#F5C518]/10 px-4 text-sm font-semibold text-[#F5C518] disabled:opacity-40"
                            >
                              {unlockBusy ? "…" : "Unlock"}
                            </button>
                          </div>
                          {unlockError ? (
                            <p className="text-sm text-[#FC253A]">{unlockError}</p>
                          ) : null}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              </Section>
            ) : null}

            {hasTicket ? (
              <button
                type="button"
                onClick={() => router.push(myTicketData?.id ? `/feed/ticket/${myTicketData.id}` : `/feed/ticket/${eventId}`)}
                className="w-full mt-4 h-12 rounded-xl bg-white/10 text-white font-bold flex items-center justify-center gap-2"
              >
                <Ticket size={18} color="#379ED8" /> View ticket
              </button>
            ) : null}

            {/* CTA — drives the real checkout / view-ticket / waitlist flow. */}
            {(() => {
              // Buyer-visible only: hidden tiers never sell here, locked tiers
              // join once the server unlocks them (v2 tier model).
              const sellableTiers = filterBuyerVisibleTiers(
                liveList.filter((t) => t.is_active),
                unlockedSet,
              ).visible;
              const allSoldOut =
                sellableTiers.length > 0 &&
                sellableTiers.every(
                  (t) => tierAvailable(t) <= 0,
                );
              // Free + no ticket tiers → a pure RSVP event (no checkout sheet to
              // open). Authed users RSVP directly into event_rsvps.
              const isFreeRsvp = guestPurchase.kind === "rsvp";
              const isGoing = e.userRsvpStatus === "going";

              // Old "going" rows can be missing a pass. Offer the same checked
              // issuance path rather than making the buyer cancel first.
              if (isAuthenticated && isFreeRsvp && isGoing && !hasTicket && !ownershipUnknown) {
                return <div className="mt-4 flex flex-col gap-2">
                  <CheckoutPhoneField />
                  <button type="button" onClick={confirmWebRsvp} disabled={rsvpMutation.isPending}
                    className="h-12 w-full rounded-xl bg-linear-to-r from-[#379ED8] to-[#874E9F] font-bold text-white">Get RSVP ticket</button>
                  <button type="button" onClick={() => rsvpMutation.mutate({ eventId, status: "not_going" })}
                    disabled={rsvpMutation.isPending} className="text-sm text-white/65">Cancel RSVP</button>
                </div>;
              }

              // Authed "going" → show a toggle to cancel the RSVP.
              if (isAuthenticated && isFreeRsvp && isGoing) {
                return (
                  <button
                    onClick={() =>
                      rsvpMutation.mutate({ eventId, status: "not_going" })
                    }
                    disabled={rsvpMutation.isPending}
                    className="w-full mt-4 h-12 rounded-xl border border-white/15 bg-white/[0.04] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Check size={18} color="#379ED8" /> You&apos;re going · Tap to cancel
                  </button>
                );
              }

              // Unknown beats a wrong answer. A skeleton for a moment is
              // recoverable; "RSVP" shown to someone holding two passes is the
              // bug this whole chain has been about.
              if (ownershipUnknown) {
                return (
                  <div
                    role="status"
                    aria-label="Checking your tickets"
                    className="w-full mt-4 h-12 rounded-xl bg-white/[0.06] flex items-center justify-center"
                  >
                    <span className="text-[13px] font-semibold text-white/45">
                      Checking your tickets…
                    </span>
                  </div>
                );
              }

              // Sales window closed — every checkout/RSVP rail enforces the
              // same cutoff server-side (end − 30 min), so a live button here
              // would only click through to a sales_closed error. Ticket
              // holders still get "View ticket" above; everyone else sees the
              // honest state instead of Buy/RSVP/Waitlist on a dead event.
              if (isCancelledEvent || eventSalesClosed(e)) {
                return (
                  <div className="w-full mt-4 h-12 rounded-xl bg-white/5 text-white/50 font-bold flex items-center justify-center">
                    {isCancelledEvent ? "Event cancelled" : eventEnded(e) ? "Event ended" : "Ticket sales ended"}
                  </div>
                );
              }

              if (guestPurchase.kind === "loading") {
                return (
                  <div
                    role="status"
                    className="w-full mt-4 h-12 rounded-xl bg-white/5 text-white/60 font-semibold flex items-center justify-center"
                  >
                    Loading tickets…
                  </div>
                );
              }
              if (
                guestPurchase.kind === "error" ||
                (guestPurchase.kind === "unavailable" &&
                  !(allSoldOut && full && !eventQuery.isError && !ticketTypesQuery.isError))
              ) {
                return (
                  <div className="mt-4 rounded-xl border border-white/10 p-4 text-center">
                    <p role="status" className="text-sm text-white/70">
                      {guestPurchase.kind === "error"
                        ? "Tickets couldn't be loaded. Please try again."
                        : "Tickets are currently unavailable. Please check back soon."}
                    </p>
                    <button
                      type="button"
                      onClick={retryGuestTickets}
                      disabled={ticketTypesQuery.isFetching || eventQuery.isFetching}
                      className="mt-2 text-sm font-semibold text-[#379ED8] disabled:opacity-50"
                    >
                      Try again
                    </button>
                  </div>
                );
              }

              if (allSoldOut) {
                // 2. WAITLIST — sold out → join/leave waitlist.
                return (
                  <button
                    onClick={waitlistJoined ? handleLeaveWaitlist : handleJoinWaitlist}
                    disabled={isWaitlistBusy}
                    className={`w-full mt-4 h-12 rounded-xl font-bold disabled:opacity-50 ${
                      waitlistJoined
                        ? "border border-white/15 bg-white/[0.04] text-white"
                        : "bg-linear-to-r from-[#379ED8] to-[#874E9F] text-white"
                    }`}
                  >
                    {isWaitlistBusy
                      ? "Working…"
                      : waitlistJoined
                        ? "Leave waitlist"
                        : "Join waitlist · Sold out"}
                  </button>
                );
              }

              // 1. TICKETS — open the checkout sheet (or RSVP for free events).
              const openCheckout = () => {
                if (!selectedCheckoutTier || selectedAllowance <= 0) return;
                setSelectedTierId(String(selectedCheckoutTier.id));
                setCheckoutOpen(true);
              };
              return (
                <>
                {isAuthenticated && isFreeRsvp ? <div className="mt-4"><CheckoutPhoneField /></div> : null}
                <button
                  onClick={() => {
                    const auth = useAuthStore.getState();
                    if (!auth._hasHydrated) return;
                    const route = webEventPurchaseRoute(auth.isAuthenticated, full);
                    if (route === "sign-in") {
                      router.push(webEventPurchaseLogin(eventId, searchParams));
                      return;
                    }
                    // Eligible public events still allow checkout without an account.
                    if (route === "guest") {
                      openGuestPurchase(isFreeRsvp ? undefined : selectedCheckoutTier?.id);
                      return;
                    }
                    // B3: first age-gated action triggers the verify interstitial.
                    if (
                      needsAgeVerification(
                        (e as any).ageRestriction,
                        verificationStatus,
                      )
                    ) {
                      onboardingCheckpoint("verification.triggered", {
                        surface: "event_detail",
                      });
                      setVerifyOpen(true);
                      return;
                    }
                    // Authed: free tier-less event → RSVP; else open checkout.
                    if (isFreeRsvp) {
                      confirmWebRsvp();
                      return;
                    }
                    gateAuth(openCheckout);
                  }}
                  disabled={!authHydrated || (isFreeRsvp ? rsvpMutation.isPending : !selectedCheckoutTier || selectedAllowance <= 0)}
                  data-testid="event-purchase-action"
                  className="w-full mt-4 h-12 rounded-xl bg-linear-to-r from-[#379ED8] to-[#874E9F] text-white font-bold disabled:opacity-50"
                >
                  {purchaseRoute === "sign-in" && (isFreeRsvp || selectedAllowance > 0)
                    ? (isFreeRsvp ? "Sign in to RSVP" : "Sign in to get tickets")
                    : isFreeRsvp
                    ? "RSVP"
                    : !selectedCheckoutTier
                      ? "Select an available ticket"
                      : selectedAllowance <= 0
                        ? "Maximum per person reached"
                        : hasTicket
                          ? "Buy additional tickets"
                          : tierDisplayPriceCents(selectedCheckoutTier) === 0
                            ? "Get free ticket"
                            : "Get tickets"}
                </button>
                </>
              );
            })()}

            {/* TICKETS NOT YET ON SALE — parity with native's "Sale Starts" card.
                A PAID event with no tier rows rendered nothing here on web: no
                tiers, no CTA, no explanation, so the page read as though the
                event had no tickets rather than tickets that had not opened yet.
                Free events keep the normal RSVP CTA — gating a free RSVP behind
                tier setup is the polish bug native already fixed.
                Hidden once the viewer holds a ticket: telling someone
                "Tickets coming soon" directly under their own "View ticket"
                button reads as a bug. */}
            {!isCancelledEvent &&
            !hasTicket &&
            (isAuthenticated || guestPurchase.kind === "unavailable") &&
            displayTiers.length === 0 &&
            (Number(e.price) || 0) > 0 ? (
              <TicketsOpeningSoonCard
                saleStart={(e as any).ticketSaleStart ?? null}
                notifyEnabled={saleNotifyOn}
                onToggleNotify={handleToggleSaleNotify}
              />
            ) : null}
          </div>

          {/* Upgrade affordance — only when the user holds a ticket and a
              higher tier is available (4. useTicketUpgradeOptions). */}
          {hasTicket && upgradeOptions.length > 0 ? (
            <Section title="Upgrade your ticket" Icon={ArrowUpCircle}>
              <div className="flex flex-col gap-2">
                {upgradeOptions.map((opt) => (
                  <button
                    key={opt.tier.id}
                    disabled={!opt.available || isUpgradePending}
                    onClick={() => setUpgradeTierId(String(opt.tier.id))}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-4 text-left disabled:opacity-50"
                  >
                    <div>
                      <div className="font-bold">{opt.tier.name}</div>
                      <div className="text-white/50 text-sm">
                        {opt.available ? "Available" : "Sold out"}
                      </div>
                    </div>
                    <span className="text-[#379ED8] font-bold">
                      +${(opt.diffCents / 100).toFixed(0)}
                    </span>
                  </button>
                ))}
              </div>
            </Section>
          ) : null}

          {/* Entry window */}
          {e.entryWindow ? (
            <Section title="Entry window" Icon={Clock}>
              <p className="text-white/85 text-[15px]">{e.entryWindow}</p>
            </Section>
          ) : null}

          {/* About — with translate toggle (5. useContentTranslation). */}
          {e.description ? (
            <Section title="About">
              <p className="text-white/85 text-[15px] leading-relaxed whitespace-pre-wrap">
                {isDescriptionTranslated ? translatedDescription : e.description}
              </p>
              {showTranslate ? (
                <button
                  onClick={handleToggleTranslate}
                  className="mt-2 inline-flex items-center gap-1.5 text-[#379ED8] text-sm font-medium"
                >
                  <Languages size={14} />
                  {isDescriptionTranslated ? "Show original" : "Translate"}
                </button>
              ) : null}
            </Section>
          ) : null}

          {/* Video — React YouTube facade (loads the player on click). */}
          {yt ? (
            <Section title="Video">
              {/* The box owns the 16:9, so the player scales with the column
                  instead of sitting at whatever height the library's own
                  padding trick resolved to. `dvnt-yt` makes the embed fill this
                  box and cancels that padding — see globals.css. */}
              <div
                className="rounded-xl overflow-hidden bg-black"
                style={{ aspectRatio: "16 / 9" }}
              >
                <LiteYouTubeEmbed
                  id={yt}
                  title="Event video"
                  wrapperClass="yt-lite dvnt-yt"
                />
              </div>
            </Section>
          ) : null}

          {e.lynkRoomId ? (
            <Section title="Sneaky Lynk" Icon={Radio}>
              <EventLynkCard roomId={e.lynkRoomId} signedIn={isAuthenticated}
                mayHost={mayHostLynk} view={lynkHost.view} isLoading={lynkHost.isLoading}
                isError={lynkHost.isError} isLive={lynkHost.isLive} isTerminal={lynkHost.isTerminal}
                isOpening={lynkEntry.isOpening}
                onOpen={() => {
                  if (!isAuthenticated) {
                    router.push(loginPathWithReturn(`/feed/sneaky-lynk/room/${e.lynkRoomId}`));
                    return;
                  }
                  void openEventLynk();
                }}
                onRetry={() => void lynkHost.refetch()} />
            </Section>
          ) : null}

          {/* Lineup */}
          {lineup.length > 0 ? (
            <Section title="Lineup" Icon={Music2}>
              <div className="flex flex-wrap gap-2">
                {lineup.map((name, i) => (
                  <span
                    key={i}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-sm"
                  >
                    {name}
                  </span>
                ))}
              </div>
            </Section>
          ) : null}

          {/* Photos */}
          {gallery.length > 0 ? (
            <Section title="Photos" Icon={ImageIcon}>
              <div className="grid grid-cols-3 gap-1.5">
                {gallery.map((url, i) => (
                  <button
                    key={i}
                    onClick={() => openAt(gallery.map((u) => ({ url: u })), i)}
                    className="relative aspect-square rounded-lg overflow-hidden bg-white/[0.06]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={url}
                      alt=""
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            </Section>
          ) : null}

          {/* What's included */}
          {perks.length > 0 ? (
            <Section title="What's included" Icon={Sparkles}>
              <ul className="flex flex-col gap-1.5">
                {perks.map((p, i) => (
                  <li key={i} className="flex items-center gap-2 text-white/85 text-[15px]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#379ED8]" />
                    {p}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {/* Dress code / Door policy */}
          {e.dressCode ? (
            <Section title="Dress code" Icon={Shirt}>
              <p className="text-white/85 text-[15px]">{e.dressCode}</p>
            </Section>
          ) : null}
          {e.doorPolicy ? (
            <Section title="Door policy" Icon={DoorOpen}>
              <p className="text-white/85 text-[15px]">{e.doorPolicy}</p>
            </Section>
          ) : null}

          {/* Hidden protected events have no section, identity teaser, or prompt. */}
          {!showGoing && going != null && going > 0 ? (
            <Section title="Attendance" Icon={Users}><p className="text-white/85 text-sm">{going} going</p></Section>
          ) : null}
          {showGoing && (going != null || goingAttendees.length > 0 || !isAuthenticated) ? (
          <Section title="Who's going" Icon={Users}>
              {(going ?? 0) > 0 || goingAttendees.length > 0 || !isAuthenticated ? (
                // Same accordion as native: face pile + "N going", tap expands
                // to the full attendee grid. Logged-out gets the blurred
                // teaser + sign-in nudge from inside the component.
                <GoingAccordion
                  event={e}
                  id={eventId}
                  eventId={eventId}
                  visibility={e.visibility}
                  attendees={goingAttendees}
                  totalCount={going}
                  isLoggedIn={isAuthenticated}
                  onRequireAuth={() =>
                    router.push(loginPathWithReturn(pathname))
                  }
                  onAttendeePress={(a) =>
                    a.username
                      ? router.push(`/profile/${a.username}`)
                      : undefined
                  }
                />
              ) : (
                // Honest, not a blurred teaser: a signed-in member is not
                // being kept from anything here — there is genuinely nobody
                // yet. Teaser rows would imply hidden people.
                <p className="text-white/60 text-sm">
                  No one&apos;s going yet. Be the first to RSVP.
                </p>
              )}
            </Section>
          ) : null}

          {/* Who All Over There — ephemeral event moments (ticket holders + host) */}
          <WhoAllOverThere eventId={eventId} canUpload={isHost || hasAdmissionTicket} />

          {/* Existing Ratings & Reviews section: email links reveal, never auto-submit. */}
          {showReviewSurface ? (
          <div id="reviews" ref={reviewSectionRef} tabIndex={-1} className="scroll-mt-24 outline-none" aria-label={showPublicReviews ? "Ratings & Reviews" : "Event feedback"}>
          {feedbackMode.isError ? <button type="button" className="text-sm text-[#3FDCFF]" onClick={() => void feedbackMode.refetch()}>Retry loading feedback options</button> : null}
          {!showPublicReviews ? (
            collectPrivateFeedback && !isHost ? (
              <Section title="Private feedback" Icon={Star}>
                <button onClick={openReviewComposer} className="inline-flex items-center gap-1.5 text-[#379ED8] text-sm font-medium">
                  <Star size={14} /> Send private feedback
                </button>
              </Section>
            ) : null
          ) : avgRating > 0 || reviews.length > 0 ? (
            <Section title="Ratings & Reviews" Icon={Star}>
              {avgRating > 0 ? (
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-3xl font-extrabold">
                    {avgRating.toFixed(1)}
                  </span>
                  <div>
                    <Stars rating={avgRating} />
                    <div className="text-white/50 text-xs mt-0.5">
                      {reviewCount} review{reviewCount === 1 ? "" : "s"}
                    </div>
                  </div>
                </div>
              ) : null}
              <div className="flex flex-col gap-3">
                {reviews.slice(0, 4).map((r, i) => (
                  <div key={i} className="flex gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={r.avatar || r.user?.avatar}
                      alt=""
                      className="w-8 h-8 rounded-xl object-cover bg-white/10 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">
                          @{r.username || r.user?.username}
                        </span>
                        {r.rating ? <Stars rating={r.rating} size={12} /> : null}
                      </div>
                      {r.comment ? (
                        <p className="text-white/80 text-sm mt-0.5">
                          {r.comment}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              {/* 4. REVIEW SUBMIT — opens the write-a-review dialog. */}
              {!isHost ? (
                <button
                  onClick={openReviewComposer}
                  disabled={!feedbackMode.data}
                  className="mt-3 inline-flex items-center gap-1.5 text-[#379ED8] text-sm font-medium"
                >
                  <Star size={14} /> {feedbackAction}
                </button>
              ) : null}
            </Section>
          ) : !isHost ? (
            // No reviews yet — still surface the write-a-review affordance.
            <Section title="Ratings & Reviews" Icon={Star}>
              <p className="text-white/50 text-sm">{collectPrivateFeedback ? "The organizers are collecting new feedback privately." : "No reviews yet."}</p>
              <button
                onClick={openReviewComposer}
                  disabled={!feedbackMode.data}
                className="mt-3 inline-flex items-center gap-1.5 text-[#379ED8] text-sm font-medium"
              >
                <Star size={14} /> {feedbackAction}
              </button>
            </Section>
          ) : null}

          </div>
          ) : null}

          {/* Comments — members-only; logged-out sees a blurred teaser. */}
          {comments.length > 0 || !isAuthenticated ? (
            <Section title="Comments" Icon={MessageCircle}>
              <MembersOnly
                locked={!isAuthenticated}
                label="Sign in to read and join the conversation."
                onSignIn={() => router.push(loginPathWithReturn(pathname))}
              >
                {comments.length > 0 ? (
                  <>
                    <div className="flex flex-col gap-3">
                      {comments.slice(0, 5).map((c, i) => (
                        <div key={i} className="flex gap-3">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={c.user?.avatar || c.avatar}
                            alt=""
                            className="w-8 h-8 rounded-xl object-cover bg-white/10 shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm">
                              <span className="font-semibold">
                                @{c.user?.username || c.username}
                              </span>{" "}
                              {c.content || c.text}
                            </p>
                            <span className="text-white/40 text-xs">
                              {timeAgo(c.created_at || c.createdAt)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                    <button
                      onClick={() =>
                        router.push(`/feed/events/${eventId}/comments`)
                      }
                      className="text-[#379ED8] text-sm font-medium mt-3"
                    >
                      View all comments
                    </button>
                  </>
                ) : (
                  <TeaserRows kind="comment" />
                )}
              </MembersOnly>
            </Section>
          ) : null}

          {/* Weather forecast — only when the event has coordinates */}
          {e.locationLat != null && e.locationLng != null ? (
            <Section title="Weather" Icon={CloudSun}>
              <WeatherStrip lat={e.locationLat} lng={e.locationLng} />
            </Section>
          ) : null}

          {/* Location / map */}
          {e.locationName || e.locationAddress || mapsHref ? (
            <Section title="Location" Icon={MapPin}>
              {e.locationName ? (
                <div className="font-semibold">{e.locationName}</div>
              ) : null}
              {e.locationAddress ? (
                <div className="text-white/60 text-sm">{e.locationAddress}</div>
              ) : null}
              {mapEmbed ? (
                <div className="mt-3 rounded-xl overflow-hidden aspect-video border border-white/10">
                  <iframe
                    title="Event location"
                    src={mapEmbed}
                    className="w-full h-full"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
              ) : null}
              {mapsHref ? (
                <a
                  href={mapsHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 mt-2 text-[#379ED8] text-sm font-medium"
                >
                  Open in Maps <ExternalLink size={13} />
                </a>
              ) : null}
            </Section>
          ) : null}

          {/* Hosted by — organizer card (posh-style) */}
          <OrganizerCard eventId={eventId} />

          {/* Tags — STRUCK 2026-09-06: unreachable, kept only so the shape is
              on record. `events` has NO `tags` column (verified against the
              live schema); the create form's tags fall back into `category`,
              and no API populates `e.tags`, so `tags.length` is always 0. Do
              not "fix" this by pointing it at `category` — that is the Event
              Type, one value, not freeform tags. Revive it if a tags column
              lands; native deliberately does not render it. */}
          {tags.length > 0 ? (
            <div className="flex flex-wrap gap-2 mt-6">
              {tags.map((t, i) => (
                <span key={i} className="text-[#379ED8] text-sm">
                  #{t}
                </span>
              ))}
            </div>
          ) : null}

          {/* Disclaimers */}
          {e.disclaimers ? (
            <p className="text-white/35 text-xs mt-6 whitespace-pre-wrap">
              {e.disclaimers}
            </p>
          ) : null}
        </div>
      </div>

      {/* 1. CHECKOUT SHEET — select qty + promo, fire useTicketCheckout. */}
      <CheckoutSheet
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        eventId={eventId}
        eventTitle={e.title ?? "Event"}
        tier={(liveTicketTypes as TicketTypeRecord[]).find(
          (t) => String(t.id) === String(selectedTierId),
        )}
        addons={eventAddons}
        linkedProducts={isAuthenticated && selectedCheckoutTier && (selectedCheckoutTier.category ?? "admission") === "admission"
          ? liveList.filter(t => productCanBeAdded(t, saleNow) && ticketPurchaseAllowance(t, ownedTickets) > 0)
            .map(tier => ({ tier, max: ticketPurchaseAllowance(tier, ownedTickets) }))
          : []}
        maxQuantity={selectedAllowance}
        qty={ticketQty}
        setQty={setTicketQty}
        promoCode={promoCode}
        setPromoCode={setPromoCode}
        isCheckingOut={isCheckingOut}
        onCheckout={async (linked) => {
          if (!useEventDetailUiStore.getState().checkoutOpen || isCheckingOut) return;
          const tier = (liveTicketTypes as TicketTypeRecord[]).find(
            (t) => String(t.id) === String(selectedTierId),
          );
          if (!tier) {
            showToast(
              "error",
              "Pick a tier",
              "Select a ticket tier to continue.",
            );
            return;
          }

          if (isCancelledEvent || eventSalesClosed(e) || !selectedCheckoutTier ||
              ticketQty < 1 || ticketQty > ticketPurchaseAllowance(tier, ownedTickets)) {
            showToast("error", "Tickets unavailable", "The quantity or availability changed. Review your selection.");
            return;
          }

          // Add-ons selected → the MIXED-CART rail (cart store →
          // cart-create-hold → cart_create_hold RPC holds tier + add-on
          // inventory atomically; cart-checkout prices server-side).
          //
          // ANY PAID tier takes this rail too, on web. The fast path below
          // is useTicketCheckout, whose PaymentSheet is native-only; the web
          // shim for it (apps/web/src/platform/stripe-react-native.web.tsx)
          // answers presentPaymentSheet by navigating to
          // /feed/checkout/review?clientSecret=… — a screen that reads the
          // CART, ignores that query param, and so rendered "Your cart is
          // empty" to a buyer who had just been charged a PaymentIntent.
          // The cart rail is the only web path that actually collects a
          // card (checkout-review confirms with @stripe/stripe-js).
          //
          // FREE tiers keep the fast path: create-payment-intent issues the
          // ticket server-side and returns before any Stripe sheet exists.
          const upsell = useAddonUpsellStore.getState();
          const selections =
            upsell.eventId === eventId ? upsell.selectionList() : [];
          const extra = linked && liveList.find(t => t.id === linked.id);
          if (linked && (!extra || !isAuthenticated || (tier.category ?? "admission") !== "admission" ||
              !productCanBeAdded(extra, Date.now()) || !Number.isSafeInteger(linked.quantity) ||
              linked.quantity < 1 || linked.quantity > Math.min(ticketQty, ticketPurchaseAllowance(extra, ownedTickets)))) {
            showToast("error", "Add-on unavailable", "Remove the extra or adjust the quantity.");
            return;
          }
          const tierIsPaid = (tier.price_cents ?? 0) > 0;
          if (selections.length > 0 || extra || tierIsPaid) {
            const cartStore = useCartStore.getState();
            // A payment-bound cart must be recovered, not replaced by a new
            // idempotency key after Back navigation or a second click.
            // Only recover a payment-bound cart for this event. A cart for
            // a different event isn't the buyer's current selection. Starting
            // this cart does not cancel or modify the previous server order.
            if (shouldResumeEventPaymentCart(cartStore.cart, eventId)) {
              setCheckoutOpen(false);
              router.push("/feed/checkout/review");
              return;
            }
            setCheckoutOpen(false);
            cartStore.startCart(eventId);
            cartStore.addLineItem(eventId, {
              category: tier.category === "service" || tier.category === "product" ? tier.category : "admission",
              tierId: String(tier.id),
              quantity: ticketQty,
              unitPriceCents: tier.price_cents,
              metadata: {
                tierName: tier.name,
                eventTitle: e.title ?? "Event",
              },
            });
            if (linked && extra) cartStore.addLineItem(eventId, {
              category: "product", tierId: extra.id, quantity: linked.quantity, unitPriceCents: extra.price_cents,
              metadata: { tierName: extra.name, eventTitle: e.title ?? "Event" },
            });
            for (const sel of selections) {
              const addon = eventAddons.find((a) => a.id === sel.addonId);
              if (!addon) continue;
              const variant = sel.variantId
                ? addon.ticket_addon_variants?.find(
                    (v) => v.id === sel.variantId,
                  )
                : null;
              cartStore.addLineItem(eventId, {
                category: "addon",
                // DTO back-compat: addon id rides tierId on addon lines.
                tierId: sel.addonId,
                addonId: sel.addonId,
                variantId: sel.variantId ?? undefined,
                quantity: sel.quantity,
                unitPriceCents: effectiveAddonUnitPriceCents(
                  addon.price_cents,
                  variant?.price_cents,
                ),
                metadata: {
                  name: variant
                    ? `${addon.name} — ${variant.name}`
                    : addon.name,
                  eventTitle: e.title ?? "Event",
                },
              });
            }
            resetAddonSelections();
            setCheckoutOpen(false);
            // Carry any code the buyer already typed here, so they don't
            // silently pay full price after re-entering it was their job.
            // cart-checkout still validates it server-side on that screen.
            const code = promoCode.trim();
            router.push(
              code
                ? `/feed/checkout/review?promo=${encodeURIComponent(code)}`
                : "/feed/checkout/review",
            );
            setPromoCode("");
            return;
          }

          const result = await checkout({
            eventId,
            ticketTypeId: String(tier.id),
            quantity: ticketQty,
            ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
          });
          if (result.error) {
            if (result.error !== "Payment cancelled") {
              showToast("error", "Checkout failed", result.error);
            }
            return;
          }
          // Free ticket issued server-side — mirror into the ticket store.
          if (result.free && result.tickets?.length && !hasTicket && (tier.category ?? "admission") === "admission") {
            const t0 = result.tickets[0];
            setTicket(eventId, {
              id: t0.id,
              eventId,
              userId,
              paid: false,
              status: "valid",
              qrToken: t0.qr_token,
              tierName: tier.name,
              eventTitle: e.title,
            });
          }
          // The server-issued library is authoritative; never replace an
          // admission credential with a standalone service in the legacy map.
          void queryClient.invalidateQueries({ queryKey: qk.tickets.mine(viewerId) });
          void queryClient.invalidateQueries({ queryKey: qk.tickets.forEvent(viewerId, eventId) });
          void queryClient.invalidateQueries({ queryKey: eventKeys.all });
          setCheckoutOpen(false);
          setTicketQty(1);
          setPromoCode("");
          showToast(
            "success",
            result.free ? "Confirmed" : "Ticket purchased",
            tier.category === "service" || tier.category === "product"
              ? `${tier.name} is confirmed. Event admission is sold separately.`
              : `You're going to ${e.title}!`,
          );
        }}
      />

      {/* 4. UPGRADE CONFIRM — confirm then fire useInitiateUpgrade. */}
      <Dialog
        open={!!upgradeTierId}
        onClose={() => {
          if (!isUpgradePending) setUpgradeTierId(null);
        }}
        title="Upgrade ticket"
        footer={
          <>
            <button
              disabled={isUpgradePending}
              onClick={() => setUpgradeTierId(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              disabled={isUpgradePending}
              onClick={() => {
                if (!myTicketData || !upgradeTierId) return;
                initiateUpgrade(
                  {
                    ticketId: myTicketData.id,
                    newTicketTypeId: upgradeTierId,
                  },
                  {
                    onSuccess: () => {
                      setUpgradeTierId(null);
                      showToast(
                        "info",
                        "Continue in browser",
                        "Finish your upgrade in the checkout that just opened.",
                      );
                    },
                    onError: (err: any) =>
                      showToast(
                        "error",
                        "Upgrade failed",
                        err?.message || "Try again in a moment.",
                      ),
                  },
                );
              }}
              className="flex-1 rounded-xl bg-linear-to-r from-[#379ED8] to-[#874E9F] py-3 font-semibold text-white disabled:opacity-50"
            >
              {isUpgradePending ? "Working…" : "Upgrade"}
            </button>
          </>
        }
      >
        {(() => {
          const opt = upgradeOptions.find(
            (o) => String(o.tier.id) === String(upgradeTierId),
          );
          return (
            <p className="text-sm leading-5 text-white/60">
              {opt
                ? `Upgrade to ${opt.tier.name} for an extra $${(opt.diffCents / 100).toFixed(0)}. You'll complete payment in a secure checkout.`
                : "Upgrade your ticket to a higher tier."}
            </p>
          );
        })()}
      </Dialog>

      {/* 4(b). WRITE A REVIEW — star picker + text → useCreateEventReview. */}
      <Dialog
        open={reviewComposerOpen}
        onClose={() => {
          if (!reviewBusy) setReviewOpen(false);
        }}
        title={reviewIntent?.private ? "Send private feedback" : "Write a review"}
        footer={
          <>
            <button
              disabled={reviewBusy}
              onClick={() => setReviewOpen(false)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              disabled={reviewBusy}
              onClick={handleSubmitReview}
              className="flex-1 rounded-xl bg-linear-to-r from-[#379ED8] to-[#874E9F] py-3 font-semibold text-white disabled:opacity-50"
            >
              {reviewBusy ? "Sending…" : reviewIntent?.private ? "Send privately" : "Post review"}
            </button>
          </>
        }
      >
        {reviewIntent?.private ? (
          <p className="mb-3 text-sm text-white/65">Signed-in attendees can send this after the event. Only the host and admin co-hosts can read it.</p>
        ) : null}
        <div className="flex items-center gap-1 mb-3">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              onClick={() => setReviewRating(n)}
              aria-label={`${n} star${n === 1 ? "" : "s"}`}
            >
              <Star
                size={28}
                color="#F5C518"
                fill={n <= reviewRating ? "#F5C518" : "transparent"}
              />
            </button>
          ))}
        </div>
        <textarea
          maxLength={2000}
          value={reviewText}
          onChange={(ev) => setReviewText(ev.target.value)}
          placeholder="Share how the event went…"
          rows={4}
          className="w-full rounded-xl border border-white/10 bg-white/[0.03] p-3 text-base md:text-sm text-white placeholder:text-white/30 outline-none focus:border-[#379ED8]"
        />
      </Dialog>

      {/* WS-9 — Cancel (destructive, auto-refund) confirm. */}
      <Dialog
        open={hostAction === "cancel"}
        onClose={() => {
          if (!hostActionBusy) setHostAction(null);
        }}
        title="Cancel event?"
        footer={
          <>
            <button
              disabled={hostActionBusy}
              onClick={() => setHostAction(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Keep event
            </button>
            <button
              disabled={hostActionBusy}
              onClick={handleCancel}
              className="flex-1 rounded-xl bg-[#FC253A] py-3 font-semibold text-white disabled:opacity-50"
            >
              {hostActionBusy ? "Cancelling…" : "Cancel event"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-5 text-white/60">
          Every paid order is automatically refunded (the whole payment,
          including fees), if there are paid orders. Free RSVPs have no charge to refund. Every attendee is notified. Guest buyers get an
          email. This can&apos;t be undone.
        </p>
      </Dialog>

      {/* WS-9 — Postpone (reversible, no refunds) confirm. */}
      <Dialog
        open={hostAction === "postpone"}
        onClose={() => {
          if (!hostActionBusy) setHostAction(null);
        }}
        title="Postpone event?"
        footer={
          <>
            <button
              disabled={hostActionBusy}
              onClick={() => setHostAction(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Not now
            </button>
            <button
              disabled={hostActionBusy}
              onClick={handlePostpone}
              className="flex-1 rounded-xl bg-[#F5C518] py-3 font-semibold text-black disabled:opacity-50"
            >
              {hostActionBusy ? "Working…" : "Postpone"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-5 text-white/60">
          Attendees are notified that the event is postponed. Tickets remain
          valid — no refunds are issued. You can resume any time.
        </p>
      </Dialog>

      {/* WS-9 — Resume a postponed event. */}
      <Dialog
        open={hostAction === "resume"}
        onClose={() => {
          if (!hostActionBusy) setHostAction(null);
        }}
        title="Resume event?"
        footer={
          <>
            <button
              disabled={hostActionBusy}
              onClick={() => setHostAction(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Not now
            </button>
            <button
              disabled={hostActionBusy}
              onClick={handleResume}
              className="flex-1 rounded-xl bg-linear-to-r from-[#379ED8] to-[#874E9F] py-3 font-semibold text-white disabled:opacity-50"
            >
              {hostActionBusy ? "Working…" : "Resume"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-5 text-white/60">
          The event goes back to active and attendees are notified their tickets
          are valid as issued.
        </p>
      </Dialog>

      {/* WS-9 — Delete (blocked server-side once tickets exist). */}
      <Dialog
        open={hostAction === "delete"}
        onClose={() => {
          if (!hostActionBusy) setHostAction(null);
        }}
        title="Delete event?"
        footer={
          <>
            <button
              disabled={hostActionBusy}
              onClick={() => setHostAction(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Keep event
            </button>
            <button
              disabled={hostActionBusy}
              onClick={handleDelete}
              className="flex-1 rounded-xl bg-[#FC253A] py-3 font-semibold text-white disabled:opacity-50"
            >
              {hostActionBusy ? "Deleting…" : "Delete"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-5 text-white/60">
          This permanently removes the event. Events with paid tickets can&apos;t
          be deleted — cancel instead, which refunds paid orders.
        </p>
      </Dialog>

      {/* WS-9 — Delete blocked (paid tickets) → route the host to Cancel. */}
      <Dialog
        open={hostAction === "delete_blocked"}
        onClose={() => {
          if (!hostActionBusy) setHostAction(null);
        }}
        title="Can't delete — tickets sold"
        footer={
          <>
            <button
              disabled={hostActionBusy}
              onClick={() => setHostAction(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Keep event
            </button>
            <button
              disabled={hostActionBusy}
              onClick={() => setHostAction("cancel")}
              className="flex-1 rounded-xl bg-[#FC253A] py-3 font-semibold text-white disabled:opacity-50"
            >
              Cancel &amp; Refund…
            </button>
          </>
        }
      >
        <p className="text-sm leading-5 text-white/60">
          This event has active tickets. Cancel the event instead — every paid
          order is refunded and attendees are notified.
        </p>
      </Dialog>

      <Lightbox />
      <GuestRsvpSheet />
      {shouldShowGuestEventCheckout(authHydrated, purchaseRoute, eventId, guestCheckoutEventId) ? (
        <GuestCheckoutSheet />
      ) : null}
      {/* Private events: "Share" becomes the guest invite — a copied link
          cannot open one (can_view_event gates on event_invites). */}
      <InviteGuestsSheet
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        eventId={Number(e?.id) || 0}
        eventTitle={e?.title ?? "Event"}
        eventDate={e?.fullDate || e?.date || undefined}
        eventImage={e?.image || undefined}
        eventLocation={e?.location || undefined}
      />
      {/* B3: age-gate interstitial (Didit hosted capture). */}
      <VerificationInterstitial
        open={verifyOpen}
        onClose={() => setVerifyOpen(false)}
        status={verificationStatus}
        ageLabel={e?.ageRestriction || "18+"}
      />
    </div>
  );
}

export default EventDetailScreen;

/**
 * CheckoutSheet — draggable BottomSheet (centered, max-w-3xl, snap-open /
 * drag-to-dismiss) that collects quantity + promo code and fires the real
 * useTicketCheckout flow via onCheckout. Mirrors native's checkout sheet.
 */
function isLinkedProduct(tier: { category?: unknown; online_sale_mode?: unknown }) {
  return tier.category === "product" && tier.online_sale_mode === "with_admission";
}
function productCanBeAdded(tier: TicketTypeRecord, now: number) {
  return isLinkedProduct(tier) && tier.is_active && (tier.tier_visibility == null || tier.tier_visibility === "public") &&
    tier.currency?.toLowerCase() === "usd" && tierIsPurchasable({ ...tier, status: tier.status ?? undefined }, now);
}
type LinkedChoice = { id: string; quantity: number };

function CheckoutSheet({
  open,
  onClose,
  eventId,
  eventTitle,
  tier,
  addons,
  linkedProducts,
  maxQuantity,
  qty,
  setQty,
  promoCode,
  setPromoCode,
  isCheckingOut,
  onCheckout,
}: {
  open: boolean;
  onClose: () => void;
  eventId: string;
  eventTitle: string;
  tier: TicketTypeRecord | undefined;
  addons: AddonRecord[];
  linkedProducts: { tier: TicketTypeRecord; max: number }[];
  maxQuantity: number;
  qty: number;
  setQty: (q: number) => void;
  promoCode: string;
  setPromoCode: (c: string) => void;
  isCheckingOut: boolean;
  onCheckout: (linked?: LinkedChoice) => void;
}) {
  const [linked, setLinked] = useState<LinkedChoice>();
  useEffect(() => { setLinked(undefined); }, [open, eventId, tier?.id]);
  const product = linkedProducts.find(p => p.tier.id === linked?.id);
  const linkedValid = !linked || (!!product && linked.quantity <= Math.min(qty, product.max));
  const linkedCost = linked && linkedValid && product ? linked.quantity * product.tier.price_cents : 0;
  const maxPer = maxQuantity;
  const subtotalCents = (tier?.price_cents ?? 0) * qty;

  // Add-on upsell selections (WS-3) — preview math only; server reprices.
  const upsellSelections = useAddonUpsellStore((s) =>
    s.eventId === eventId ? s.selections : undefined,
  );
  const selectionList = upsellSelections ? Object.values(upsellSelections) : [];
  const addonPreviewCents = addonSelectionsTotalCents(addons, selectionList) + linkedCost;
  const hasAddonSelections = selectionList.length > 0 || !!linked;

  const promoterRef = usePromoterRefStore(
    (s) => s.refs[String(eventId)] ?? null,
  );
  const promoterDiscountBps =
    promoterRef?.customerDiscountBps != null
      ? Math.max(0, Math.min(10000, promoterRef.customerDiscountBps))
      : 0;

  const appliedPromo = useEventDetailUiStore((s) => s.appliedPromo);
  const setAppliedPromo = useEventDetailUiStore((s) => s.setAppliedPromo);
  const promoError = useEventDetailUiStore((s) => s.promoError);
  const setPromoError = useEventDetailUiStore((s) => s.setPromoError);
  const promoApplying = useEventDetailUiStore((s) => s.promoApplying);
  const setPromoApplying = useEventDetailUiStore((s) => s.setPromoApplying);

  // Drop a validated promo once the buyer edits the code away from it.
  useEffect(() => {
    if (
      appliedPromo &&
      promoCode.trim().toUpperCase() !== appliedPromo.code.toUpperCase()
    ) {
      setAppliedPromo(null);
      setPromoError(null);
    }
  }, [promoCode, appliedPromo, setAppliedPromo, setPromoError]);

  // Discount is recomputed from the validated promo + current qty (BOGO depends
  // on qty). Server re-validates at charge; this is the buyer-facing preview.
  // Promoter discount comes off first and the promo applies to what is left,
  // the same order ticket-checkout charges in. The buyer fee is part of what
  // Stripe charges, so it is part of what this sheet says (it once showed
  // "Pay $25.00" while the card was debited $26.63).
  const {
    promoDiscountCents: discountCents,
    promoterDiscountCents,
    feeCents,
    totalCents,
  } = computeCheckoutSheetTotals({
    admissionSubtotalCents: subtotalCents,
    quantity: qty,
    promoterDiscountBps,
    promo: appliedPromo,
    addonCents: addonPreviewCents,
    addonQuantity: selectionList.reduce((n, sel) => n + sel.quantity, 0) + (linked?.quantity ?? 0),
    addonFeeQuantity: selectionList.reduce((n, sel) =>
      n + (addonSelectionsTotalCents(addons, [sel]) > 0 ? sel.quantity : 0), 0) + (linkedCost > 0 ? linked!.quantity : 0),
  });
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;

  const applyPromo = useCheckoutCode({
    eventId, ticketTypeId: tier?.id, scopeId: `${eventId}:${tier?.id}:${open}`,
    enabled: open && !!tier && !isCheckingOut, code: promoCode, applying: promoApplying,
    setCode: setPromoCode, setPromo: setAppliedPromo, setError: setPromoError, setApplying: setPromoApplying,
  });
  const codeReady = canContinueWithCheckoutCode(promoCode, appliedPromo, promoApplying, promoError);

  return (
    <BottomSheet open={open} onClose={onClose} title="Checkout">
      <div className="flex flex-col gap-4">
        <div>
          <div className="font-bold">{tier?.name ?? "Ticket"}</div>
          <div className="text-white/50 text-sm">{eventTitle}</div>
        </div>

        {/* Quantity stepper */}
        <div className="flex items-center justify-between">
          <span className="text-sm text-white/70">Quantity</span>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setQty(Math.max(1, qty - 1))}
              disabled={qty <= 1}
              aria-label="Decrease quantity"
              className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center disabled:opacity-40"
            >
              <Minus size={16} color="#fff" />
            </button>
            <span className="w-6 text-center font-semibold">{qty}</span>
            <button
              onClick={() => setQty(Math.min(maxPer, qty + 1))}
              disabled={qty >= maxPer}
              aria-label="Increase quantity"
              className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center disabled:opacity-40"
            >
              <Plus size={16} color="#fff" />
            </button>
          </div>
        </div>

        {promoterRef?.code ? (
          <div
            role="status"
            className="flex items-center justify-between rounded-xl border border-[#8A40CF]/35 bg-[#8A40CF]/10 px-3 py-2.5"
          >
            <span className="text-sm font-semibold text-[#D8B4FE]">
              Promoter code {promoterRef.code}
            </span>
            <span className="text-sm font-bold text-[#D8B4FE]">
              {promoterDiscountBps > 0
                ? `${promoterDiscountBps / 100}% off · applied`
                : "Applied at checkout"}
            </span>
          </div>
        ) : null}

        {/* Promo code + apply */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <input
              value={promoCode}
              onChange={(ev) => setPromoCode(ev.target.value)}
              placeholder="Promo or promoter code (optional)"
              aria-label="Promo or promoter code"
              maxLength={64}
              autoCapitalize="characters"
              className="flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-base md:text-sm text-white placeholder:text-white/30 outline-none focus:border-[#379ED8]"
            />
            <button
              type="button"
              onClick={applyPromo}
              disabled={promoApplying || !tier || !promoCode.trim()}
              className="h-11 shrink-0 rounded-xl border border-[#379ED8]/40 bg-[#379ED8]/10 px-4 text-sm font-semibold text-[#379ED8] disabled:opacity-40"
            >
              {promoApplying ? "…" : appliedPromo ? "Applied" : "Apply"}
            </button>
          </div>
          {promoError ? (
            <p className="text-sm text-[#FC253A]">{promoError}</p>
          ) : appliedPromo ? (
            <p className="flex items-center gap-1 text-sm text-[#379ED8]">
              <Check size={14} color="#379ED8" />
              {promoLabel(appliedPromo.type, appliedPromo.value)} applied
            </p>
          ) : null}
        </div>

        {/* Add-on upsell (WS-3) — eligibility gated by the selected tier;
            selections become cart line items on the mixed-cart rail. */}
        {tier ? (
          <AddonUpsellStrip
            eventId={eventId}
            addons={addons}
            selectedTierIds={new Set([String(tier.id)])}
          />
        ) : null}

        {linkedProducts.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-semibold text-white">Add to your ticket</legend>
            {linkedProducts.map(({ tier: extra, max }) => (
              <label key={extra.id} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2">
                <span className="text-sm">{extra.name} · {money(extra.price_cents)} each</span>
                <select aria-label={`Quantity for ${extra.name}`}
                  className="rounded-lg bg-[#161616] px-2 py-1 text-white"
                  value={linked?.id === extra.id ? linked.quantity : 0}
                  onChange={event => {
                    const quantity = Number(event.target.value);
                    setLinked(quantity ? { id: extra.id, quantity } : undefined);
                  }}>
                  <option value={0}>None</option>
                  {Array.from({ length: Math.min(qty, max, 20) }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                </select>
              </label>
            ))}
          </fieldset>
        ) : null}
        {!linkedValid ? (
          <p role="alert" className="text-sm text-[#FC253A]">
            The extra is not available for that quantity.
            <button type="button" className="ml-2 underline" onClick={() => setLinked(undefined)}>Remove extra</button>
          </p>
        ) : null}

        {/* Price breakdown */}
        <div className="flex flex-col gap-1.5 border-t border-white/10 pt-3">
          {addonPreviewCents > 0 ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-white/55">Add-ons</span>
              <span className="font-mono text-sm text-white/80">
                {money(addonPreviewCents)}
              </span>
            </div>
          ) : null}
          {promoterDiscountCents + discountCents > 0 ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-white/55">Subtotal</span>
              <span className="text-sm text-white/80">{money(subtotalCents)}</span>
            </div>
          ) : null}
          {promoterDiscountCents > 0 ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-[#D8B4FE]">
                Promoter · {promoterDiscountBps / 100}% off
              </span>
              <span className="text-sm text-[#D8B4FE]">
                −{money(promoterDiscountCents)}
              </span>
            </div>
          ) : null}
          {discountCents > 0 && appliedPromo ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-[#379ED8]">
                {promoLabel(appliedPromo.type, appliedPromo.value)}
              </span>
              <span className="text-sm text-[#379ED8]">
                −{money(discountCents)}
              </span>
            </div>
          ) : null}
          {feeCents > 0 ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-white/55">Service fee</span>
              <span className="text-sm text-white/80">{money(feeCents)}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between">
            <span className="text-sm text-white/70">Total</span>
            <span className="font-bold">{totalCents ? money(totalCents) : "Free"}</span>
          </div>
        </div>

        {/* Signed-in buyer with no phone on file: shown after checkout asks. */}
        <CheckoutPhoneField />

        <button
          onClick={() => { if (codeReady && linkedValid) onCheckout(linked); }}
          disabled={isCheckingOut || !tier || !codeReady || !linkedValid || qty > maxPer || maxPer <= 0}
          className="w-full h-12 rounded-xl bg-linear-to-r from-[#379ED8] to-[#874E9F] text-white font-bold disabled:opacity-50"
        >
          {isCheckingOut
            ? "Processing…"
            : hasAddonSelections
              ? `Review order · ${money(totalCents)}`
              : totalCents
                ? `Pay ${money(totalCents)}`
                : tier?.category === "service" || tier?.category === "product" ? "Confirm item" : "Confirm RSVP"}
        </button>
      </div>
    </BottomSheet>
  );
}

/**
 * MembersOnly — gates members-only content (comments, attendee list). When
 * `locked`, the real children are blurred + made non-interactive and a sign-in
 * prompt overlays them, so logged-out visitors see that there's something there
 * without reading it. When unlocked, children render normally.
 */
function MembersOnly({
  locked,
  label,
  onSignIn,
  children,
}: {
  locked: boolean;
  label: string;
  onSignIn: () => void;
  children: React.ReactNode;
}) {
  if (!locked) return <>{children}</>;
  return (
    // min-height guarantees room for the prompt so the overlay is never clipped
    // by the (often short) blurred teaser underneath.
    <div className="relative min-h-[168px] overflow-hidden rounded-xl">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 select-none blur-[3px] opacity-60"
      >
        {children}
      </div>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#02030A]/35 px-4 text-center">
        <Lock size={18} color="#379ED8" />
        <p className="max-w-[260px] text-sm font-medium text-white/85">{label}</p>
        <button
          onClick={onSignIn}
          className="mt-1 rounded-lg bg-linear-to-r from-[#379ED8] to-[#874E9F] px-4 py-2 text-sm font-semibold text-white"
        >
          Sign in
        </button>
      </div>
    </div>
  );
}

/** Faint placeholder rows so the blurred teaser has body when the logged-out
 *  payload carries no real comments/attendees to obscure. */
function TeaserRows({ kind }: { kind: "comment" | "avatar" }) {
  if (kind === "avatar") {
    return (
      <div className="flex items-center gap-2">
        <div className="flex -space-x-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-8 w-8 rounded-xl bg-white/10 ring-2 ring-[#02030A]"
            />
          ))}
        </div>
        <span className="text-sm text-white/60">Several people going</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {[36, 28, 32].map((w, i) => (
        <div key={i} className="flex gap-3">
          <div className="h-8 w-8 shrink-0 rounded-xl bg-white/10" />
          <div className="flex-1">
            <div className="h-3 w-24 rounded bg-white/10" />
            <div className="mt-1.5 h-3 rounded bg-white/[0.07]" style={{ width: `${w}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function MenuItem({
  Icon,
  label,
  onClick,
  destructive = false,
}: {
  Icon: typeof Share2;
  label: string;
  onClick: () => void;
  destructive?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-white/5 ${
        destructive ? "text-[#FC253A]" : "text-white"
      }`}
    >
      <Icon size={16} color={destructive ? "#FC253A" : "#fff"} />
      {label}
    </button>
  );
}
