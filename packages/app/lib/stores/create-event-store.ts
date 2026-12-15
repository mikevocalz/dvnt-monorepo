/**
 * Create Event Store — MMKV-persisted Zustand store
 *
 * Replaces all component state in create.tsx with a single persisted store.
 * Draft auto-saves on every field change. User can resume after app restart.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { mmkvStorage } from "@dvnt/app/lib/mmkv-zustand";
import { isSensitiveAttendanceEvent } from "@dvnt/app/lib/events/event-attendee-visibility";
import { deviceTimeZone, normalizeTimeZone } from "@dvnt/app/lib/events/event-zone";
import type { DraftAddon } from "@dvnt/app/features/events/create/addon-form";

type VisibilityOption = "public" | "private" | "link_only";
type AgeRestriction = "none" | "18+" | "21+";
export type TicketTypeCategory = "admission" | "product" | "service";
export type EventType =
  | "virtual_session"
  | "party"
  | "picnic"
  | "game_night"
  | "panel"
  | "happy_hour"
  | "wine_down"
  | "kickback"
  | "ball"
  | "kiki"
  | "pool_party"
  | "spoken_word"
  | "open_mic"
  | "karaoke"
  | "bike_ride"
  | "walk_run"
  | "fitness_training"
  | "yoga"
  | "meditation"
  | "bate_session"
  | "sex_party"
  | "kink_fetish_party"
  | "glory_hole"
  | "cruising"
  | "cum_dump"
  | "training"
  | "cooking_class"
  | "mixology"
  | "dance_class"
  | "other";

interface LocationData {
  name: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  /** Formatted street address (from Places `formattedAddress`) → location_address. */
  address?: string;
}

interface CoOrganizer {
  id: string;
  authId?: string;
  username: string;
  avatar: string;
  /** Display name from the user search, so a staged chip can read "Micah
   *  Marquez" rather than only "@micah_marquez". Optional: drafts persisted
   *  before this field existed rehydrate without it, and the chip falls back
   *  to the handle. */
  name?: string;
}

/**
 * Someone invited to SEE and ATTEND a private event — not to manage it.
 * Same shape as a co-organizer because both come out of the same user search,
 * but they land in different tables: staff in `event_co_organizers`, guests in
 * `event_invites`. Staged here and written after publish, because at create
 * time there is no event id to attach an invite to.
 */
export type EventGuestDraft = CoOrganizer;

export interface PromoterTemplateDraft {
  username: string | null;
  displayName: string;
  code: string;
  customerDiscountBps: number;
  promoterCommissionBps: number;
}

/**
 * A standalone promo code on the event a draft was duplicated from. Display
 * only: event-drafts copy_promo_codes re-reads the source on publish.
 */
export interface PromoCodeTemplateDraft {
  code: string;
  discountType: string;
  discountValue: number;
  maxUses: number | null;
  validFrom: string | null;
  validUntil: string | null;
  ticketTierName: string | null;
  /** Redeemable right now by the rules in _shared/apply-promo-code.ts. */
  active: boolean;
}

/** Editor row → `price_schedule` jsonb entry ("price changes to $X at T"). */
export interface TierScheduleRow {
  effectiveAt: string; // ISO — when the new price takes effect
  priceDollars: string;
}
/** Editor row → `sub_allocations` jsonb band ("first N tickets at $X"). */
export interface TierBandRow {
  quantity: string;
  priceDollars: string;
}

interface TicketTier {
  id: string;
  name: string;
  category: TicketTypeCategory;
  priceCents: number;
  quantity: number;
  maxPerUser: number;
  description: string;
  saleStart: string;
  saleEnd: string;
  // ── v2 tier model (migration 20260613000000). Optional so drafts persisted
  //    before this shipped hydrate cleanly from MMKV.
  tierType?: "ga" | "vip" | "early_bird" | "table_service" | "group_bundle" | "comp" | "donation";
  visibility?: "public" | "hidden" | "locked";
  unlockCode?: string;
  priceSchedule?: TierScheduleRow[];
  subAllocations?: TierBandRow[];
}

// Fields that persist as a draft
interface DraftFields {
  clientRequestId: string | null;
  preparedLynkRoom: { requestId: string; authId: string; roomId: string; maxParticipants?: number } | null;
  /** Server-backed named draft identity; null means this is only the local autosave. */
  serverDraftId: string | null;
  serverDraftRevision: number | null;
  /** Live event this draft was intentionally duplicated from. */
  draftSourceEventId: number | null;
  /** Duplicate Event cannot publish until the organizer explicitly picks a date. */
  scheduleNeedsReview: boolean;
  title: string;
  description: string;
  location: string;
  locationData: LocationData | null;
  eventImages: string[];
  tags: string[];
  eventDate: string; // ISO string — Date can't be serialized
  endDate: string | null;
  /**
   * IANA zone the picked date/time belongs to. eventDate/endDate hold the
   * wall clock as a device-local ISO; event-form.ts re-reads that wall clock
   * in this zone when it builds the stored instant.
   */
  eventTz: string;
  ticketPrice: string;
  maxAttendees: string;
  youtubeUrl: string;
  attachLynkRoom: boolean;
  eventLynkAudioOnly: boolean;
  /** Explicit organizer opt-in; missing and null legacy values stay off. */
  showAttendees: boolean | null;
  hideAttendees: boolean;
  ticketingEnabled: boolean;
  visibility: VisibilityOption;
  /** E06: hidden from everyone but host, co-hosts, invitees, ticket holders. */
  isHidden: boolean;
  /**
   * E06: when the event goes public, as a device-local ISO holding the typed
   * wall clock (like eventDate); "" = as soon as it is published.
   */
  publishAt: string;
  ageRestriction: AgeRestriction;
  isOnline: boolean;
  dressCode: string;
  doorPolicy: string;
  lineup: string[];
  perks: string[];
  ticketTiers: TicketTier[];
  /** Add-on catalog draft (WS-3). requiresTierId references the LOCAL tier
   *  editor id; resolved to the created ticket_types uuid at publish. */
  addons: DraftAddon[];
  coOrganizers: CoOrganizer[];
  guests: EventGuestDraft[];
  /** Fresh promoter invitations to recreate after publishing a duplicated event. */
  promoterTemplates: PromoterTemplateDraft[];
  /** Promo codes the duplicated event will carry; shown on review. */
  promoCodeTemplates: PromoCodeTemplateDraft[];
  flyerImage: string | null;
  flyerMediaType: "image" | "video";
  // Fallback still image shown when the primary flyer is a video and the
  // player can't autoplay (RSC, low-power mode, accessibility prefs). Only
  // consulted when `flyerMediaType === "video"`. Optional.
  flyerFallbackImage: string | null;
  eventType: EventType | null;
  disclaimers: string;
  // The organizer’s choice, not the effective rating required by the category.
  isNsfw: boolean;
}

// UI-only fields (not persisted, but in store to comply with Zustand-only rule)
interface UIFields {
  showDatePicker: boolean;
  showTimePicker: boolean;
  showEndDatePicker: boolean;
  showEndTimePicker: boolean;
  isSubmitting: boolean;
  isSavingDraft: boolean;
  uploadProgress: number;
  customTag: string;
  lineupInput: string;
  perksInput: string;
  ticketTierName: string;
  simpleMaxPerUser: number;
  coOrganizerSearch: string;
  coOrganizerResults: {
    id: string;
    authId?: string;
    username: string;
    avatar: string;
    name: string;
  }[];
  guestSearch: string;
  guestResults: {
    id: string;
    authId?: string;
    username: string;
    avatar: string;
    name: string;
  }[];
  currentStep: number;
  totalSteps: number;
  agreementAccepted: boolean;
}

interface CreateEventActions {
  getPublishRequestId: () => string;
  setServerDraftMeta: (id: string | null, revision: number | null) => void;
  setPromoterTemplates: (
    v: PromoterTemplateDraft[] | ((prev: PromoterTemplateDraft[]) => PromoterTemplateDraft[]),
  ) => void;
  loadServerDraft: (
    payload: Partial<DraftFields>,
    meta: { id: string; revision: number },
  ) => void;
  // Draft field setters
  setTitle: (v: string) => void;
  setDescription: (v: string) => void;
  setLocation: (v: string) => void;
  setLocationData: (v: LocationData | null) => void;
  setEventImages: (v: string[] | ((prev: string[]) => string[])) => void;
  setTags: (v: string[] | ((prev: string[]) => string[])) => void;
  setEventDate: (v: string) => void;
  setEndDate: (v: string | null) => void;
  setEventTz: (v: string) => void;
  setTicketPrice: (v: string) => void;
  setMaxAttendees: (v: string) => void;
  setYoutubeUrl: (v: string) => void;
  setAttachLynkRoom: (v: boolean) => void;
  setEventLynkAudioOnly: (v: boolean) => void;
  setShowAttendees: (v: boolean) => void;
  setAttendeeListVisible: (v: boolean) => void;
  setTicketingEnabled: (v: boolean) => void;
  setVisibility: (v: VisibilityOption) => void;
  setIsHidden: (v: boolean) => void;
  setPublishAt: (v: string) => void;
  setAgeRestriction: (v: AgeRestriction) => void;
  setIsOnline: (v: boolean) => void;
  setDressCode: (v: string) => void;
  setDoorPolicy: (v: string) => void;
  setLineup: (v: string[] | ((prev: string[]) => string[])) => void;
  setPerks: (v: string[] | ((prev: string[]) => string[])) => void;
  setTicketTiers: (
    v: TicketTier[] | ((prev: TicketTier[]) => TicketTier[]),
  ) => void;
  setAddons: (v: DraftAddon[] | ((prev: DraftAddon[]) => DraftAddon[])) => void;
  setFlyerImage: (v: string | null) => void;
  setFlyerMediaType: (v: "image" | "video") => void;
  setFlyerFallbackImage: (v: string | null) => void;
  setEventType: (v: EventType | null) => void;
  setDisclaimers: (v: string) => void;
  setIsNsfw: (v: boolean) => void;

  // UI-only setters
  setShowDatePicker: (v: boolean) => void;
  setShowTimePicker: (v: boolean) => void;
  setShowEndDatePicker: (v: boolean) => void;
  setShowEndTimePicker: (v: boolean) => void;
  setIsSubmitting: (v: boolean) => void;
  setIsSavingDraft: (v: boolean) => void;
  setUploadProgress: (v: number) => void;
  setCustomTag: (v: string) => void;
  setLineupInput: (v: string) => void;
  setPerksInput: (v: string) => void;
  setTicketTierName: (v: string) => void;
  setSimpleMaxPerUser: (v: number) => void;
  setAgreementAccepted: (v: boolean) => void;

  // Helpers
  toggleTag: (tag: string) => void;
  addCustomTag: () => void;
  addLineupItem: () => void;
  addPerk: () => void;
  addCoOrganizer: (user: CoOrganizer) => void;
  removeCoOrganizer: (userId: string) => void;
  setCoOrganizerSearch: (v: string) => void;
  setCoOrganizerResults: (
    v: {
      id: string;
      authId?: string;
      username: string;
      avatar: string;
      name: string;
    }[],
  ) => void;
  addGuest: (user: EventGuestDraft) => void;
  removeGuest: (userId: string) => void;
  setGuestSearch: (v: string) => void;
  setGuestResults: (
    v: {
      id: string;
      authId?: string;
      username: string;
      avatar: string;
      name: string;
    }[],
  ) => void;
  removeLineupItem: (index: number) => void;
  removePerk: (index: number) => void;
  setCurrentStep: (step: number) => void;
  nextStep: () => void;
  prevStep: () => void;
  canProceed: () => boolean;
  hasDraft: () => boolean;
  resetDraft: () => void;
}

type CreateEventState = DraftFields & UIFields & CreateEventActions;

const DRAFT_DEFAULTS: DraftFields = {
  clientRequestId: null,
  preparedLynkRoom: null,
  serverDraftId: null,
  serverDraftRevision: null,
  draftSourceEventId: null,
  scheduleNeedsReview: false,
  title: "",
  description: "",
  location: "",
  locationData: null,
  eventImages: [],
  tags: [],
  eventDate: new Date().toISOString(),
  endDate: null,
  eventTz: deviceTimeZone(),
  ticketPrice: "",
  maxAttendees: "",
  youtubeUrl: "",
  attachLynkRoom: false,
  eventLynkAudioOnly: false,
  showAttendees: false,
  hideAttendees: false,
  ticketingEnabled: false,
  visibility: "public",
  isHidden: false,
  publishAt: "",
  ageRestriction: "none",
  isOnline: false,
  dressCode: "",
  doorPolicy: "",
  lineup: [],
  perks: [],
  ticketTiers: [],
  addons: [],
  coOrganizers: [],
  guests: [],
  promoterTemplates: [],
  promoCodeTemplates: [],
  flyerImage: null,
  flyerMediaType: "image",
  flyerFallbackImage: null,
  eventType: null,
  disclaimers: "",
  isNsfw: false,
};

const UI_DEFAULTS: UIFields = {
  showDatePicker: false,
  showTimePicker: false,
  showEndDatePicker: false,
  showEndTimePicker: false,
  isSubmitting: false,
  isSavingDraft: false,
  uploadProgress: 0,
  customTag: "",
  lineupInput: "",
  perksInput: "",
  ticketTierName: "",
  simpleMaxPerUser: 4,
  coOrganizerSearch: "",
  coOrganizerResults: [],
  guestSearch: "",
  guestResults: [],
  currentStep: 0,
  totalSteps: 6,
  agreementAccepted: false,
};

// Helper to resolve functional updaters
function resolve<T>(v: T | ((prev: T) => T), prev: T): T {
  return typeof v === "function" ? (v as (prev: T) => T)(prev) : v;
}

export const useCreateEventStore = create<CreateEventState>()(
  persist(
    (set, get) => ({
      ...DRAFT_DEFAULTS,
      ...UI_DEFAULTS,

      // Draft field setters
      setTitle: (v) => set({ title: v }),
      setDescription: (v) => set({ description: v }),
      setLocation: (v) => set({ location: v }),
      setLocationData: (v) =>
        set({ locationData: v, location: v?.name || get().location }),
      setEventImages: (v) =>
        set((s) => ({ eventImages: resolve(v, s.eventImages) })),
      setTags: (v) => set((s) => ({ tags: resolve(v, s.tags) })),
      setEventDate: (v) => set({ eventDate: v, scheduleNeedsReview: false }),
      setEndDate: (v) => set({ endDate: v }),
      setEventTz: (v) => set({ eventTz: v }),
      setTicketPrice: (v) => set({ ticketPrice: v }),
      setMaxAttendees: (v) => set({ maxAttendees: v }),
      setYoutubeUrl: (v) => set({ youtubeUrl: v }),
      setAttachLynkRoom: (v) => set((s) => ({
        attachLynkRoom: v,
        // Linking an ordinary event must not inherit a past opt-in.
        ...(!isSensitiveAttendanceEvent({ eventType: s.eventType, lynkRoomId: s.attachLynkRoom ? "draft-room" : null }) && v
          ? { showAttendees: false } : {}),
      })),
      setEventLynkAudioOnly: (v) => set((s) => ({
        eventLynkAudioOnly: v,
        ...(s.eventLynkAudioOnly !== v ? { preparedLynkRoom: null } : {}),
      })),
      setShowAttendees: (v) => set({ showAttendees: v === true }),
      setAttendeeListVisible: (v) => set((s) => isSensitiveAttendanceEvent({ eventType: s.eventType, lynkRoomId: s.attachLynkRoom ? "draft-room" : null })
        ? { showAttendees: v === true, ...(v === true ? { hideAttendees: false } : {}) }
        : { hideAttendees: v !== true }),
      setTicketingEnabled: (v) => set({ ticketingEnabled: v }),
      setVisibility: (v) => set({ visibility: v }),
      setIsHidden: (v) => set({ isHidden: v }),
      setPublishAt: (v) => set({ publishAt: v }),
      setAgeRestriction: (v) => set({ ageRestriction: v }),
      setIsOnline: (v) => set((s) => ({
        isOnline: v,
        ...(s.eventLynkAudioOnly && s.isOnline !== v ? { preparedLynkRoom: null } : {}),
      })),
      setDressCode: (v) => set({ dressCode: v }),
      setDoorPolicy: (v) => set({ doorPolicy: v }),
      setLineup: (v) => set((s) => ({ lineup: resolve(v, s.lineup) })),
      setPerks: (v) => set((s) => ({ perks: resolve(v, s.perks) })),
      setTicketTiers: (v) =>
        set((s) => ({ ticketTiers: resolve(v, s.ticketTiers) })),
      setAddons: (v) => set((s) => ({ addons: resolve(v, s.addons) })),
      setFlyerImage: (v) => set({ flyerImage: v }),
      setFlyerMediaType: (v) => set({ flyerMediaType: v }),
      setFlyerFallbackImage: (v) => set({ flyerFallbackImage: v }),
      setEventType: (v) => set((s) => ({
        eventType: v,
        ...(!isSensitiveAttendanceEvent({ eventType: s.eventType, lynkRoomId: s.attachLynkRoom ? "draft-room" : null }) &&
          isSensitiveAttendanceEvent({ eventType: v, lynkRoomId: s.attachLynkRoom ? "draft-room" : null })
          ? { showAttendees: false } : {}),
      })),
      setDisclaimers: (v) => set({ disclaimers: v }),
      setIsNsfw: (v) => set({ isNsfw: v === true }),
      setServerDraftMeta: (id, revision) =>
        set({ serverDraftId: id, serverDraftRevision: revision }),
      setPromoterTemplates: (v) =>
        set((s) => ({ promoterTemplates: resolve(v, s.promoterTemplates) })),
      loadServerDraft: (payload, meta) =>
        set({
          ...DRAFT_DEFAULTS,
          ...UI_DEFAULTS,
          ...payload,
          showAttendees: payload.showAttendees === true,
          hideAttendees: payload.hideAttendees === true,
          // Older drafts don't record why Spicy was enabled. Keep a saved
          // true until the organizer explicitly unchecks it.
          isNsfw: payload.isNsfw === true,
          // A duplicated draft carries its source event's zone. A draft saved
          // without one (or with a zone Intl does not know) falls back to this
          // device's zone, which is what its wall clock was typed in.
          eventTz: normalizeTimeZone(payload.eventTz) ?? deviceTimeZone(),
          // A server draft is configuration, never a continuation of a live
          // publish idempotency operation from another device.
          clientRequestId: null,
          preparedLynkRoom: null,
          serverDraftId: meta.id,
          serverDraftRevision: meta.revision,
        }),

      getPublishRequestId: () => {
        const existing = get().clientRequestId;
        if (existing) return existing;
        const id = `event-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
        set({ clientRequestId: id });
        return id;
      },

      // UI-only setters
      setShowDatePicker: (v) => set({ showDatePicker: v }),
      setShowTimePicker: (v) => set({ showTimePicker: v }),
      setShowEndDatePicker: (v) => set({ showEndDatePicker: v }),
      setShowEndTimePicker: (v) => set({ showEndTimePicker: v }),
      setIsSubmitting: (v) => set({ isSubmitting: v }),
      setIsSavingDraft: (v) => set({ isSavingDraft: v }),
      setUploadProgress: (v) => set({ uploadProgress: v }),
      setCustomTag: (v) => set({ customTag: v }),
      setLineupInput: (v) => set({ lineupInput: v }),
      setPerksInput: (v) => set({ perksInput: v }),
      setTicketTierName: (v) => set({ ticketTierName: v }),
      setSimpleMaxPerUser: (v) => set({ simpleMaxPerUser: v }),
      setAgreementAccepted: (v) => set({ agreementAccepted: v }),

      // Helpers
      toggleTag: (tag) =>
        set((s) => ({
          tags: s.tags.includes(tag)
            ? s.tags.filter((t) => t !== tag)
            : [...s.tags, tag],
        })),

      addCustomTag: () => {
        const trimmed = get().customTag.trim().toLowerCase();
        if (trimmed && !get().tags.includes(trimmed)) {
          set((s) => ({ tags: [...s.tags, trimmed], customTag: "" }));
        }
      },

      addLineupItem: () => {
        const trimmed = get().lineupInput.trim();
        if (trimmed) {
          set((s) => ({ lineup: [...s.lineup, trimmed], lineupInput: "" }));
        }
      },

      addPerk: () => {
        const trimmed = get().perksInput.trim();
        if (trimmed) {
          set((s) => ({ perks: [...s.perks, trimmed], perksInput: "" }));
        }
      },

      addCoOrganizer: (user) => {
        if (!get().coOrganizers.some((c) => c.id === user.id)) {
          set((s) => ({
            coOrganizers: [...s.coOrganizers, user],
            coOrganizerSearch: "",
          }));
        }
      },

      removeCoOrganizer: (userId) =>
        set((s) => ({
          coOrganizers: s.coOrganizers.filter((c) => c.id !== userId),
        })),

      setCoOrganizerSearch: (v) => set({ coOrganizerSearch: v }),

      setCoOrganizerResults: (v) => set({ coOrganizerResults: v }),

      addGuest: (user) => {
        if (!get().guests.some((g) => g.id === user.id)) {
          set((s) => ({ guests: [...s.guests, user], guestSearch: "" }));
        }
      },

      removeGuest: (userId) =>
        set((s) => ({ guests: s.guests.filter((g) => g.id !== userId) })),

      setGuestSearch: (v) => set({ guestSearch: v }),

      setGuestResults: (v) => set({ guestResults: v }),

      removeLineupItem: (index) =>
        set((s) => ({ lineup: s.lineup.filter((_, i) => i !== index) })),

      removePerk: (index) =>
        set((s) => ({ perks: s.perks.filter((_, i) => i !== index) })),

      setCurrentStep: (step) => set({ currentStep: step }),

      nextStep: () =>
        set((s) => {
          let next = Math.min(s.currentStep + 1, s.totalSteps - 1);
          // Skip ticketing terms step for free events
          if (next === 4 && !s.ticketingEnabled) next = 5;
          return { currentStep: next };
        }),

      prevStep: () =>
        set((s) => {
          let prev = Math.max(s.currentStep - 1, 0);
          // Skip ticketing terms step for free events
          if (prev === 4 && !s.ticketingEnabled) prev = 3;
          return { currentStep: prev };
        }),

      canProceed: () => {
        const s = get();
        switch (s.currentStep) {
          case 0: // Info — Title + Event Type are required to proceed
            return s.title.trim().length > 0 && s.eventType != null;
          case 1: // Media
            return true;
          case 2: // Venue
            return s.location.trim().length > 0 || s.isOnline;
          case 3: // Details
            return true;
          case 4: // Agreement — must accept before proceeding (skip for free events)
            return !s.ticketingEnabled || s.agreementAccepted;
          case 5: // Review
            return true;
          default:
            return true;
        }
      },

      hasDraft: () => {
        const s = get();
        return !!(
          s.title.trim() ||
          s.description.trim() ||
          s.eventImages.length > 0
        );
      },

      resetDraft: () =>
        set({ ...DRAFT_DEFAULTS, eventTz: deviceTimeZone(), ...UI_DEFAULTS }),
    }),
    {
      name: "create-event-draft",
      storage: mmkvStorage,
      // A `blob:` URL is scoped to the document that created it, so any one
      // found during rehydration is dead by definition (the page reloaded).
      // iOS Safari reloads the tab whenever the user app-switches away, so a
      // draft with picked-but-unpublished media used to rehydrate with dead
      // blob: URLs that LOOKED like images but failed every publish with
      // "Failed to fetch". Drop them so the composer shows the truth and the
      // user re-picks. Native never produces blob: URLs (file:// copies
      // persist), so the scrub is a no-op there.
      merge: (persisted, current) => {
        const p = { ...(persisted as Partial<CreateEventState>) };
        const dead = (u: unknown) =>
          typeof u === "string" && u.startsWith("blob:");
        if (dead(p.flyerImage)) {
          p.flyerImage = null;
          p.flyerMediaType = "image";
        }
        if (dead(p.flyerFallbackImage)) p.flyerFallbackImage = null;
        if (Array.isArray(p.eventImages)) {
          p.eventImages = p.eventImages.filter((u) => !dead(u));
        }
        return { ...current, ...p, showAttendees: p.showAttendees === true, hideAttendees: p.hideAttendees === true, isNsfw: p.isNsfw === true };
      },
      partialize: (state) => ({
        clientRequestId: state.clientRequestId,
        preparedLynkRoom: state.preparedLynkRoom,
        serverDraftId: state.serverDraftId,
        serverDraftRevision: state.serverDraftRevision,
        draftSourceEventId: state.draftSourceEventId,
        scheduleNeedsReview: state.scheduleNeedsReview,
        title: state.title,
        description: state.description,
        location: state.location,
        locationData: state.locationData,
        eventImages: state.eventImages,
        tags: state.tags,
        eventDate: state.eventDate,
        endDate: state.endDate,
        eventTz: state.eventTz,
        ticketPrice: state.ticketPrice,
        maxAttendees: state.maxAttendees,
        youtubeUrl: state.youtubeUrl,
        attachLynkRoom: state.attachLynkRoom,
        eventLynkAudioOnly: state.eventLynkAudioOnly === true,
        showAttendees: state.showAttendees === true,
        hideAttendees: state.hideAttendees === true,
        ticketingEnabled: state.ticketingEnabled,
        visibility: state.visibility,
        isHidden: state.isHidden,
        publishAt: state.publishAt,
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
        promoCodeTemplates: state.promoCodeTemplates,
        flyerImage: state.flyerImage,
        flyerMediaType: state.flyerMediaType,
        flyerFallbackImage: state.flyerFallbackImage,
        eventType: state.eventType,
        disclaimers: state.disclaimers,
        isNsfw: state.isNsfw,
        // Resume on the step the user left off (was always reopening at Info).
        currentStep: state.currentStep,
      }),
    },
  ),
);
