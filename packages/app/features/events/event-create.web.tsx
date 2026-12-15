import { EventLynkSetup } from "./ui/EventLynkSetup.web";
import { isAdmissionCategory, defaultTicketTypeName } from "@dvnt/app/lib/tickets/ticket-category";
import { shouldDiscardPreparedRoom } from "@dvnt/app/lib/events/event-publish-error";
import { prepareEventLynkRoom } from "@dvnt/app/lib/events/prepare-event-lynk-room";
import { webEventDetailRoute } from "@dvnt/app/lib/events/event-detail-route";
import { EVENT_FLYER_ASPECT, EVENT_FLYER_GUIDANCE } from "@dvnt/app/lib/events/flyer-layout";
/**
 * Create Event — WEB (@dvnt/app/features/events/event-create).
 *
 * The web layout of the UNIFIED create flow (PROMPT 20): a multi-section
 * organizer form with a sticky live-preview, sharing ONE schema with the mobile
 * wizard. Field metadata, validation and the publish payload come from the
 * shared core (features/events/create/event-form) so the two platforms never
 * diverge. State is the shared persisted draft store (useCreateEventStore).
 *
 * This rebuild closes the parity + correctness gaps the audit found
 * (docs/event-creation-audit.md): real CDN upload (was a dead blob: URL),
 * ticket-type creation for paid events (was none), Stripe + $2 guards, and the
 * full set of fields the mobile wizard captures (type, age, spicy, dress code,
 * door policy, lineup, perks, tags, YouTube, disclaimers).
 *
 * Known web follow-ups (present on mobile, queued next): multi-tier ticket
 * editor and co-organizer search. Single-tier ticketing is fully wired here.
 */
import {
  useEffect,
  useRef,
  useId,
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { lynkRoomSeatCapQuery, useLynkRoomSeatCap } from "@dvnt/app/lib/api/lynk-seat-cap";
import { useRouter } from "solito/navigation";
import { useEventFlyerPreparation } from "@dvnt/app/lib/media/use-event-flyer-preparation.web";
import { getAuthIdFromStore } from "@dvnt/app/lib/auth/identity";
import {
  Calendar,
  MapPin,
  Globe,
  ImagePlus,
  X,
  ChevronDown,
  Plus,
  Trash2,
  Search,
} from "lucide-react";
import { VenueSearchInput } from "@dvnt/ui";
import { EventZonePickerWeb } from "@dvnt/app/features/events/ui/event-zone-picker.web";
import { EventAttendanceField } from "@dvnt/app/components/event/event-attendance-field.web";
import { EventContentRatingField, EventContentRatingSummary } from "./create/event-content-rating.web";
import { EventPublicationFieldWeb } from "@dvnt/app/features/events/ui/event-publication-picker.web";
import { useCreateEventStore } from "@dvnt/app/lib/stores/create-event-store";
import { useEventCreateWebStore, type RecoveredRoomLimit } from "./stores/event-create-web-store";
import {
  saleWindowLabel,
  saleWindowLocalToInstant,
} from "@dvnt/app/lib/events/sale-window";
import { zoneDisplayName } from "@dvnt/app/lib/events/event-zone";
import { useCreateEvent } from "@dvnt/app/lib/hooks/use-events";
import { useVerifiedGate } from "@dvnt/app/lib/hooks/use-verified-gate";
import { usePlacesAutocomplete } from "@dvnt/app/lib/hooks/use-places-autocomplete";
import type { PlacesLocationData } from "@dvnt/app/lib/places/types";
import {
  ticketTypesApi,
  TICKET_TYPE_CATEGORIES,
  TIER_TYPE_OPTIONS,
  TIER_VISIBILITY_OPTIONS,
} from "@dvnt/app/lib/api/ticket-types";
import {
  scheduleRowsToEntries,
  bandRowsToSubAllocations,
  type TierType,
  type TierVisibility,
} from "@dvnt/app/lib/tickets/pricing";
import { addonsApi } from "@dvnt/app/lib/api/addons";
import { draftAddonToCreateParams } from "@dvnt/app/features/events/create/addon-form";
import { AddonsEditor } from "@dvnt/app/features/events/create/addons-editor.web";
import { organizerApi } from "@dvnt/app/lib/api/organizer";
import { ORGANIZER_PAYOUT_GUIDANCE, ORGANIZER_PAYOUT_HISTORY_HINT } from "@dvnt/app/lib/payments/organizer-payout-copy";
import { sneakyLynkApi } from "@dvnt/app/features/sneaky-lynk";
import { uploadToServer } from "@dvnt/app/lib/server-upload";
import { useEventMediaPreupload } from "@dvnt/app/lib/hooks/use-event-media-preupload";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import {
  EVENT_VISIBILITY_OPTIONS,
  eventVisibilityCopy,
  showsGuestList,
} from "@dvnt/app/lib/events/event-visibility-copy";
import { inviteEventGuests } from "@dvnt/app/lib/api/privileged";
import { usersApi } from "@dvnt/app/lib/api/users";
import { eventsApi } from "@dvnt/app/lib/api/events";
import {
  EVENT_TYPE_OPTIONS,
  SUGGESTED_TAGS,
  validateEventDraft,
  buildEventInsert,
  resolveEventSchedule,
  hasPaidTier,
  defaultTierQuantity,
  hasPaidLynkAdmission,
  isSneakyLynkEventDraft,
  lynkGuestLimit,
  sneakyLynkEventMaxTickets,
  sneakyLynkEventInventoryError,
  describePromoTemplate,
  sortPromoTemplates,
  type EventFormErrors,
} from "@dvnt/app/features/events/create/event-form";
import { browserFileMime, typedBrowserFile } from "@dvnt/app/lib/media/browser-file-mime";

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-white/55">
          {title}
        </h2>
        {subtitle ? (
          <p className="text-xs text-white/40 mt-0.5">{subtitle}</p>
        ) : null}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

const inputCls =
  "w-full bg-white/[0.05] border border-white/12 rounded-xl px-3 h-11 text-[15px] text-white placeholder:text-white/40 outline-none focus:border-[#3FDCFF]/60";
const labelCls = "text-xs text-white/55";
const errCls = "text-xs text-[#FF6B81] mt-1";

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  // Bind the label to the control. Previously the <label> stood next to the
  // input with no `htmlFor`, so the field's only accessible name was its
  // placeholder — which vanishes once typed into (WCAG 2.1 AA 3.3.2 / 1.3.1).
  // The single control child is cloned to receive the id + error wiring.
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  const only = Children.count(children) === 1 ? children : null;
  const bound =
    only && isValidElement(only)
      ? cloneElement(only as ReactElement<any>, {
          id: (only as ReactElement<any>).props.id ?? id,
          "aria-describedby": errorId,
          "aria-invalid": error ? true : undefined,
          "aria-required": required || undefined,
        })
      : children;
  return (
    <div className="flex flex-col gap-1">
      <label className={labelCls} htmlFor={id}>
        {label}
        {required ? <span className="text-[#3FDCFF]"> *</span> : null}
      </label>
      {bound}
      {error ? (
        <span className={errCls} id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function CreateEventScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const screenMounted = useRef(true);
  useEffect(() => {
    screenMounted.current = true;
    return () => { screenMounted.current = false; };
  }, []);
  const draftState = useCreateEventStore();
  const audioEvent = draftState.eventLynkAudioOnly === true && isSneakyLynkEventDraft(draftState);
  // Keep the previous video settings in the draft if the organizer switches
  // back. They must never leak into an audio-only publish request.
  const s = audioEvent ? {
    ...draftState,
    ticketingEnabled: false,
    ticketPrice: "",
    maxAttendees: "",
    ticketTiers: [],
    addons: [],
  } : draftState;
  useEventMediaPreupload();
  const createEvent = useCreateEvent();
  // Verified-only: hosting needs a verified account.
  const guardVerified = useVerifiedGate();
  const showToast = useUIStore((st) => st.showToast);
  const attempted = useEventCreateWebStore((st) => st.attempted);
  const setAttempted = useEventCreateWebStore((st) => st.setAttempted);
  const recoveredRoomLimit = useEventCreateWebStore((st) => st.recoveredRoomLimit);
  const busy = useEventCreateWebStore((st) => st.busy);
  const publishLock = useRef(false);
  // A publish can outlive the screen. Its late writes must not land on the
  // next visit, which starts from a fresh store.
  useEffect(() => () => useEventCreateWebStore.getState().reset(), []);
  const setBusy = (v: boolean) => {
    if (screenMounted.current) useEventCreateWebStore.getState().setBusy(v);
  };
  const setRecoveredRoomLimit = (v: RecoveredRoomLimit) => {
    if (screenMounted.current) useEventCreateWebStore.getState().setRecoveredRoomLimit(v);
  };
  const seatCapForDisplay = useLynkRoomSeatCap(isSneakyLynkEventDraft(s));
  const flyerPreparation = useEventFlyerPreparation();
  const showAdvanced = useEventCreateWebStore((st) => st.showAdvanced);
  const toggleShowAdvanced = useEventCreateWebStore((st) => st.toggleShowAdvanced);

  useEffect(() => {
    // Local MMKV persistence is instant; this adds a debounced server copy so
    // the same draft can be resumed after a browser reset or on another device.
    // Server metadata itself is deliberately excluded from the fingerprint so
    // saving a revision cannot recursively schedule another save.
    const fingerprint = (state: ReturnType<typeof useCreateEventStore.getState>) =>
      JSON.stringify({
        title: state.title,
        description: state.description,
        location: state.location,
        locationData: state.locationData,
        eventImages: state.eventImages,
        tags: state.tags,
        eventDate: state.eventDate,
        endDate: state.endDate,
        ticketPrice: state.ticketPrice,
        maxAttendees: state.maxAttendees,
        youtubeUrl: state.youtubeUrl,
        attachLynkRoom: state.attachLynkRoom,
        eventLynkAudioOnly: state.eventLynkAudioOnly,
        showAttendees: state.showAttendees === true,
        hideAttendees: state.hideAttendees === true,
        ticketingEnabled: state.ticketingEnabled,
        visibility: state.visibility,
        ageRestriction: state.ageRestriction,
        isOnline: state.isOnline,
        dressCode: state.dressCode,
        doorPolicy: state.doorPolicy,
        lineup: state.lineup,
        perks: state.perks,
        ticketTiers: state.ticketTiers,
        addons: state.addons,
        coOrganizers: state.coOrganizers,
        guests: state.guests,
        promoterTemplates: state.promoterTemplates,
        flyerImage: state.flyerImage,
        flyerMediaType: state.flyerMediaType,
        flyerFallbackImage: state.flyerFallbackImage,
        eventType: state.eventType,
        disclaimers: state.disclaimers,
        isNsfw: state.isNsfw,
        currentStep: state.currentStep,
        scheduleNeedsReview: state.scheduleNeedsReview,
      });

    let last = fingerprint(useCreateEventStore.getState());
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useCreateEventStore.subscribe((state) => {
      const next = fingerprint(state);
      if (next === last) return;
      last = next;
      if (timer) clearTimeout(timer);
      if (!state.hasDraft() || state.isSubmitting) return;

      timer = setTimeout(() => {
        const current = useCreateEventStore.getState();
        if (!current.hasDraft() || current.isSubmitting || current.isSavingDraft) return;
        current.setIsSavingDraft(true);
        void import("@dvnt/app/lib/api/event-drafts")
          .then(({ eventDraftsApi }) => eventDraftsApi.saveCurrent())
          .then(() => void queryClient.invalidateQueries({ queryKey: ["event-drafts"] }))
          .catch((error) => console.warn("[event-drafts] autosave failed", error))
          .finally(() => useCreateEventStore.getState().setIsSavingDraft(false));
      }, 1500);
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [queryClient]);

  const saveDraft = async () => {
    if (s.isSavingDraft || flyerPreparation.isBusy()) return;
    s.setIsSavingDraft(true);
    try {
      const { eventDraftsApi } = await import("@dvnt/app/lib/api/event-drafts");
      const saved = await eventDraftsApi.saveCurrent();
      void queryClient.invalidateQueries({ queryKey: ["event-drafts"] });
      showToast(
        "success",
        "Draft saved",
        saved.revision > 1 ? "Your draft was updated." : "You can resume this draft from Host Dashboard.",
      );
    } catch (error) {
      showToast(
        "error",
        "Couldn't save draft",
        error instanceof Error ? error.message : "Try again.",
      );
    } finally {
      s.setIsSavingDraft(false);
    }
  };

  const places = usePlacesAutocomplete({
    value: s.location,
    onLocationSelect: (location: PlacesLocationData) => {
      s.setLocation(location.name);
      s.setLocationData({
        name: location.name,
        latitude: location.latitude,
        longitude: location.longitude,
        placeId: location.placeId,
        address: location.formattedAddress,
      });
    },
  });

  const validation = validateEventDraft(s);
  const errors: EventFormErrors = attempted ? validation.errors : {};

  const publish = async () => {
    if (s.scheduleNeedsReview) {
      setAttempted(true);
      showToast(
        "error",
        "Choose a new event date",
        "This is a duplicated event. Review the schedule before publishing so the copy cannot reuse the original event time.",
      );
      return;
    }

    // DIAGNOSTIC: label every awaited step so an infinite "Publishing…" becomes
    // a 20s error naming the exact stalling call (upload / create-event / ticket).
    // Also a hard backstop against any single hung network call.
    const withTimeout = <T,>(p: Promise<T>, ms: number, label: string): Promise<T> => {
      // eslint-disable-next-line no-console
      console.log(`[publish] → ${label}`);
      return Promise.race([
        p.then((v) => {
          // eslint-disable-next-line no-console
          console.log(`[publish] ✓ ${label}`);
          return v;
        }),
        new Promise<T>((_r, rej) =>
          setTimeout(() => rej(new Error(`stalled at: ${label} (${ms / 1000}s)`)), ms),
        ),
      ]);
    };
    setAttempted(true);
    const { ok, errors: errs } = validateEventDraft(s);
    if (!ok) {
      const first =
        errs.title || errs.eventType || errs.date || errs.location || errs.price || errs.terms ||
        errs.publishAt;
      showToast("error", "Almost there", first || "Check the highlighted fields.");
      return;
    }
    // A Sneaky Lynk event is checked against the server's seat cap; publishing
    // waits for it rather than guessing.
    let seatCap: number | null = null;
    if (isSneakyLynkEventDraft(s)) {
      try {
        seatCap = await queryClient.fetchQuery(lynkRoomSeatCapQuery);
      } catch {
        showToast("error", "Couldn't check Lynk seats", "Your event has not been published. Please retry.");
        return;
      }
    }
    const inventoryError = seatCap === null ? null
      : sneakyLynkEventInventoryError(s, sneakyLynkEventMaxTickets(seatCap));
    if (inventoryError) {
      showToast("error", "Too many tickets for this Lynk", inventoryError);
      return;
    }
    if (publishLock.current || busy || createEvent.isPending || flyerPreparation.isBusy()) return;
    publishLock.current = true;
    const publishingAuthId = getAuthIdFromStore();
    const publishingRequestId = useCreateEventStore.getState().getPublishRequestId();
    setBusy(true);
    try {

      // Paid events need a connected Stripe payout account (same gate as mobile).
      if (hasPaidTier(s)) {
        try {
          const status = await withTimeout(organizerApi.getStatus(), 15000, "payout-status");
          const ready =
            status.connected &&
            status.charges_enabled === true &&
            status.payouts_enabled === true;
          if (!ready) {
            showToast(
              "error",
              "Connect payouts first",
              "Paid events need a Stripe payout account so you can get paid.",
            );
            router.push("/feed/events/organizer-setup");
            return;
          }
        } catch {
          showToast(
            "error",
            "Couldn't verify payouts",
            "We couldn't confirm your Stripe status. Please try again.",
          );
          return;
        }
      }

      // Upload the cover to the CDN. The draft holds a blob:/data: URL from the
      // file picker — fetchable in-session — which uploadToServer turns into a
      // real media-upload URL. (Previously the blob URL was sent verbatim and
      // never resolved server-side.) Already-http URLs pass through untouched.
      // Upload the primary flyer slot (image OR video). Already-hosted
      // URLs pass through; blob:/data:/file: URLs are uploaded fresh.
      const uploadIfLocal = async (
        url: string | null | undefined,
      ) => {
        if (!url) return undefined;
        if (!/^(blob:|data:|file:)/i.test(url)) return url;
        const up = await uploadToServer(url, "events", (p) => s.setUploadProgress(p.percentage));
        if (!up.success || !up.url) {
          throw new Error(
            up.error || "Couldn't upload an image. Re-select it and try again.",
          );
        }
        return up.url;
      };

      // Upload owns real progress, cancellation and a bounded network timeout.
      const primaryUrl = await uploadIfLocal(s.flyerImage);
      // Write the hosted URL back into the draft the moment it exists: if a
      // later step fails (or iOS Safari kills the tab mid-publish), the retry
      // reuses the CDN URL instead of re-fetching a blob: that may be dead.
      if (primaryUrl && primaryUrl !== s.flyerImage) s.setFlyerImage(primaryUrl);
      // Fallback (poster) image: present when the primary is a video AND
      // the user uploaded a separate still. Stored in flyerFallbackImage.
      const posterUrl = await uploadIfLocal(s.flyerFallbackImage);
      if (posterUrl && posterUrl !== s.flyerFallbackImage)
        s.setFlyerFallbackImage(posterUrl);

      // Map the two-slot store into the persistence fields. Video flyer
      // wins for display; the still flyer IS the poster for static
      // contexts (wallet pass, OG, .ics) — single column, no
      // separate poster.
      const isVideoPrimary = s.flyerMediaType === "video" && !!primaryUrl;
      const videoFlyerUrl = isVideoPrimary ? primaryUrl : undefined;
      const flyerImageUrl = isVideoPrimary ? posterUrl ?? undefined : primaryUrl;
      const image = flyerImageUrl ?? primaryUrl;

      // Secondary gallery (`eventImages`). Upload any locally-picked blobs;
      // pass already-uploaded URLs through. A single failed image fails the
      // publish — silently dropping an image the user explicitly added is
      // worse than asking them to retry.
      const galleryUrls: string[] = [];
      for (const url of s.eventImages) {
        if (/^(blob:|data:|file:)/i.test(url)) {
          const up = await uploadToServer(url, "events");
          if (!up.success || !up.url) {
            throw new Error(
              up.error || "Couldn't upload an additional image. Re-select it and try again.",
            );
          }
          galleryUrls.push(up.url);
          // Same write-back as the flyer: a retry must not re-upload.
          s.setEventImages((prev) => prev.map((u) => (u === url ? up.url : u)));
        } else {
          galleryUrls.push(url);
        }
      }

      // A requested virtual room is required, not optional publish setup.
      const lynkRoomId = s.attachLynkRoom
        ? await prepareEventLynkRoom({
            authId: publishingAuthId,
            expectedRequestId: publishingRequestId,
            currentAuthId: getAuthIdFromStore,
            getState: useCreateEventStore.getState,
            save: (preparedLynkRoom) => useCreateEventStore.setState({ preparedLynkRoom }),
            create: () => sneakyLynkApi.createRoom({
              title: (s.title.trim() || "Event Lynk").slice(0, 100),
              topic: s.eventType || "",
              description: s.description.trim().slice(0, 500),
              hasVideo: !audioEvent,
              isPublic: false,
            }),
          })
        : undefined;

      // A free Lynk keeps the verified capacity of its host's plan. Don't
      // advertise the paid ticket limit if the server prepared a smaller room.
      let freeLynkGuestLimit: number | null = null;
      if (lynkRoomId && isSneakyLynkEventDraft(s) && !hasPaidLynkAdmission(s)) {
        const prepared = useCreateEventStore.getState().preparedLynkRoom;
        if (prepared?.requestId === publishingRequestId && prepared.authId === publishingAuthId && prepared.roomId === lynkRoomId) {
          freeLynkGuestLimit = lynkGuestLimit(prepared.maxParticipants);
        }
        // Drafts saved before capacity was cached can recover the same room.
        if (freeLynkGuestLimit === null) {
          const room = await withTimeout(sneakyLynkApi.getRoomById(lynkRoomId, { throwOnError: true }), 15000, "room-capacity");
          if (room && room.createdBy === publishingAuthId && room.id === lynkRoomId) {
            freeLynkGuestLimit = lynkGuestLimit(room.maxParticipants);
          }
        }
        if (freeLynkGuestLimit === null) {
          throw new Error("Couldn't confirm your hosting plan's room capacity. Your event has not been published. Please retry.");
        }
        setRecoveredRoomLimit({ roomId: lynkRoomId, limit: freeLynkGuestLimit });
        const capacityError = sneakyLynkEventInventoryError(s, freeLynkGuestLimit);
        if (capacityError) {
          showToast("error", "Your hosting plan has fewer seats", capacityError);
          return;
        }
      }
      const payload = buildEventInsert(s, {
        image,
        flyerImageUrl,
        videoFlyerUrl,
        lynkRoomId,
        images: galleryUrls.map((url) => ({ type: "image", url })),
      });
      if (freeLynkGuestLimit !== null) {
        payload.price = 0;
        if (!s.ticketingEnabled || !s.maxAttendees.trim() || s.ticketTiers.length > 0) {
          payload.maxAttendees = s.ticketingEnabled && s.ticketTiers.length > 0
            ? s.ticketTiers
                .filter((tier) => (tier.category ?? "admission") === "admission")
                .reduce((sum, tier) => sum + tier.quantity, 0)
            : freeLynkGuestLimit;
        }
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const created = await withTimeout(
        createEvent.mutateAsync({ ...payload, clientRequestId: publishingRequestId, expectedAuthId: publishingAuthId } as any),
        20000,
        "create-event-insert",
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const id = (created as any)?.id;
      if (created?.replayed && id) {
        // A previous attempt already created this row. Setup may have partly
        // completed before the app closed; never duplicate ticket inventory.
        const replayedDraftId = s.serverDraftId;
        s.resetDraft();
        if (replayedDraftId) {
          void import("@dvnt/app/lib/api/event-drafts")
            .then(({ eventDraftsApi }) => eventDraftsApi.delete(replayedDraftId))
            .catch((error) =>
            console.warn("[create-event] replayed draft cleanup failed", error),
          );
        }
        showToast("warning", "Event already published", "Review tickets and add-ons in Edit before sharing it.");
        if (screenMounted.current) router.push(`/feed/events/${id}/edit`);
        return;
      }


      // Every event gets at least one ticket type so it's attendable and the
      // host sees a ticket. Explicit tiers win; otherwise a single default —
      // a free "RSVP" when no price is set, else "General Admission". Ticket
      // creation is post-publish setup; if it fails, the event row is already
      // live and must not be reported as an event publish failure.
      let ticketSetupFailed = false;
      // Local editor tier id → created ticket_types uuid, so add-on per-tier
      // eligibility (requires_tier_id) can point at the real row.
      const createdTierIdByLocalId = new Map<string, string>();
      if (id) {
        try {
          if (s.ticketingEnabled && s.ticketTiers.length > 0) {
            // Sequential creation keeps tier order deterministic.
            for (const tier of s.ticketTiers) {
              const createdTier = await withTimeout(
                ticketTypesApi.create({
                  eventId: String(id),
                  name: tier.name || defaultTicketTypeName(tier.category),
                  category: tier.category || "admission",
                  priceCents: tier.priceCents,
                  quantityTotal: tier.quantity > 0 ? tier.quantity : 0,
                  maxPerUser:
                    tier.maxPerUser > 0 ? tier.maxPerUser : s.simpleMaxPerUser,
                  // The form holds the typed wall clock; store it as that
                  // time in the event's zone. These were never sent before.
                  saleStart: saleWindowLocalToInstant(tier.saleStart, s.eventTz) ?? undefined,
                  saleEnd: saleWindowLocalToInstant(tier.saleEnd, s.eventTz) ?? undefined,
                  // v2 tier model — visibility, type, early-bird pricing.
                  tierType: tier.tierType,
                  tierVisibility: tier.visibility,
                  unlockCode:
                    tier.visibility === "locked" ? tier.unlockCode : undefined,
                  priceSchedule: scheduleRowsToEntries(tier.priceSchedule),
                  subAllocations: bandRowsToSubAllocations(tier.subAllocations),
                }),
                15000,
                "ticket-type",
              );
              if (createdTier?.id) {
                createdTierIdByLocalId.set(tier.id, String(createdTier.id));
              }
            }
          } else {
            const priceCents = s.ticketingEnabled ? Math.round((parseFloat(s.ticketPrice) || 0) * 100) : 0;
            const qty = s.ticketingEnabled && s.maxAttendees.trim()
              ? parseInt(s.maxAttendees, 10)
              : freeLynkGuestLimit ?? defaultTierQuantity(s, seatCap) ?? 200;
            await withTimeout(
              ticketTypesApi.create({
                eventId: String(id),
                name: priceCents === 0 ? "RSVP" : "General Admission",
                priceCents,
                quantityTotal: qty,
                maxPerUser: s.simpleMaxPerUser > 0 ? s.simpleMaxPerUser : 4,
              }),
              15000,
              "ticket-type",
            );
          }
        } catch (ticketErr) {
          ticketSetupFailed = true;
          console.warn("[create-event] ticket setup failed after publish", ticketErr);
        }

        // Add-on catalog (WS-3). Post-publish setup like tiers: a failure
        // never rolls back the live event — the host retries from edit.
        // Prices serialize to integer cents in addon-form.ts; the checkout
        // server reprices every line under lock regardless.
        if (s.addons.length > 0) {
          try {
            for (const [i, draft] of s.addons.entries()) {
              const params = draftAddonToCreateParams(
                draft,
                String(id),
                (localTierId) => createdTierIdByLocalId.get(localTierId) ?? null,
                i,
              );
              if (!params) continue; // unnamed row — nothing to persist
              await withTimeout(addonsApi.create(params), 15000, "ticket-addon");
            }
          } catch (addonErr) {
            ticketSetupFailed = true;
            console.warn(
              "[create-event] add-on setup failed after publish",
              addonErr,
            );
          }
        }
      }

      // Invite each co-organizer. Failure to invite one shouldn't roll back
      // the event — the organizer can retry from the dashboard — so we log
      // and toast a soft warning instead of throwing.
      if (id && s.coOrganizers.length > 0) {
        const failed: string[] = [];
        for (const co of s.coOrganizers) {
          try {
            await eventsApi.addCoOrganizer(String(id), co.username, "editor");
          } catch (err) {
            console.warn("[create-event] addCoOrganizer failed", co.username, err);
            failed.push(co.username);
          }
        }
        if (failed.length > 0) {
          showToast(
            "warning",
            "Some co-organizers weren't invited",
            `Retry from the event dashboard: ${failed.map((u) => "@" + u).join(", ")}.`,
          );
        }
      }

      // Promoters copied by Duplicate Event are fresh invitations/configuration.
      // Historical earnings, attributed orders and acceptance state are never
      // part of the draft.
      if (id && !audioEvent && s.promoterTemplates.length > 0) {
        const failed: string[] = [];
        for (const promoter of s.promoterTemplates) {
          try {
            const { promotersApi } = await import("@dvnt/app/lib/api/promoters");
            await promotersApi.add({
              eventId: Number(id),
              username: promoter.username || undefined,
              displayName: promoter.displayName || undefined,
              code: promoter.code || undefined,
              customerDiscountBps: promoter.customerDiscountBps,
              promoterCommissionBps: promoter.promoterCommissionBps,
            });
          } catch (error) {
            console.warn("[create-event] promoter template failed", promoter, error);
            failed.push(promoter.displayName || promoter.username || "Promoter");
          }
        }
        if (failed.length) {
          showToast("warning", "Some promoters weren't recreated", failed.join(", "));
        }
      }

      // Standalone promo codes from the duplicated event. Copied on the
      // server, idempotent, inactive codes stay inactive.
      if (id && !audioEvent && s.draftSourceEventId) {
        try {
          const { eventDraftsApi } = await import("@dvnt/app/lib/api/event-drafts");
          const res = await eventDraftsApi.copyPromoCodes(Number(id), s.draftSourceEventId);
          if (res.skipped.length > 0) {
            showToast(
              "warning",
              "Some promo codes weren't copied",
              `Add them from Promo codes: ${res.skipped.map((p) => p.code).join(", ")}.`,
            );
          }
        } catch (error) {
          console.warn("[create-event] promo code copy failed", error);
          showToast("warning", "Promo codes not copied", "Your event is live. Add codes from Promo codes.");
        }
      }

      // Guest list. Same shape as the co-organizer write-back and for the same
      // reason: there was no event id to attach an invite to until now. One
      // batched call, and a guest who can't be added never rolls back a
      // published event — the host retries from Edit.
      if (id && s.guests.length > 0 && s.visibility === "private") {
        try {
          const res = await inviteEventGuests(
            Number(id),
            s.guests.map((g) => g.username).filter(Boolean),
          );
          const refused = res?.skipped ?? [];
          if (refused.length > 0) {
            showToast(
              "warning",
              "Some guests weren't added",
              `Add them from Edit: ${refused.map((r) => r.recipient).join(", ")}.`,
            );
          }
        } catch (guestErr) {
          console.warn("[create-event] guest invites failed", guestErr);
          showToast(
            "warning",
            "Guest list not saved",
            "Your event is live. Add guests from Edit.",
          );
        }
      }

      const publishedDraftId = s.serverDraftId;
      s.resetDraft();
      if (publishedDraftId) {
        void import("@dvnt/app/lib/api/event-drafts")
          .then(({ eventDraftsApi }) => eventDraftsApi.delete(publishedDraftId))
          .catch((error) =>
          console.warn("[create-event] published draft cleanup failed", error),
        );
      }
      if (ticketSetupFailed) {
        showToast(
          "warning",
          "Ticket setup needs attention",
          "The event was saved. Review its tickets and add-ons before sharing.",
        );
        if (screenMounted.current && id) router.push(`/feed/events/${id}/edit`);
        return;
      } else if (s.isHidden) {
        showToast("success", "Event saved", "Hide event is on. New guests can't open a share link.");
      } else if (payload.publishAt) {
        showToast("success", "Event scheduled", "The guest link will work once the event is published.");
      } else {
        showToast("success", "Published", "Your event is live.");
      }
      if (screenMounted.current) router.push(id ? webEventDetailRoute(id) : "/events");
    } catch (e) {
      if (shouldDiscardPreparedRoom(e, { authId: publishingAuthId, requestId: publishingRequestId }, {
        authId: getAuthIdFromStore(), preparedRoom: useCreateEventStore.getState().preparedLynkRoom,
      })) useCreateEventStore.setState({ preparedLynkRoom: null });
      showToast(
        "error",
        "Couldn't publish",
        e instanceof Error ? e.message : "Please try again.",
      );
    } finally {
      s.setUploadProgress(0);
      publishLock.current = false;
      setBusy(false);
    }
  };

  // Two-slot flyer model. The video slot is the priority — when both are
  // present, video plays and the image is the still-fallback (poster).
  // Uploading a video AFTER an image promotes it to primary automatically;
  // the previously-picked image stays as the fallback. Uploading an image
  // when a video is already set lands it in the fallback slot. Uploading an
  // image when there's no video makes it the primary.
  const onVideoFlyerPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.currentTarget.value = "";
    if (!file || publishLock.current) return;
    try {
      const prepared = await flyerPreparation.prepare(file);
      if (!prepared) return;
      // Use the latest store after encoding: another image may have been
      // selected while this operation was running.
      const current = useCreateEventStore.getState();
      if (current.flyerImage && current.flyerMediaType === "image" && !current.flyerFallbackImage) {
        current.setFlyerFallbackImage(current.flyerImage);
      }
      current.setFlyerImage(URL.createObjectURL(prepared));
      current.setFlyerMediaType("video");
      if (prepared !== file) {
        showToast("success", "Video ready", `${(prepared.size / (1024 * 1024)).toFixed(1)}MB, original resolution. Review the preview before publishing.`);
      }
    } catch (error) {
      showToast("error", "Couldn't prepare video", error instanceof Error ? error.message : "Please try an MP4 under 50MB.");
    }
  };

  const onImageFlyerPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!browserFileMime(file).startsWith("image/")) return;
    flyerPreparation.cancel();
    const url = URL.createObjectURL(typedBrowserFile(file));
    if (s.flyerMediaType === "video" && s.flyerImage) {
      // Video is in the primary slot — this image becomes the fallback.
      s.setFlyerFallbackImage(url);
    } else {
      // No video present — image takes the primary slot.
      s.setFlyerImage(url);
      s.setFlyerMediaType("image");
    }
    e.currentTarget.value = "";
  };

  const isVideo = s.flyerMediaType === "video";
  const publishing = busy || createEvent.isPending;
  const isHostedLynk = isSneakyLynkEventDraft(s);
  const paidLynkTicketLimit = seatCapForDisplay === undefined ? null : sneakyLynkEventMaxTickets(seatCapForDisplay);
  const knownGuestLimit = hasPaidLynkAdmission(s) ? paidLynkTicketLimit
    : recoveredRoomLimit && recoveredRoomLimit.roomId === s.preparedLynkRoom?.roomId
      ? recoveredRoomLimit.limit : lynkGuestLimit(s.preparedLynkRoom?.maxParticipants);
  const displayedGuestLimit = knownGuestLimit ?? paidLynkTicketLimit;
  const displayedInventoryIssue = displayedGuestLimit === null ? null
    : sneakyLynkEventInventoryError(s, displayedGuestLimit);

  return (
    <div data-dvnt-event-editor="" className="min-h-[100dvh] bg-[#02030A] text-white">
      <div className="mx-auto max-w-5xl px-4 pt-4 pb-28">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-extrabold">{s.serverDraftId ? "Edit event draft" : "Create event"}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => router.push("/feed/events/host#saved-event-drafts")}
              disabled={publishing || s.isSavingDraft || flyerPreparation.isPreparing}
              className="h-10 rounded-full border border-white/15 px-4 text-sm font-semibold disabled:opacity-40"
            >
              Saved drafts
            </button>
            <button
              onClick={() => void saveDraft()}
              disabled={s.isSavingDraft || publishing || flyerPreparation.isPreparing || !s.hasDraft()}
              className="h-10 px-4 rounded-full border border-white/15 bg-white/5 text-sm font-semibold text-white disabled:opacity-40"
            >
              {s.isSavingDraft ? "Saving…" : s.serverDraftId ? "Update draft" : "Save draft"}
            </button>
          </div>
        </div>
        {s.scheduleNeedsReview ? (
          <div role="alert" className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/8 px-3 py-2 text-sm text-amber-100">
            Duplicated event: choose and confirm a new date/time before publishing.
          </div>
        ) : null}
        {s.draftSourceEventId && (s.promoCodeTemplates.length > 0 || s.eventTz) ? (
          <div className="mt-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm">
            {s.eventTz ? (
              <p className="text-white/70">Times publish in {s.eventTz}, the original event's zone.</p>
            ) : null}
            {s.promoCodeTemplates.length > 0 ? (
              <>
                <p className={`${s.eventTz ? "mt-2 " : ""}font-semibold text-white`}>
                  Promo codes from the original event
                </p>
                <ul className="mt-1.5 flex flex-col gap-1">
                  {sortPromoTemplates(s.promoCodeTemplates).map((p) => (
                    <li key={p.code} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-white/80">
                        <span className="font-mono font-semibold text-white">{p.code}</span>{" "}
                        {describePromoTemplate(p)}
                      </span>
                      <span className={`shrink-0 text-xs font-semibold ${p.active ? "text-emerald-300" : "text-white/45"}`}>
                        {p.active ? "Enabled" : "Off"}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 text-xs text-white/45">
                  Off codes were expired or used up on the original, and stay off on this event.
                </p>
              </>
            ) : null}
          </div>
        ) : null}
        {publishing && (
          <div role="status" className="mt-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/70">
            {s.uploadProgress > 0 && s.uploadProgress < 100 ? "Uploading event media…" : "Publishing event…"}
            <progress aria-label="Event media upload" value={s.uploadProgress || undefined} max={100} className="mt-2 block h-1 w-full accent-[#3FDCFF]" />
          </div>
        )}
        <p className="text-sm text-white/40 mt-1">
          Title, type, date and a location are all you need to publish — the rest
          is optional.
        </p>

        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_380px] gap-5 mt-5 items-start">
          {/* ── Form ── */}
          <div className="flex flex-col gap-4">
            <Section title="Basics">
              <Field label="Event title" required error={errors.title}>
                <input
                  className={inputCls}
                  placeholder="What's the event called?"
                  value={s.title}
                  onChange={(e) => s.setTitle(e.target.value)}
                />
              </Field>
              <Field label="Event type" required error={errors.eventType}>
                <div className="relative">
                  <select
                    className={`${inputCls} appearance-none pr-9`}
                    value={s.eventType ?? ""}
                    onChange={(e) =>
                      s.setEventType((e.target.value || null) as typeof s.eventType)
                    }
                  >
                    <option value="" disabled>
                      Choose a type…
                    </option>
                    {EVENT_TYPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value} className="bg-[#02030A]">
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={16}
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-white/40"
                  />
                </div>
              </Field>
              <Field label="Description">
                <textarea
                  className={`${inputCls} h-28 py-2.5 resize-none`}
                  placeholder="Describe your event…"
                  maxLength={2000}
                  value={s.description}
                  onChange={(e) => s.setDescription(e.target.value)}
                />
              </Field>
            </Section>

            <Section title="When & Where">
              <Field label="Starts" required error={errors.date}>
                <input
                  type="datetime-local"
                  className={inputCls}
                  value={toLocalInput(s.eventDate)}
                  onChange={(e) => s.setEventDate(fromLocalInput(e.target.value))}
                />
              </Field>
              <Field label="Ends (optional)">
                <input
                  type="datetime-local"
                  className={inputCls}
                  value={toLocalInput(s.endDate)}
                  onChange={(e) =>
                    s.setEndDate(e.target.value ? fromLocalInput(e.target.value) : null)
                  }
                />
              </Field>
              <EventZonePickerWeb
                value={s.eventTz}
                onChange={s.setEventTz}
                at={resolveEventSchedule(s).startIso}
              />
              <label className="flex items-center gap-2 mt-1 text-sm text-white/75">
                <input
                  type="checkbox"
                  checked={s.isOnline}
                  onChange={(e) => s.setIsOnline(e.target.checked)}
                />
                Online event
              </label>
              {!s.isOnline ? (
                <Field label="Venue / address" required error={errors.location}>
                  <VenueSearchInput
                    value={places.input}
                    placeholder="Search a venue or address"
                    predictions={places.predictions}
                    isLoading={places.isLoading}
                    isSelecting={places.isSelecting}
                    error={places.error}
                    showDropdown={places.showDropdown}
                    onFocus={() => places.setShowDropdown(true)}
                    onChangeText={(text) => {
                      places.setInput(text);
                      s.setLocation(text);
                      if (!text.trim()) s.setLocationData(null);
                    }}
                    onSelectPrediction={places.selectPrediction}
                    onClear={() => {
                      places.clear();
                      s.setLocation("");
                      s.setLocationData(null);
                    }}
                  />
                </Field>
              ) : null}
            </Section>

            <Section title="Media">
              <p className="mb-3 text-xs text-white/55">{EVENT_FLYER_GUIDANCE}</p>
              <p className="mb-2 text-xs text-white/55">Large videos are prepared on this device to fit the 50MB upload limit. Original resolution is kept; review the preview for quality.</p>
              {flyerPreparation.isPreparing ? (
                <div className="mb-3 flex items-center gap-3 text-sm text-white/75">
                  <span role="status" aria-live="polite">Preparing video… {flyerPreparation.progress ?? 0}%</span>
                  <button type="button" className="underline" onClick={flyerPreparation.cancel}>Cancel</button>
                </div>
              ) : null}
              {/* Two flyer slots: video is priority. When both are filled,
                  the video plays and the image is the still-fallback /
                  poster. When only one is filled, that one is the flyer. */}
              <div className="grid grid-cols-2 gap-3">
                {/* Video flyer (priority). */}
                <div className="flex flex-col gap-1.5">
                  <span className={labelCls}>Video flyer (priority)</span>
                  <label style={{ aspectRatio: EVENT_FLYER_ASPECT }} className="relative flex w-full cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-dashed border-white/20 bg-white/[0.03] text-white/55">
                    {isVideo && s.flyerImage ? (
                      <video
                        src={s.flyerImage}
                        className="absolute inset-0 h-full w-full object-contain"
                        muted
                        playsInline
                      />
                    ) : (
                      <>
                        <ImagePlus size={22} />
                        <span className="text-xs">Upload .mp4 / .mov</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="video/*"
                      aria-label="Upload video flyer"
                      className="hidden"
                      onChange={onVideoFlyerPick}
                    />
                  </label>
                  {isVideo && s.flyerImage ? (
                    <button
                      type="button"
                      onClick={() => {
                        flyerPreparation.cancel();
                        // Promote the fallback (if any) into the primary
                        // slot when the video is removed — user keeps any
                        // still they uploaded.
                        if (s.flyerFallbackImage) {
                          s.setFlyerImage(s.flyerFallbackImage);
                          s.setFlyerMediaType("image");
                          s.setFlyerFallbackImage(null);
                        } else {
                          s.setFlyerImage(null);
                          s.setFlyerMediaType("image");
                        }
                      }}
                      className="self-start text-xs text-white/50 flex items-center gap-1"
                    >
                      <X size={12} /> Remove video
                    </button>
                  ) : null}
                </div>

                {/* Image flyer (primary fallback). */}
                <div className="flex flex-col gap-1.5">
                  <span className={labelCls}>Flyer image</span>
                  <label style={{ aspectRatio: EVENT_FLYER_ASPECT }} className="relative flex w-full cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-dashed border-white/20 bg-white/[0.03] text-white/55">
                    {(() => {
                      const url = isVideo ? s.flyerFallbackImage : s.flyerImage;
                      return url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={url}
                          alt=""
                          className="absolute inset-0 h-full w-full object-contain"
                        />
                      ) : (
                        <>
                          <ImagePlus size={22} />
                          <span className="text-xs">Upload image</span>
                        </>
                      );
                    })()}
                    <input
                      type="file"
                      accept="image/*"
                      aria-label="Upload flyer image"
                      className="hidden"
                      onChange={onImageFlyerPick}
                    />
                  </label>
                  {(isVideo ? s.flyerFallbackImage : s.flyerImage) ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (isVideo) {
                          s.setFlyerFallbackImage(null);
                        } else {
                          s.setFlyerImage(null);
                        }
                      }}
                      className="self-start text-xs text-white/50 flex items-center gap-1"
                    >
                      <X size={12} /> Remove image
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Secondary image gallery. Mirrors mobile's `eventImages[]`.
                  Selecting files immediately previews via blob URLs; the
                  publish flow uploads each blob to the CDN. */}
              <Field label="Additional images (optional)">
                <div className="flex flex-wrap gap-2">
                  {s.eventImages.map((url, idx) => (
                    <div
                      key={`${url}-${idx}`}
                      className="relative h-20 w-20 overflow-hidden rounded-xl bg-white/5"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          s.setEventImages(s.eventImages.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                        aria-label="Remove image"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                  <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded-xl border border-dashed border-white/20 bg-white/[0.03] text-white/55 hover:bg-white/[0.06]">
                    <Plus size={18} />
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      aria-label="Upload gallery images"
                      className="hidden"
                      onChange={(e) => {
                        const files = e.target.files;
                        if (!files || files.length === 0) return;
                        const urls = Array.from(files).map((f) =>
                          URL.createObjectURL(typedBrowserFile(f)),
                        );
                        s.setEventImages([...s.eventImages, ...urls]);
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                </div>
              </Field>

              <Field label="Sneaky Lynk room">
                <EventLynkSetup enabled={s.attachLynkRoom} onChange={s.setAttachLynkRoom} />
                {s.attachLynkRoom && s.isOnline ? (
                  <fieldset disabled={publishing} className="mt-3 flex flex-wrap gap-3 rounded-xl border border-white/10 p-3">
                    <legend className="px-1 text-xs font-semibold text-white/80">Room format</legend>
                    <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg bg-white/5 px-3 text-sm">
                      <input type="radio" name="event-lynk-mode" checked={!audioEvent} onChange={() => s.setEventLynkAudioOnly(false)} />
                      Video
                    </label>
                    <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg bg-white/5 px-3 text-sm">
                      <input type="radio" name="event-lynk-mode" checked={audioEvent} onChange={() => s.setEventLynkAudioOnly(true)} />
                      Audio only
                    </label>
                    {audioEvent ? <p className="w-full text-xs text-white/65">Always free. Guests get a free RSVP ticket. Your hosting plan sets the room size.</p> : null}
                  </fieldset>
                ) : null}
              </Field>

              <Field label="YouTube video (optional)">
                <input
                  className={inputCls}
                  placeholder="https://youtube.com/watch?v=…"
                  value={s.youtubeUrl}
                  onChange={(e) => s.setYoutubeUrl(e.target.value)}
                />
              </Field>
            </Section>

            <Section
              title="Tickets"
              subtitle={isHostedLynk
                ? "Leave ticket sales off for free RSVP. Free events use your hosting plan's room limits; only paid tickets require payouts."
                : "Leave off for a free RSVP event."}
            >
              {audioEvent ? <p className="text-sm text-white/75">Free RSVP only. No paid tickets or add-ons.</p> : <label className="flex items-center gap-2 text-sm text-white/75">
                <input
                  type="checkbox"
                  checked={s.ticketingEnabled}
                  onChange={(e) => s.setTicketingEnabled(e.target.checked)}
                />
                Sell tickets
              </label>}
              {s.ticketingEnabled ? (
                <>
                  {s.ticketTiers.length === 0 ? (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <Field label="Price (USD)" error={errors.price}>
                          <input
                            className={inputCls}
                            inputMode="decimal"
                            placeholder="0.00"
                            value={s.ticketPrice}
                            onChange={(e) => s.setTicketPrice(e.target.value)}
                          />
                        </Field>
                        <Field label="Capacity" error={displayedInventoryIssue ?? undefined}>
                          <input
                            className={inputCls}
                            inputMode="numeric"
                            placeholder={isHostedLynk
                              ? knownGuestLimit === null ? "Hosting plan" : String(knownGuestLimit)
                              : "Unlimited"}
                            value={s.maxAttendees}
                            onChange={(e) => s.setMaxAttendees(e.target.value)}
                          />
                        </Field>
                      </div>
                      <p className="text-xs text-white/55">
                        {isHostedLynk && hasPaidLynkAdmission(s) && paidLynkTicketLimit !== null
                          ? `Up to ${paidLynkTicketLimit} guest tickets; one seat is reserved for the host. `
                          : null}
                        Paid tickets must be at least $2.00.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          // Seed the array with one tier carrying the
                          // current single-tier values; users keep their
                          // typed price/capacity instead of losing it.
                          const priceCents = Math.round(
                            (parseFloat(s.ticketPrice) || 0) * 100,
                          );
                          const quantity =
                            parseInt(s.maxAttendees, 10) > 0
                              ? parseInt(s.maxAttendees, 10)
                              : 0;
                          s.setTicketTiers([
                            {
                              id: `tier-${Date.now()}`,
                              name: "General Admission",
                              category: "admission",
                              priceCents,
                              quantity,
                              maxPerUser: s.simpleMaxPerUser,
                              description: "",
                              saleStart: "",
                              saleEnd: "",
                              tierType: "ga",
                              visibility: "public",
                              unlockCode: "",
                              priceSchedule: [],
                              subAllocations: [],
                            },
                          ]);
                        }}
                        className="self-start text-xs font-semibold text-cyan-300 hover:text-cyan-200"
                      >
                        + Switch to multiple tiers
                      </button>
                    </>
                  ) : (
                    <>
                      <TicketTiersEditor />
                      {displayedInventoryIssue ? <p className={errCls} role="alert">{displayedInventoryIssue}</p> : null}
                    </>
                  )}

                  <Field label="Max tickets per person">
                    <input
                      className={inputCls}
                      inputMode="numeric"
                      placeholder="4"
                      value={String(s.simpleMaxPerUser)}
                      onChange={(e) => {
                        const n = parseInt(e.target.value, 10);
                        s.setSimpleMaxPerUser(
                          Number.isFinite(n) && n > 0 ? n : 1,
                        );
                      }}
                    />
                  </Field>

                  {hasPaidTier(s) ? (
                    <>
                      <p className="text-sm text-white/65">
                        {ORGANIZER_PAYOUT_GUIDANCE} {ORGANIZER_PAYOUT_HISTORY_HINT}
                      </p>
                      <label className="flex items-start gap-2 text-sm text-white/75 mt-1">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={s.agreementAccepted}
                          onChange={(e) => s.setAgreementAccepted(e.target.checked)}
                        />
                        <span>
                          I accept the ticketing agreement (2.5% + $1/ticket per
                          side).
                          {errors.terms ? (
                            <span className={`block ${errCls}`}>{errors.terms}</span>
                          ) : null}
                        </span>
                      </label>
                    </>
                  ) : null}
                </>
              ) : null}
            </Section>

            {!audioEvent ? <Section
              title="Ticket add-ons"
              subtitle="To sell an extra with admission, choose Per ticket, then select the admission tier under Who can buy it."
            >
              <AddonsEditor
                addons={s.addons}
                onChange={s.setAddons}
                tierOptions={s.ticketTiers.map((tier) => ({
                  id: tier.id,
                  name: tier.name,
                }))}
              />
            </Section> : null}

            <Section title="Visibility & audience">
              <Field label="Who can see this">
                <div className="flex gap-2" role="radiogroup" aria-label="Who can see this">
                  {EVENT_VISIBILITY_OPTIONS.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={s.visibility === o.value}
                      aria-label={`${o.label}. ${o.summary}.`}
                      aria-describedby={
                        s.visibility === o.value
                          ? "event-visibility-help"
                          : undefined
                      }
                      onClick={() => s.setVisibility(o.value)}
                      className={`flex-1 h-9 rounded-xl text-sm font-medium ${
                        s.visibility === o.value
                          ? "bg-white text-black"
                          : "bg-white/8 text-white/70"
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <p
                  id="event-visibility-help"
                  aria-live="polite"
                  className="mt-2 text-[12px] leading-[17px] text-white/55 rounded-xl bg-white/[0.04] border border-white/[0.06] p-3"
                >
                  <strong className="text-white">
                    {eventVisibilityCopy(s.visibility).label} ·{" "}
                  </strong>
                  {eventVisibilityCopy(s.visibility).helper}
                </p>
              </Field>
              <EventAttendanceField
                eventType={s.eventType}
                lynkRoomId={s.attachLynkRoom ? "draft-room" : null}
                showAttendees={s.showAttendees}
                hideAttendees={s.hideAttendees}
                onChange={s.setAttendeeListVisible}
              />
              <EventPublicationFieldWeb
                isHidden={s.isHidden}
                onHiddenChange={s.setIsHidden}
                publishAt={s.publishAt}
                onPublishAtChange={s.setPublishAt}
                eventTz={s.eventTz}
                error={errors.publishAt}
              />
              {isHostedLynk && s.visibility === "link_only" && s.isHidden ? (
                <p className="text-xs text-amber-200" role="status">
                  Turn off Hide event to let new guests open the link. Link only still keeps the event out of discovery.
                </p>
              ) : null}
              {/* Private only. A link-only event lets anyone holding the URL in,
                  so a guest list there would grant a permission everyone
                  already has while implying a restriction. */}
              {showsGuestList(s.visibility) ? (
                <Field label="Guest list">
                  <GuestsField />
                </Field>
              ) : null}
              <Field label="Age restriction">
                <div className="flex gap-2" role="radiogroup" aria-label="Age restriction">
                  {(["none", "18+", "21+"] as const).map((a) => (
                    <button
                      key={a}
                      type="button"
                      role="radio"
                      aria-checked={s.ageRestriction === a}
                      onClick={() => s.setAgeRestriction(a)}
                      className={`flex-1 h-9 rounded-xl text-sm font-medium ${
                        s.ageRestriction === a
                          ? "bg-white text-black"
                          : "bg-white/8 text-white/70"
                      }`}
                    >
                      {a === "none" ? "All ages" : a}
                    </button>
                  ))}
                </div>
              </Field>
              <EventContentRatingField eventType={s.eventType} organizerChoice={s.isNsfw} onChange={s.setIsNsfw} />
            </Section>

            <Section
              title="Co-organizers"
              subtitle="People who can manage this event with you."
            >
              <CoOrganizersField />
            </Section>

            {/* Advanced — progressive disclosure */}
            <button
              onClick={toggleShowAdvanced}
              className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 h-12 text-sm font-semibold text-white/70"
            >
              More details (optional)
              <ChevronDown
                size={18}
                className={`transition-transform ${showAdvanced ? "rotate-180" : ""}`}
              />
            </button>
            {showAdvanced ? (
              <Section title="More details">
                <Field label="Tags">
                  <div className="flex flex-wrap gap-2">
                    {SUGGESTED_TAGS.map((t) => (
                      <button
                        key={t}
                        onClick={() => s.toggleTag(t)}
                        className={`h-8 px-3 rounded-lg text-sm capitalize ${
                          s.tags.includes(t)
                            ? "bg-[#3FDCFF] text-black font-semibold"
                            : "bg-white/8 text-white/70"
                        }`}
                      >
                        #{t}
                      </button>
                    ))}
                    {s.tags
                      .filter((t) => !(SUGGESTED_TAGS as readonly string[]).includes(t))
                      .map((t) => (
                        <span
                          key={`custom-${t}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#3FDCFF] px-3 text-sm font-semibold text-black"
                        >
                          #{t}
                          <button
                            type="button"
                            onClick={() => s.toggleTag(t)}
                            aria-label={`Remove ${t}`}
                            className="text-black/70 hover:text-black"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                  </div>
                  {/* Custom tag input — mirrors mobile's `customTag`
                      field + addCustomTag(). Lowercases + dedups inside
                      the store. */}
                  <div className="mt-2 flex gap-2">
                    <input
                      className={`${inputCls} flex-1`}
                      placeholder="Add a custom tag…"
                      value={s.customTag}
                      onChange={(e) => s.setCustomTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          s.addCustomTag();
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => s.addCustomTag()}
                      className="h-11 rounded-xl bg-white/8 px-4 text-sm font-semibold text-white/80 hover:bg-white/12"
                    >
                      Add
                    </button>
                  </div>
                </Field>
                <Field label="Dress code">
                  <input
                    className={inputCls}
                    placeholder="e.g. All black, cocktail…"
                    value={s.dressCode}
                    onChange={(e) => s.setDressCode(e.target.value)}
                  />
                </Field>
                <Field label="Door policy">
                  <input
                    className={inputCls}
                    placeholder="e.g. 21+ with ID, no re-entry…"
                    value={s.doorPolicy}
                    onChange={(e) => s.setDoorPolicy(e.target.value)}
                  />
                </Field>
                <ChipListField
                  label="Lineup / performers"
                  items={s.lineup}
                  value={s.lineupInput}
                  onChange={s.setLineupInput}
                  onAdd={s.addLineupItem}
                  onRemove={s.removeLineupItem}
                  placeholder="Add a performer…"
                />
                <ChipListField
                  label="Perks / what's included"
                  items={s.perks}
                  value={s.perksInput}
                  onChange={s.setPerksInput}
                  onAdd={s.addPerk}
                  onRemove={s.removePerk}
                  placeholder="Add a perk…"
                />
                <Field label="Disclaimers">
                  <textarea
                    className={`${inputCls} h-20 py-2.5 resize-none`}
                    placeholder="Anything attendees should know…"
                    maxLength={500}
                    value={s.disclaimers}
                    onChange={(e) => s.setDisclaimers(e.target.value)}
                  />
                </Field>
              </Section>
            ) : null}
          </div>

          {/* ── Live preview ── */}
          <div className="hidden lg:block sticky top-24">
            <div className="text-xs uppercase tracking-wider text-white/40 font-semibold mb-2">
              Preview
            </div>
            <div className="relative w-full rounded-2xl overflow-hidden aspect-video bg-white/[0.04]">
              {s.flyerImage ? (
                isVideo ? (
                  <video
                    src={s.flyerImage}
                    className="absolute inset-0 w-full h-full object-cover"
                    muted
                    playsInline
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={s.flyerImage}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                )
              ) : null}
              <div className="absolute inset-0 bg-linear-to-t from-black/90 via-black/25 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-4">
                <div className="flex items-center gap-1.5 text-[#3FDCFF] text-xs font-semibold">
                  <Calendar size={13} />
                  {s.eventDate ? niceDate(s.eventDate) : "Date TBA"}
                </div>
                <div className="text-xl font-extrabold leading-tight mt-1 line-clamp-2">
                  {s.title || "Your event title"}
                </div>
                <div className="flex items-center gap-1.5 text-white/70 text-sm mt-1">
                  {s.isOnline ? <Globe size={13} /> : <MapPin size={13} />}
                  {s.isOnline ? "Online" : s.location || "Location"}
                </div>
              </div>
            </div>
            {s.attachLynkRoom ? <div className="mt-3"><EventLynkSetup enabled /></div> : null}
            {s.ticketingEnabled ? (
              <div className="mt-2 text-sm text-white/60">
                {parseFloat(s.ticketPrice) > 0
                  ? `$${parseFloat(s.ticketPrice).toFixed(2)} · ticketed`
                  : "Free ticket"}
              </div>
            ) : (
              <div className="mt-2 text-sm text-white/60">Free RSVP</div>
            )}
          </div>
        </div>
        <div data-event-publish-footer="" className="mt-6 border-t border-white/10 pt-5">
          <EventContentRatingSummary eventType={s.eventType} organizerChoice={s.isNsfw} />
          <button
            type="button"
            onClick={() => guardVerified("host_event", () => void publish())}
            disabled={publishing || flyerPreparation.isPreparing}
            aria-busy={publishing}
            className="min-h-12 w-full rounded-xl px-4 py-3 text-[16px] font-bold bg-linear-to-r from-[#3FDCFF] to-[#8A40CF] text-white disabled:opacity-40"
          >
            {publishing ? "Publishing…" : "Publish"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Tag-style add/remove list (lineup, perks). Avatars/chips are rounded-rect. */
function ChipListField({
  label,
  items,
  value,
  onChange,
  onAdd,
  onRemove,
  placeholder,
}: {
  label: string;
  items: string[];
  value: string;
  onChange: (v: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  placeholder: string;
}) {
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <input
          className={inputCls}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAdd();
            }
          }}
        />
        <button
          onClick={onAdd}
          className="h-11 w-11 shrink-0 rounded-xl bg-white/8 text-white/80 flex items-center justify-center"
          aria-label={`Add to ${label}`}
        >
          <Plus size={18} />
        </button>
      </div>
      {items.length > 0 ? (
        <div className="flex flex-wrap gap-2 mt-1">
          {items.map((item, i) => (
            <span
              key={`${item}-${i}`}
              className="flex items-center gap-1.5 h-8 pl-3 pr-2 rounded-lg bg-white/8 text-sm text-white/80"
            >
              {item}
              <button
                onClick={() => onRemove(i)}
                className="text-white/40 hover:text-white"
                aria-label={`Remove ${item}`}
              >
                <X size={13} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </Field>
  );
}

export default CreateEventScreen;

function toLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}
function niceDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Date TBA";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}
function slugifyTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 6)
    .join("-");
}

// ── TicketTiersEditor ───────────────────────────────────────────────
// Per-tier name / price / quantity / per-user cap / sale window.
// Mirrors the mobile multi-tier UI; stays inside the existing Section.
function TicketTiersEditor() {
  const ticketTiers = useCreateEventStore((st) => st.ticketTiers);
  const setTicketTiers = useCreateEventStore((st) => st.setTicketTiers);
  const eventTz = useCreateEventStore((st) => st.eventTz);
  const update = (idx: number, patch: Partial<typeof ticketTiers[number]>) =>
    setTicketTiers((cur) => cur.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  const remove = (idx: number) =>
    setTicketTiers((cur) => cur.filter((_, i) => i !== idx));
  const add = () =>
    setTicketTiers((cur) => [
      ...cur,
      {
        id: `tier-${Date.now()}-${cur.length}`,
        name: `Tier ${cur.length + 1}`,
        category: "admission",
        priceCents: 0,
        quantity: 0,
        maxPerUser: 4,
        description: "",
        saleStart: "",
        saleEnd: "",
        tierType: "ga" as TierType,
        visibility: "public" as TierVisibility,
        unlockCode: "",
        priceSchedule: [],
        subAllocations: [],
      },
    ]);

  return (
    <div className="flex flex-col gap-3">
      {ticketTiers.map((tier, idx) => (
        <div
          key={tier.id}
          className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <input
              className="flex-1 h-9 rounded-lg bg-white/8 px-2 text-sm font-semibold text-white outline-none"
              value={tier.name}
              placeholder="Tier name"
              onChange={(e) => update(idx, { name: e.target.value })}
            />
            <button
              type="button"
              onClick={() => remove(idx)}
              aria-label="Remove tier"
              className="text-white/40 hover:text-white/80"
            >
              <Trash2 size={16} />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5" aria-label="Ticket category">
            {TICKET_TYPE_CATEGORIES.map((option) => {
              const selected = (tier.category || "admission") === option.value;
              return (
                <button key={option.value} type="button" aria-pressed={selected}
                  onClick={() => update(idx, { category: option.value })}
                  className={`flex-1 h-8 rounded-lg text-[11px] font-semibold border ${selected ? "bg-[#3FDCFF] text-black border-transparent" : "text-white/50 border-white/12"}`}>
                  {option.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-white/50">
            {TICKET_TYPE_CATEGORIES.find((option) => option.value === (tier.category || "admission"))?.hint}
          </p>
          <div className="grid grid-cols-3 gap-2">
            <input
              className="h-9 rounded-lg bg-white/8 px-2 text-sm text-white outline-none"
              inputMode="decimal"
              placeholder="Price USD"
              value={tier.priceCents > 0 ? (tier.priceCents / 100).toString() : ""}
              onChange={(e) => {
                const dollars = parseFloat(e.target.value);
                update(idx, {
                  priceCents: Number.isFinite(dollars) ? Math.round(dollars * 100) : 0,
                });
              }}
            />
            <input
              className="h-9 rounded-lg bg-white/8 px-2 text-sm text-white outline-none"
              inputMode="numeric"
              placeholder="Quantity"
              value={tier.quantity > 0 ? String(tier.quantity) : ""}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                update(idx, { quantity: Number.isFinite(n) && n > 0 ? n : 0 });
              }}
            />
            <input
              className="h-9 rounded-lg bg-white/8 px-2 text-sm text-white outline-none"
              inputMode="numeric"
              placeholder="Max/person"
              value={tier.maxPerUser > 0 ? String(tier.maxPerUser) : ""}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                update(idx, { maxPerUser: Number.isFinite(n) && n > 0 ? n : 1 });
              }}
            />
          </div>
          <input
            className="h-9 rounded-lg bg-white/8 px-2 text-xs text-white outline-none"
            placeholder="Description (optional)"
            value={tier.description}
            onChange={(e) => update(idx, { description: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-2">
            <p className="col-span-2 text-[11px] text-white/40">
              Sale times are in the event&apos;s zone: {zoneDisplayName(eventTz)}
            </p>
            <label className="text-[11px] text-white/55">
              Sales start
              <input
                type="datetime-local"
                className="mt-1 h-9 w-full rounded-lg bg-white/8 px-2 text-xs text-white outline-none"
                value={tier.saleStart ? toLocalInput(tier.saleStart) : ""}
                onChange={(e) =>
                  update(idx, { saleStart: e.target.value ? fromLocalInput(e.target.value) : "" })
                }
              />
              {tier.saleStart ? (
                <span className="mt-0.5 block text-white/40">{saleWindowLabel(tier.saleStart, eventTz)}</span>
              ) : null}
            </label>
            <label className="text-[11px] text-white/55">
              Sales end
              <input
                type="datetime-local"
                className="mt-1 h-9 w-full rounded-lg bg-white/8 px-2 text-xs text-white outline-none"
                value={tier.saleEnd ? toLocalInput(tier.saleEnd) : ""}
                onChange={(e) =>
                  update(idx, { saleEnd: e.target.value ? fromLocalInput(e.target.value) : "" })
                }
              />
              {tier.saleEnd ? (
                <span className="mt-0.5 block text-white/40">{saleWindowLabel(tier.saleEnd, eventTz)}</span>
              ) : null}
            </label>
          </div>

          {/* Admission styles do not classify separately sold services/products. */}
          {isAdmissionCategory(tier.category) ? <div className="flex flex-col gap-1">
            <span className="text-[11px] text-white/55">Admission tier type</span>
            <div className="flex flex-wrap gap-1.5">
              {TIER_TYPE_OPTIONS.map((o) => {
                const selected = (tier.tierType ?? "ga") === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => update(idx, { tierType: o.value })}
                    className={`flex-1 h-8 rounded-lg text-[11px] font-semibold uppercase tracking-wide border ${
                      selected
                        ? "bg-white text-black border-transparent"
                        : "bg-transparent text-white/50 border-white/12 hover:text-white/80"
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div> : null}

          {/* Visibility — public / hidden / locked (+ unlock code). */}
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-white/55">Visibility</span>
            <div className="flex flex-wrap gap-1.5">
              {TIER_VISIBILITY_OPTIONS.map((o) => {
                const selected = (tier.visibility ?? "public") === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => update(idx, { visibility: o.value })}
                    className={`flex-1 h-8 rounded-lg text-[11px] font-semibold border ${
                      selected
                        ? "bg-[#3FDCFF] text-black border-transparent"
                        : "bg-transparent text-white/50 border-white/12 hover:text-white/80"
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-white/40">
              {
                TIER_VISIBILITY_OPTIONS.find(
                  (o) => o.value === (tier.visibility ?? "public"),
                )?.hint
              }
            </p>
            {tier.visibility === "locked" ? (
              <input
                className="h-9 rounded-lg bg-white/8 px-2 font-mono text-xs uppercase tracking-widest text-white outline-none placeholder:normal-case placeholder:tracking-normal placeholder:font-sans"
                placeholder="Unlock code (e.g. FRIENDS25)"
                value={tier.unlockCode ?? ""}
                onChange={(e) =>
                  update(idx, { unlockCode: e.target.value.toUpperCase() })
                }
              />
            ) : null}
          </div>

          {/* Early-bird pricing — writes ticket_types.price_schedule +
              sub_allocations exactly as the SQL resolver reads them. */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#F5C518]">
              Early-bird pricing (optional)
            </span>
            {(tier.priceSchedule ?? []).map((row, ri) => (
              <div key={`sched-${ri}`} className="flex items-center gap-2">
                <span className="text-[11px] text-white/55 shrink-0">From</span>
                <input
                  type="datetime-local"
                  className="h-9 flex-1 min-w-0 rounded-lg bg-white/8 px-2 text-xs text-white outline-none"
                  value={row.effectiveAt ? toLocalInput(row.effectiveAt) : ""}
                  onChange={(e) =>
                    update(idx, {
                      priceSchedule: (tier.priceSchedule ?? []).map((r, i) =>
                        i === ri
                          ? { ...r, effectiveAt: e.target.value ? fromLocalInput(e.target.value) : "" }
                          : r,
                      ),
                    })
                  }
                />
                <span className="text-[11px] text-white/55 shrink-0">price $</span>
                <input
                  className="h-9 w-20 rounded-lg bg-white/8 px-2 font-mono text-xs text-white outline-none"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={row.priceDollars}
                  onChange={(e) =>
                    update(idx, {
                      priceSchedule: (tier.priceSchedule ?? []).map((r, i) =>
                        i === ri ? { ...r, priceDollars: e.target.value } : r,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label="Remove price change"
                  onClick={() =>
                    update(idx, {
                      priceSchedule: (tier.priceSchedule ?? []).filter((_, i) => i !== ri),
                    })
                  }
                  className="text-white/40 hover:text-white/80"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {(tier.subAllocations ?? []).map((row, ri) => (
              <div key={`band-${ri}`} className="flex items-center gap-2">
                <span className="text-[11px] text-white/55 shrink-0">First</span>
                <input
                  className="h-9 w-16 rounded-lg bg-white/8 px-2 font-mono text-xs text-white outline-none"
                  inputMode="numeric"
                  placeholder="N"
                  value={row.quantity}
                  onChange={(e) =>
                    update(idx, {
                      subAllocations: (tier.subAllocations ?? []).map((r, i) =>
                        i === ri ? { ...r, quantity: e.target.value } : r,
                      ),
                    })
                  }
                />
                <span className="text-[11px] text-white/55 shrink-0">
                  tickets at $
                </span>
                <input
                  className="h-9 w-20 rounded-lg bg-white/8 px-2 font-mono text-xs text-white outline-none"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={row.priceDollars}
                  onChange={(e) =>
                    update(idx, {
                      subAllocations: (tier.subAllocations ?? []).map((r, i) =>
                        i === ri ? { ...r, priceDollars: e.target.value } : r,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label="Remove quantity band"
                  onClick={() =>
                    update(idx, {
                      subAllocations: (tier.subAllocations ?? []).filter((_, i) => i !== ri),
                    })
                  }
                  className="text-white/40 hover:text-white/80"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  update(idx, {
                    priceSchedule: [
                      ...(tier.priceSchedule ?? []),
                      { effectiveAt: "", priceDollars: "" },
                    ],
                  })
                }
                className="text-[11px] font-semibold text-white/60 hover:text-white"
              >
                + Price goes up at a date
              </button>
              <button
                type="button"
                onClick={() =>
                  update(idx, {
                    subAllocations: [
                      ...(tier.subAllocations ?? []),
                      { quantity: "", priceDollars: "" },
                    ],
                  })
                }
                className="text-[11px] font-semibold text-white/60 hover:text-white"
              >
                + First N tickets cheaper
              </button>
            </div>
            {(tier.priceSchedule ?? []).length > 0 &&
            (tier.subAllocations ?? []).length > 0 ? (
              <p className="text-[11px] text-white/40">
                Date-based changes win over quantity bands when both apply.
              </p>
            ) : null}
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={add}
        className="self-start inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 h-9 text-xs font-semibold text-white/85 hover:bg-white/10"
      >
        <Plus size={14} /> Add tier
      </button>
    </div>
  );
}

// ── CoOrganizersField ───────────────────────────────────────────────
// Debounced user search + click-to-add + remove chip. Reuses the same
// usersApi.searchUsers the mobile screen uses, so the result shape is
// identical and the store's `addCoOrganizer` just consumes it.
function CoOrganizersField() {
  const coOrganizers = useCreateEventStore((st) => st.coOrganizers);
  const addCoOrganizer = useCreateEventStore((st) => st.addCoOrganizer);
  const removeCoOrganizer = useCreateEventStore((st) => st.removeCoOrganizer);
  const search = useCreateEventStore((st) => st.coOrganizerSearch);
  const setSearch = useCreateEventStore((st) => st.setCoOrganizerSearch);
  const results = useCreateEventStore((st) => st.coOrganizerResults);
  const setResults = useCreateEventStore((st) => st.setCoOrganizerResults);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ponytail: native setTimeout debounce. Adding @tanstack/react-pacer
  // here is YAGNI for a single 300ms input.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (search.trim().length < 2) {
      setResults([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      try {
        const { docs } = await usersApi.searchUsers(search.trim(), 6);
        setResults(
          (docs || []).map((u: any) => ({
            id: u.id,
            authId: u.authId,
            username: u.username,
            avatar: u.avatar,
            name: u.name ?? "",
          })),
        );
      } catch {
        setResults([]);
      }
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [search, setResults]);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-[#111] px-3 h-11">
          <Search size={16} className="text-white/40" />
          <input
            className="flex-1 bg-transparent text-sm text-white placeholder:text-white/40 outline-none"
            value={search}
            placeholder="Search by name or username"
            aria-label="Search for a co-organizer by name or username"
            onChange={(e) => setSearch(e.target.value)}
          />
          {search.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setResults([]);
              }}
              className="text-white/40 hover:text-white/80"
              aria-label="Clear"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
        {results.length > 0 ? (
          <div className="absolute left-0 right-0 mt-1 z-10 max-h-56 overflow-auto rounded-2xl border border-white/10 bg-[#0E1320] shadow-xl">
            {results
              .filter((u) => !coOrganizers.some((c) => c.id === u.id))
              .map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    addCoOrganizer({
                      id: u.id,
                      authId: u.authId,
                      username: u.username,
                      avatar: u.avatar,
                      name: u.name,
                    });
                    setSearch("");
                    setResults([]);
                  }}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/5"
                >
                  {u.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={u.avatar}
                      alt=""
                      className="h-7 w-7 rounded-full object-cover"
                    />
                  ) : (
                    <div className="h-7 w-7 rounded-full bg-white/10" />
                  )}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm text-white">
                      {u.name || u.username}
                    </span>
                    <span className="truncate text-xs text-white/50">
                      @{u.username}
                    </span>
                  </span>
                </button>
              ))}
          </div>
        ) : null}
      </div>
      {coOrganizers.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {coOrganizers.map((c) => (
            <span
              key={c.id}
              title={`@${c.username}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white"
            >
              {c.name || `@${c.username}`}
              <button
                type="button"
                onClick={() => removeCoOrganizer(c.id)}
                aria-label={`Remove ${c.username}`}
                className="text-white/60 hover:text-white"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-white/45">
          Type a name or username to search. Co-organizers can edit this event
          and view its dashboard.
        </p>
      )}
    </div>
  );
}

// ── GuestsField ─────────────────────────────────────────────────────────────
// The guest list of a private event. Same search-and-chip shape as
// CoOrganizersField on purpose — one component shape, one behaviour — but the
// two grant different things, and the copy under each says which.
//
// Staged here and written after publish, because at create time there is no
// event id to hang an invite on. See the write-back in handleSubmit.
//
// ponytail: usernames only. Inviting an email address is a real path in
// `event-invite-guests`, and `can_view_event` honours it once an account
// verifies that address — but it needs a claim screen the invitee lands on
// after signup, which does not exist yet. Shipping the field without that
// screen would send mail nobody could act on.
function GuestsField() {
  const guests = useCreateEventStore((st) => st.guests);
  const addGuest = useCreateEventStore((st) => st.addGuest);
  const removeGuest = useCreateEventStore((st) => st.removeGuest);
  const search = useCreateEventStore((st) => st.guestSearch);
  const setSearch = useCreateEventStore((st) => st.setGuestSearch);
  const results = useCreateEventStore((st) => st.guestResults);
  const setResults = useCreateEventStore((st) => st.setGuestResults);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (search.trim().length < 2) {
      setResults([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      try {
        const { docs } = await usersApi.searchUsers(search.trim(), 6);
        setResults(
          (docs || []).map((u: any) => ({
            id: u.id,
            authId: u.authId,
            username: u.username,
            avatar: u.avatar,
            name: u.name ?? "",
          })),
        );
      } catch {
        setResults([]);
      }
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [search, setResults]);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-[#111] px-3 h-11">
          <Search size={16} className="text-white/40" />
          <input
            className="flex-1 bg-transparent text-sm text-white placeholder:text-white/40 outline-none"
            value={search}
            placeholder="Search by name or username"
            aria-label="Search for a guest by name or username"
            onChange={(e) => setSearch(e.target.value)}
          />
          {search.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setResults([]);
              }}
              className="text-white/40 hover:text-white/80"
              aria-label="Clear"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
        {results.length > 0 ? (
          <div className="absolute left-0 right-0 mt-1 z-10 max-h-56 overflow-auto rounded-2xl border border-white/10 bg-[#0E1320] shadow-xl">
            {results
              .filter((u) => !guests.some((g) => g.id === u.id))
              .map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    addGuest({
                      id: u.id,
                      authId: u.authId,
                      username: u.username,
                      avatar: u.avatar,
                      name: u.name,
                    });
                    setSearch("");
                    setResults([]);
                  }}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/5"
                >
                  {u.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={u.avatar}
                      alt=""
                      className="h-7 w-7 rounded-full object-cover"
                    />
                  ) : (
                    <div className="h-7 w-7 rounded-full bg-white/10" />
                  )}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm text-white">
                      {u.name || u.username}
                    </span>
                    <span className="truncate text-xs text-white/50">
                      @{u.username}
                    </span>
                  </span>
                </button>
              ))}
          </div>
        ) : null}
      </div>
      {guests.length > 0 ? (
        <>
          <div className="flex flex-wrap gap-2">
            {guests.map((g) => (
              <span
                key={g.id}
                title={`@${g.username}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 py-1 pl-1 pr-2.5 text-xs font-medium text-white"
              >
                {g.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={g.avatar}
                    alt=""
                    className="h-5 w-5 rounded-full object-cover"
                  />
                ) : (
                  <span className="h-5 w-5 rounded-full bg-white/15" />
                )}
                {g.name || `@${g.username}`}
                <button
                  type="button"
                  onClick={() => removeGuest(g.id)}
                  aria-label={`Remove ${g.username} from the guest list`}
                  className="text-white/60 hover:text-white"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          <p className="text-xs text-white/45">
            {guests.length} {guests.length === 1 ? "guest" : "guests"} · they get
            a notification when you publish. Guests can see and attend this
            event. They can&apos;t edit it — that&apos;s a co-organizer.
          </p>
        </>
      ) : (
        <p className="text-xs text-white/45">
          Nobody can find a private event, so add the people you want there.
          Guests can see and attend it; they can&apos;t edit it or see the
          dashboard.
        </p>
      )}
    </div>
  );
}

