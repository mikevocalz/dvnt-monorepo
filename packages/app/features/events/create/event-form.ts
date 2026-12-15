/**
 * Event Creation — shared form core (PROMPT 20).
 *
 * The SINGLE source of truth for event-creation field metadata, validation and
 * the publish payload, shared by the mobile wizard (create.tsx) and the web
 * multi-section form (event-create.web.tsx). Mobile and web render different
 * layouts but MUST stay one schema: same fields, same validation, same payload.
 *
 * Storage contract:
 *  - Canonical Event Type persists to events.event_type; the existing category
 *    enum remains the legacy broad taxonomy. Read adapters prefer event_type.
 *  - There is no tags column; category is only a legacy fallback for old clients.
 *  - Paid tiers must be >= $2.00 (MIN_PAID_TIER_CENTS) or server-side fee
 *    computation produces a negative organizer transfer at checkout.
 */

import { resolveEventContentRating } from "../../../lib/events/event-spicy.ts";
import type { EventType } from "@dvnt/app/lib/stores/create-event-store";
import {
  deviceTimeZone,
  localIsoToZonedIso,
  normalizeTimeZone,
} from "../../../lib/events/event-zone.ts";
import {
  publishAtError,
  publishAtLocalToInstant,
} from "../../../lib/events/event-publication.ts";

// ── Event Type taxonomy (canonical) ─────────────────────────────────────────
// Compatibility export for existing creation consumers; definitions also serve editors/cards.
// eslint-disable-next-line no-barrel-files/no-barrel-files
export { EVENT_TYPE_LABELS, EVENT_TYPE_OPTIONS } from "../../../lib/events/event-type.ts";

/** Suggested freeform tags surfaced in both create flows. */
export const SUGGESTED_TAGS = [
  "music",
  "tech",
  "networking",
  "food",
  "art",
  "sports",
  "nightlife",
  "wellness",
  "education",
  "charity",
] as const;

/** Paid tiers below this floor produce a negative organizer transfer at checkout. */
export const MIN_PAID_TIER_CENTS = 200;

// ── The slice of the create-event store the shared core reads ────────────────
export interface TicketTierLike {
  priceCents: number;
  quantity?: number;
  category?: string;
}

export interface EventFormDraft {
  title: string;
  description: string;
  /** Picker value: a device-local ISO whose wall clock the organizer typed. */
  eventDate: string;
  endDate: string | null;
  /**
   * IANA zone the typed wall clock belongs to. Missing on drafts saved before
   * the zone picker existed; those fall back to the device zone, which is what
   * they were typed in.
   */
  eventTz?: string | null;
  location: string;
  locationData: {
    name?: string;
    latitude?: number;
    longitude?: number;
    address?: string;
  } | null;
  isOnline: boolean;
  eventType: EventType | null;
  tags: string[];
  visibility: "public" | "private" | "link_only";
  /** E06. Optional so drafts saved before it existed still type-check. */
  isHidden?: boolean;
  /** E06: typed wall clock as a device-local ISO; "" = public on publish. */
  publishAt?: string;
  ageRestriction: "none" | "18+" | "21+";
  isNsfw: boolean;
  dressCode: string;
  doorPolicy: string;
  lineup: string[];
  perks: string[];
  disclaimers: string;
  youtubeUrl: string;
  /** Host this event inside a Sneaky Lynk room (created on publish). */
  attachLynkRoom: boolean;
  /** Attendee profiles are opt-in for protected events; legacy drafts default off. */
  showAttendees?: boolean | null;
  hideAttendees?: boolean;
  ticketingEnabled: boolean;
  ticketPrice: string;
  maxAttendees: string;
  ticketTiers: TicketTierLike[];
  agreementAccepted: boolean;
  /** Duplicated events must get an explicit new schedule before publish. */
  scheduleNeedsReview?: boolean;
}

// ── Ticketing helpers ────────────────────────────────────────────────────────

/** True when ticketing is on AND at least one tier (or the flat price) is paid. */
export function hasPaidTier(d: EventFormDraft): boolean {
  if (!d.ticketingEnabled) return false;
  if (d.ticketTiers.length > 0) return d.ticketTiers.some((t) => t.priceCents > 0);
  const flat = parseFloat(d.ticketPrice);
  return Number.isFinite(flat) && flat > 0;
}

// ── Sneaky Lynk event inventory ───────────────────────────────────────

/**
 * Tickets a Sneaky Lynk event can sell: one seat each, with one seat of the
 * room seat cap (lynk_room_seat_cap(), lib/api/lynk-seat-cap.ts) held for the
 * host. The server applies the same rule and also holds a co-host's seat.
 */
export function sneakyLynkEventMaxTickets(seatCap: number): number {
  return seatCap - 1;
}

type InventoryDraft = Pick<
  EventFormDraft,
  "isOnline" | "attachLynkRoom" | "ticketingEnabled" | "maxAttendees" | "ticketTiers"
>;

/** An online event held in its Lynk room: every admission uses a seat. */
export function isSneakyLynkEventDraft(d: InventoryDraft): boolean {
  return d.isOnline && d.attachLynkRoom;
}

/**
 * Quantity for the single default tier when the organizer leaves capacity
 * blank. A Sneaky Lynk event needs the seat cap; null when it isn't known.
 */
export function defaultTierQuantity(d: InventoryDraft, seatCap: number | null | undefined): number | null {
  if (!isSneakyLynkEventDraft(d)) return 200;
  return seatCap ? sneakyLynkEventMaxTickets(seatCap) : null;
}

/**
 * A Sneaky Lynk event must not sell more tickets than its room has seats, or a
 * guest pays and is turned away at a full room. Null when the draft is fine or
 * is not a Sneaky Lynk event.
 */
export function sneakyLynkEventInventoryError(
  d: InventoryDraft,
  guestLimit: number,
): string | null {
  if (!isSneakyLynkEventDraft(d) || !d.ticketingEnabled) return null;
  const limit = `A Sneaky Lynk event seats ${guestLimit + 1} people including you, so it can offer up to ${guestLimit} tickets.`;
  const lower = `Lower the capacity to ${guestLimit} or fewer.`;
  const admission = d.ticketTiers.filter((tier) => (tier.category ?? "admission") === "admission");
  if (admission.length === 0) {
    if (d.ticketTiers.length > 0) return "Add an admission tier so guests can enter. Add-ons do not include entry.";
    const capacity = d.maxAttendees.trim();
    if (!capacity) return null;
    const flat = Number(capacity);
    if (!/^\d+$/.test(capacity) || !Number.isSafeInteger(flat) || flat <= 0) {
      return `${limit} Enter a whole number of tickets.`;
    }
    return flat > guestLimit ? `${limit} ${lower}` : null;
  }
  if (admission.some((tier) => !Number.isInteger(tier.quantity) || tier.quantity! <= 0)) {
    return `${limit} Set a quantity on every ticket tier.`;
  }
  const total = admission.reduce((sum, tier) => sum + tier.quantity!, 0);
  return total > guestLimit
    ? `${limit} Your tiers add up to ${total}; lower them to ${guestLimit} or fewer.`
    : null;
}

/** Paid add-ons do not turn an otherwise free event into an expanded paid room. */
export function hasPaidLynkAdmission(d: EventFormDraft): boolean {
  if (!d.ticketingEnabled) return false;
  return d.ticketTiers.length === 0
    ? hasPaidTier(d)
    : d.ticketTiers.some((tier) => (tier.category ?? "admission") === "admission" && tier.priceCents > 0);
}

/** The room API already applied the host subscription and the seat cap; reserve one seat for the host. */
export function lynkGuestLimit(maxParticipants?: number): number | null {
  return typeof maxParticipants === "number" && Number.isSafeInteger(maxParticipants) && maxParticipants >= 2
    ? maxParticipants - 1
    : null;
}

/** What an existing event already has on sale and sold, as the database counts it. */
export interface SneakyLynkConversionInventory {
  /** Every ticket tier of the event. Add-on and switched-off tiers take no seats. */
  tiers: { category?: string | null; quantity?: number | null; isActive?: boolean | null }[];
  /** Admission tickets that still admit their holder (active or scanned). */
  ticketsSold: number;
}

/** True when an edit turns an event that is not a Sneaky Lynk event into one. */
export function becomesSneakyLynkEvent(
  before: { locationType?: string | null; lynkRoomId?: string | null },
  after: { locationType?: string | null; lynkRoomId?: string | null },
): boolean {
  const held = (e: typeof before) => e.locationType === "virtual" && !!e.lynkRoomId;
  return held(after) && !held(before);
}

/**
 * An event that already sells tickets can only move into a Sneaky Lynk room if
 * everyone it has sold to, and could still sell to, has a seat. Mirrors the
 * sneaky_lynk_event_conversion trigger, which refuses the same edits; this
 * says why before the save is sent. Null when the event fits.
 */
export function sneakyLynkConversionError(inventory: SneakyLynkConversionInventory, seatCap: number): string | null {
  const max = sneakyLynkEventMaxTickets(seatCap);
  const limit = `A Sneaky Lynk event seats ${seatCap} people including you, so it can sell up to ${max} tickets.`;
  if (inventory.ticketsSold > max) {
    return `${limit} This event has already sold ${inventory.ticketsSold}, so it can't become a Sneaky Lynk event.`;
  }
  const admission = inventory.tiers.filter(
    (tier) => (tier.category ?? "admission") === "admission" && tier.isActive !== false,
  );
  if (admission.some((tier) => !Number.isInteger(tier.quantity) || tier.quantity! <= 0)) {
    return `${limit} Set a quantity on every ticket tier before making this a Sneaky Lynk event.`;
  }
  const total = admission.reduce((sum, tier) => sum + tier.quantity!, 0);
  return total > max
    ? `${limit} Your tiers add up to ${total}; lower them to ${max} or fewer before making this a Sneaky Lynk event.`
    : null;
}

/** Paid tiers (or the flat price) priced below the $2 floor. Empty when clean. */
export function belowFloor(d: EventFormDraft): boolean {
  if (!hasPaidTier(d)) return false;
  if (d.ticketTiers.length > 0) {
    return d.ticketTiers.some(
      (t) => t.priceCents > 0 && t.priceCents < MIN_PAID_TIER_CENTS,
    );
  }
  const flat = parseFloat(d.ticketPrice);
  return Number.isFinite(flat) && flat > 0 && flat < MIN_PAID_TIER_CENTS / 100;
}

// ── Schedule: wall clock + zone -> stored instants ───────────────────────────

export const END_BEFORE_START_MESSAGE = "End time must be after the start.";

/**
 * Turn the picked wall-clock start/end plus the event's zone into the UTC
 * instants that get stored, and check end against start on those instants.
 * Comparing instants (not wall clocks) keeps the check honest across a DST
 * change inside the event.
 */
export function resolveEventSchedule(d: {
  eventDate: string;
  endDate: string | null;
  eventTz?: string | null;
}): { eventTz: string; startIso: string; endIso: string | null; error?: string } {
  const eventTz = normalizeTimeZone(d.eventTz) ?? deviceTimeZone();
  const startIso = d.eventDate ? localIsoToZonedIso(d.eventDate, eventTz) : "";
  const endIso = d.endDate ? localIsoToZonedIso(d.endDate, eventTz) || null : null;
  if (!startIso) return { eventTz, startIso, endIso, error: "Choose when it starts." };
  if (endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
    return { eventTz, startIso, endIso, error: END_BEFORE_START_MESSAGE };
  }
  return { eventTz, startIso, endIso };
}

// ── Validation (unified required set, signed off 2026-06-20) ─────────────────
// Required to publish: Title, Event Type, Date/Start, Location (or Virtual),
// plus accepted terms when the event is paid. Everything else is optional.

export interface EventFormErrors {
  title?: string;
  eventType?: string;
  date?: string;
  location?: string;
  price?: string;
  terms?: string;
  publishAt?: string;
}

export function validateEventDraft(d: EventFormDraft): {
  ok: boolean;
  errors: EventFormErrors;
} {
  const errors: EventFormErrors = {};

  if (!d.title.trim()) errors.title = "Give your event a title.";
  if (!d.eventType) errors.eventType = "Pick an event type.";

  const schedule = resolveEventSchedule(d);
  if (d.scheduleNeedsReview) {
    // A duplicated event keeps the source's times only as a hint; the host
    // has to pick a new start before it can publish.
    errors.date = "Choose a new start date and time for this duplicated event.";
  } else if (schedule.error) {
    errors.date = schedule.error;
  }
  const publishError = publishAtError(
    publishAtLocalToInstant(d.publishAt, schedule.eventTz),
    schedule.startIso,
  );
  if (publishError) errors.publishAt = publishError;

  if (!d.isOnline && !d.location.trim()) {
    errors.location = "Add a venue, or mark the event online.";
  }

  if (belowFloor(d)) {
    errors.price = "Paid tickets must be at least $2.00.";
  }

  if (hasPaidTier(d) && !d.agreementAccepted) {
    errors.terms = "Accept the ticketing agreement to publish a paid event.";
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

// ── Publish payload builder (unified) ────────────────────────────────────────
// Produces the `eventData` object that eventsApi.createEvent expects. Media is
// passed in already-uploaded (the platform layer owns the upload pipeline).

export interface BuiltEventMedia {
  /** Cover image URL (already uploaded to the CDN). */
  image?: string;
  /** Additional images as [{ type:"image", url }]. */
  images?: { type: string; url: string }[];
  /** Still flyer image URL (3:5). This single field serves both as the
   *  flyer in static contexts (wallet pass, OG image, ICS share) AND as
   *  the poster/fallback when a video flyer is also set. There is no
   *  separate `videoPosterUrl` — flyer = poster. */
  flyerImageUrl?: string;
  /** Video flyer URL — hero, autoplay-muted in feed. Priority over the
   *  still flyer for display when both are set. Static contexts always
   *  use `flyerImageUrl` (never the video). */
  videoFlyerUrl?: string;
  /** `video_rooms.uuid` of the Sneaky Lynk created for this event, if any. */
  lynkRoomId?: string;
}

export function buildEventInsert(d: EventFormDraft, media: BuiltEventMedia = {}) {
  const maxAttendees =
    isSneakyLynkEventDraft(d) && !d.ticketingEnabled
      ? undefined
      : d.maxAttendees ? parseInt(d.maxAttendees, 10) : undefined;
  const price = d.ticketingEnabled ? parseFloat(d.ticketPrice) || 0 : 0;
  const schedule = resolveEventSchedule(d);

  return {
    title: d.title.trim(),
    description: d.description.trim(),
    date: schedule.startIso,
    endDate: schedule.endIso || undefined,
    eventTz: schedule.eventTz,
    location: d.isOnline ? "Online" : d.location.trim(),
    price,
    maxAttendees: Number.isFinite(maxAttendees as number) ? maxAttendees : undefined,
    visibility: d.visibility,
    isHidden: d.isHidden === true,
    showAttendees: d.showAttendees === true,
    hideAttendees: d.hideAttendees === true,
    publishAt: publishAtLocalToInstant(d.publishAt, schedule.eventTz) ?? undefined,
    isOnline: d.isOnline,
    image: media.image,
    images: media.images,
    flyerImageUrl: media.flyerImageUrl,
    videoFlyerUrl: media.videoFlyerUrl,
    youtubeVideoUrl: d.youtubeUrl.trim() || undefined,
    // Set by the create screen once the companion room exists. The event is
    // still valid without it — see `lynkRoomId` in create-event.
    lynkRoomId: media.lynkRoomId,
    locationLat: d.locationData?.latitude,
    locationLng: d.locationData?.longitude,
    locationName: d.locationData?.name,
    locationAddress: d.locationData?.address,
    locationType: d.isOnline ? "virtual" : "physical",
    // event_type is authoritative; category is kept for older server compatibility.
    category: d.eventType || d.tags[0] || undefined,
    event_type: d.eventType || undefined,
    ageRestriction: d.ageRestriction !== "none" ? d.ageRestriction : undefined,
    ticketingEnabled: d.ticketingEnabled,
    dressCode: d.dressCode.trim() || undefined,
    doorPolicy: d.doorPolicy.trim() || undefined,
    lineup: d.lineup.length > 0 ? d.lineup : undefined,
    perks: d.perks.length > 0 ? d.perks : undefined,
    disclaimers: d.disclaimers.trim() || undefined,
    nsfw: resolveEventContentRating(d.eventType, d.isNsfw).isSpicy || undefined,
  };
}

// ── Promo codes carried by a duplicated draft (review step) ─────────────────
export interface PromoCodeTemplateLike {
  code: string;
  discountType: string;
  discountValue: number;
  ticketTierName: string | null;
  active: boolean;
}

/** "10% off", "$5.00 off", "Buy one, get one", plus the tier when scoped. */
export function describePromoTemplate(p: PromoCodeTemplateLike): string {
  const discount =
    p.discountType === "fixed_cents"
      ? `$${(p.discountValue / 100).toFixed(2)} off`
      : p.discountType === "bogo"
        ? "Buy one, get one"
        : `${p.discountValue}% off`;
  return p.ticketTierName ? `${discount}, ${p.ticketTierName} only` : discount;
}

/** Enabled codes first, then the ones that copy switched off. */
export function sortPromoTemplates<T extends PromoCodeTemplateLike>(list: T[]): T[] {
  return [...list].sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code));
}
