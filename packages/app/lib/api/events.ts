import { eventAdmissionBadge, publicAdmissionPrice, type AdmissionTierPrice } from "../tickets/event-admission-price";
import { decodeLynkEventDoor, isEventDoorRoomId } from "../../features/sneaky-lynk/event-door";
import { eventLocationUpdate } from "../events/event-location-update";
import { eventPublishError } from "@dvnt/app/lib/events/event-publish-error";
import { canShowEventAttendees } from "../events/event-attendee-visibility";
import { eventLynkHostNoShowKind } from "../events/event-lynk";
import { getSessionLifecycle } from "../auth/session-lifecycle";
import { storedEventType, eventTypeUpdate } from "@dvnt/app/lib/events/event-type";
import { supabase, getBridgeRequestEpoch } from "../supabase/client";
import { DB } from "../supabase/db-map";
import {
  requireBetterAuthToken,
  getAuthIdFromStore,
  getCurrentUserId as getIntUserIdAsync,
} from "../auth/identity";
import {
  getCurrentUserId,
  getCurrentUserIdSync,
  getCurrentUserAuthId,
} from "./auth-helper";
import { invokeEdge } from "./invoke-edge";
import {
  filterDiscoverableEvents,
  filterPubliclyListableEvents,
} from "../events/event-discovery";
import {
  END_BEFORE_START_ERROR,
  endsBeforeStart,
  eventSalesClosed,
  formatEventClock,
  formatEventDay,
  listRowZoneFields,
  type EventZoneFields,
} from "../events/event-time";
import { publishAtError } from "../events/event-publication";
import type { TicketTypeCategory } from "./ticket-types";
import type { TierType, TierVisibility } from "../tickets/pricing";
import type { DraftAddon } from "../../features/events/create/addon-form";
import { becomesSneakyLynkEvent, sneakyLynkConversionError } from "../../features/events/create/event-form";
import { fetchLynkRoomSeatCap } from "./lynk-seat-cap";

/**
 * Why an event cannot move into a Sneaky Lynk room, or null. A read that fails
 * answers null: the sneaky_lynk_event_conversion trigger makes the decision
 * either way, so an unreadable tier list or seat cap must not block an edit
 * that fits.
 */
async function sneakyLynkConversionCheck(eventId: number): Promise<string | null> {
  const [tiers, sold, seatCap] = await Promise.all([
    supabase.from("ticket_types").select("category, quantity_total, is_active").eq("event_id", eventId),
    supabase.from("tickets").select("id", { count: "exact", head: true })
      .eq("event_id", eventId).eq("category", "admission").in("status", ["active", "scanned"]),
    fetchLynkRoomSeatCap().catch(() => null),
  ]);
  if (tiers.error || sold.error || seatCap === null) return null;
  const rows: { category: string | null; quantity_total: number | null; is_active: boolean | null }[] = tiers.data ?? [];
  return sneakyLynkConversionError({
    tiers: rows.map((row) => ({ category: row.category, quantity: row.quantity_total, isActive: row.is_active })),
    ticketsSold: sold.count ?? 0,
  }, seatCap);
}

/**
 * A duplicated event's ticket-tier row, shaped for create-event-store's
 * `setTicketTiers` public setter. Server ids and sold state are stripped —
 * every row is a NEW unsaved draft (`id` is a local editor key). Prices,
 * capacity, tier_type, visibility, and the early-bird schedule/allocation
 * bands are preserved.
 */
export interface DuplicateTierDraft {
  id: string;
  name: string;
  category: TicketTypeCategory;
  priceCents: number;
  quantity: number;
  maxPerUser: number;
  description: string;
  saleStart: string;
  saleEnd: string;
  tierType?: TierType;
  visibility?: TierVisibility;
  unlockCode?: string;
  priceSchedule?: Array<{ effectiveAt: string; priceDollars: string }>;
  subAllocations?: Array<{ quantity: string; priceDollars: string }>;
}

/** Tier + add-on clone for a duplicated event (WS-9). */
export interface DuplicateDraft {
  ticketTiers: DuplicateTierDraft[];
  addons: DraftAddon[];
}

/** Integer cents → the dollar-string the create-event editors expect ("" when null). */
function centsToDollarsInput(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return "";
  return (cents / 100).toString();
}

/** Safely parse a JSONB array column (handles string, array, or null) */
function parseJsonbArray(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Returns true if the URL points to a video file */
function isVideoUrl(url: string): boolean {
  // Bunny stores flyer/post videos under a kind-named path segment with NO file
  // extension (e.g. dvnt.b-cdn.net/post-video/<id>, .../event-video/<id>), so an
  // extension-only test missed every real flyer video. Match the path segment
  // too — same set the detail screen's VIDEO_RE uses.
  return (
    /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url) ||
    /\/(post|flyer|event|story)-video\//i.test(url)
  );
}

/** True for URLs an <img> can render for OTHER viewers: hosted http(s), not a video file. */
function isRenderableImageUrl(url: unknown): url is string {
  return (
    typeof url === "string" && /^https?:\/\//i.test(url) && !isVideoUrl(url)
  );
}

/** Resolve event image URL from multiple DB columns */
function resolveEventImage(event: any): string {
  // Priority: cover_image_url > flyer_image_url > image. Skip anything an <img>
  // can't render — legacy rows persisted blob: object URLs (dead outside the
  // creator's tab) and video files in the image columns; falling through beats
  // a broken img.
  //
  // flyer_image_url is the one that matters in practice and was missing here:
  // get_events_home returns `image: ""` and a null cover_image_url for events
  // whose art lives in flyer_image_url, so this fell through to "" and the card
  // rendered NOTHING. That is the whole of "no images in events" — the flyer is
  // the primary artwork for an event, and it was the only column not consulted.
  // (Checked after cover_image_url so an explicitly-set cover still wins.)
  //
  // A flyer can legitimately be a VIDEO — some rows point at a post-video path.
  // isRenderableImageUrl rejects those, and resolveFlyerVideoUrl below picks
  // them up instead, so a video flyer never reaches an <img>.
  const candidates = [
    event[DB.events.coverImageUrl],
    event[DB.events.flyerImageUrl],
    event["image"],
  ];
  for (const c of candidates) {
    if (isRenderableImageUrl(c)) return c;
  }
  return "";
}

/** Returns the flyer video URL if the flyer is a video, otherwise undefined */
function resolveFlyerVideoUrl(event: any): string | undefined {
  // The dedicated column comes first — a flyer stored there (the create path's
  // videoFlyerUrl) was previously invisible, because this only scanned the
  // legacy image columns below. Legacy rows kept the video in
  // image/cover_image_url with flyer_image_url empty, so those still count.
  const candidates = [
    event[DB.events.videoFlyerUrl],
    event[DB.events.flyerImageUrl],
    event[DB.events.coverImageUrl],
    event["image"],
  ];
  for (const c of candidates) {
    if (typeof c === "string" && /^https?:\/\//i.test(c) && isVideoUrl(c)) {
      return c;
    }
  }
  return undefined;
}

function normalizeVisibility(
  value: unknown,
): "public" | "private" | "link_only" {
  if (value === "private" || value === "link_only" || value === "public") {
    return value;
  }
  if (value === "unlisted") return "link_only";
  return "public";
}

/** Format a raw ISO date into the fields the EventCard UI expects */
/**
 * Card date parts. With the event row passed in, day/month/time come from the
 * event's zone and `time` carries its abbreviation ("8:00 PM PDT"). Rows with
 * no recorded zone keep the viewer-local, unlabelled output.
 */
export function formatEventDate(
  isoDate: string | null | undefined,
  zoneOf?: EventZoneFields | null,
) {
  if (!isoDate) {
    return {
      date: "--",
      month: "---",
      fullDate: undefined as string | undefined,
      time: "",
    };
  }
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) {
    return {
      date: "--",
      month: "---",
      fullDate: undefined as string | undefined,
      time: "",
    };
  }
  return {
    date: formatEventDay(d, zoneOf, { day: "2-digit" }),
    month: formatEventDay(d, zoneOf, { month: "short" }).toUpperCase(),
    fullDate: d.toISOString(),
    time: formatEventClock(d, zoneOf),
  };
}

/** Batch public admission prices without treating services or hidden comps as entry. */
async function enrichEventsWithTierPrices<
  T extends { id: string; price: number; ticketingEnabled?: boolean },
>(events: T[]): Promise<T[]> {
  if (events.length === 0) return events;
  const eventIds = events
    .map((e) => parseInt(e.id, 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (eventIds.length === 0) return events;

  const { data, error } = await supabase
    .from("ticket_types_public")
    .select("event_id, name, tier_type, category, tier_visibility, price_cents, is_active, sale_start, sale_end, status, quantity_sold, price_schedule, sub_allocations")
    .in("event_id", eventIds)
    .eq("is_active", true);

  if (error || !data) {
    return events.map((event) => event.price === 0 && event.ticketingEnabled !== false
      ? { ...event, admissionPriceLabel: null }
      : event);
  }

  const byEvent = new Map<number, AdmissionTierPrice[]>();
  for (const row of data as Array<AdmissionTierPrice & { event_id: number }>) {
    const group = byEvent.get(row.event_id) ?? [];
    group.push(row);
    byEvent.set(row.event_id, group);
  }

  const now = Date.now();
  return events.map((event) => {
    const tiers = byEvent.get(parseInt(event.id, 10));
    if (!tiers) {
      // A ticketed event with no buyer-visible tier does not have a known $0 price.
      return event.ticketingEnabled === true && event.price === 0
        ? { ...event, admissionPriceLabel: null }
        : event;
    }
    const current = publicAdmissionPrice(tiers, now);
    return {
      ...event,
      price: current ? current.cents / 100 : event.price,
      admissionPriceLabel: current
        ? eventAdmissionBadge(tiers, event.price, true, now)
        : null,
    };
  });
}

export const eventsApi = {
  async toggleEventLike(
    eventId: string,
  ): Promise<{ liked: boolean; likes: number }> {
    const eventIdInt = parseInt(eventId, 10);
    if (isNaN(eventIdInt)) {
      throw new Error("Invalid event id");
    }

    const token = await requireBetterAuthToken();
    const { data, error } = await supabase.functions.invoke<{
      ok: boolean;
      data?: { liked: boolean; likesCount: number };
      error?: { code: string; message: string };
    }>("toggle-event-like", {
      body: { eventId: eventIdInt },
      headers: {
        Authorization: `Bearer ${token}`,
        "x-auth-token": token,
      },
    });

    if (error) {
      console.error("[toggleEventLike] invoke error:", error.message, error);
      throw new Error(error.message || "Failed to toggle event like");
    }
    if (!data?.ok || !data.data) {
      console.error("[toggleEventLike] bad response:", JSON.stringify(data));
      throw new Error(data?.error?.message || "Failed to toggle event like");
    }

    return { liked: data.data.liked, likes: data.data.likesCount };
  },

  /**
   * Get events via batch RPC (single round-trip).
   * Replaces the old 4-request waterfall.
   */
  async getEvents(
    limit: number = 20,
    category?: string,
    filters?: {
      online?: boolean;
      tonight?: boolean;
      weekend?: boolean;
      search?: string;
      sort?: string;
      cityId?: number | null;
      nsfw?: boolean | null;
      throwOnError?: boolean;
    },
  ) {
    try {
      console.log("[Events] getEvents (batch RPC)");

      const viewerId = getCurrentUserIdSync() ?? (await getIntUserIdAsync());

      const { data, error } = await supabase.rpc("get_events_home", {
        p_limit: limit,
        p_offset: 0,
        p_viewer_id: viewerId ?? null,
        p_city_id: filters?.cityId ?? null,
        p_filter_online: filters?.online ?? null,
        p_filter_tonight: filters?.tonight ?? false,
        p_filter_weekend: filters?.weekend ?? false,
        p_search: filters?.search || null,
        p_category: category || null,
        p_sort: filters?.sort || "soonest",
        p_nsfw: filters?.nsfw ?? false,
      });

      if (error) throw error;

      // RPC returns JSON array — map to client shape
      // Discovery lists never carry a cancelled event. The RPCs filter it
      // server-side too (20260916190000_exclude_cancelled_events_from_discovery)
      // — this is the client-side half, so the list is correct on a build that
      // reaches a database where that migration has not run yet.
      const mapped = filterDiscoverableEvents((data as any[]) || []).map((event: any) => {
        const zone = listRowZoneFields(event);
        const dateParts = formatEventDate(event.start_date, zone);
        const avatars = canShowEventAttendees(event) && Array.isArray(event.attendee_avatars)
          ? event.attendee_avatars
          : [];
        const totalCount = Math.max(
          Number(event.total_attendees) || 0,
          Number(event.rsvp_count) || 0,
        );
        return {
          id: String(event.id),
          title: event.title,
          description: event.description,
          ...dateParts,
          // Cards need the real end instant to swap RSVP → Ended; the RPC
          // already returns end_date, it just never reached the client.
          endDate: event.end_date || undefined,
          location: event.location,
          image: resolveEventImage(event),
          // Video flyer routes through the resolver — null when the
          // flyer is a static image so the feed card can fall back to
          // event.image cleanly.
          flyerVideoUrl: resolveFlyerVideoUrl(event),
          images: parseJsonbArray(event.images),
          youtubeVideoUrl: event.youtube_video_url || null,
          price: Number(event.price) || 0,
          ticketingEnabled: event.ticketing_enabled ?? undefined,
          likes: Number(event.likes_count) || 0,
          isLiked: event.is_liked || false,
          attendees: avatars.length > 0 ? avatars : totalCount,
          totalAttendees: totalCount,
          category: storedEventType(event),
          lynkRoomId: event.lynk_room_id || null,
          showAttendees: event.show_attendees === true,
          hideAttendees: event.hide_attendees === true,
          // Surface status so the feed card can render the CANCELLED
          // badge. RPC now returns this; we just pass it through.
          status: event.status || undefined,
          cancelledAt: event.cancelled_at || undefined,
          event_tz: zone.event_tz,
          isOnline: zone.is_online,
          locationLat:
            event.location_lat != null ? Number(event.location_lat) : undefined,
          locationLng:
            event.location_lng != null ? Number(event.location_lng) : undefined,
          locationName: event.location_name || undefined,
          locationAddress:
            event.location_address || event.location || undefined,
          host: {
            username: event.host_username || "unknown",
            avatar: event.host_avatar || "",
          },
        };
      });
      // dominant_color isn't in the home RPC — batch-read it once and attach so
      // feed flyers use the edge-fn color and skip on-device extraction.
      const domIds = mapped.map((m) => Number(m.id)).filter((n) => Number.isFinite(n));
      if (domIds.length) {
        const { data: domRows } = await supabase
          .from("events")
          .select("id, dominant_color")
          .in("id", domIds);
        if (domRows) {
          const byId = new Map(
            (domRows as any[]).map((r) => [String(r.id), r.dominant_color]),
          );
          for (const m of mapped) (m as any).dominantColor = byId.get(m.id) ?? null;
        }
      }
      return enrichEventsWithTierPrices(mapped);
    } catch (error) {
      console.error("[Events] getEvents error:", error);
      if (filters?.throwOnError) throw error;
      return [];
    }
  },

  /**
   * Get personalized "For You" events via scoring RPC.
   * Scores events by social signal, category affinity, recency, popularity.
   */
  async getForYouEvents(limit: number = 20) {
    try {
      const viewerId = getCurrentUserIdSync() ?? (await getIntUserIdAsync());
      if (!viewerId) return this.getEvents(limit);

      const { data, error } = await supabase.rpc("get_events_for_you", {
        p_viewer_id: viewerId,
        p_limit: limit,
        p_offset: 0,
      });

      if (error) {
        console.warn(
          "[Events] getForYouEvents RPC failed, falling back:",
          error.message,
        );
        return this.getEvents(limit);
      }

      // Discovery lists never carry a cancelled event. The RPCs filter it
      // server-side too (20260916190000_exclude_cancelled_events_from_discovery)
      // — this is the client-side half, so the list is correct on a build that
      // reaches a database where that migration has not run yet.
      const mapped = filterDiscoverableEvents((data as any[]) || []).map((event: any) => {
        const zone = listRowZoneFields(event);
        const dateParts = formatEventDate(event.start_date, zone);
        const avatars = canShowEventAttendees(event) && Array.isArray(event.attendee_avatars)
          ? event.attendee_avatars
          : [];
        const totalCount = Math.max(
          Number(event.total_attendees) || 0,
          Number(event.rsvp_count) || 0,
        );
        return {
          id: String(event.id),
          title: event.title,
          description: event.description,
          ...dateParts,
          // Cards need the real end instant to swap RSVP → Ended; the RPC
          // already returns end_date, it just never reached the client.
          endDate: event.end_date || undefined,
          location: event.location,
          image: resolveEventImage(event),
          flyerVideoUrl: resolveFlyerVideoUrl(event),
          images: parseJsonbArray(event.images),
          youtubeVideoUrl: event.youtube_video_url || null,
          price: Number(event.price) || 0,
          ticketingEnabled: event.ticketing_enabled ?? undefined,
          likes: Number(event.likes_count) || 0,
          isLiked: event.is_liked || false,
          attendees: avatars.length > 0 ? avatars : totalCount,
          totalAttendees: totalCount,
          category: storedEventType(event),
          lynkRoomId: event.lynk_room_id || null,
          showAttendees: event.show_attendees === true,
          hideAttendees: event.hide_attendees === true,
          status: event.status || undefined,
          cancelledAt: event.cancelled_at || undefined,
          event_tz: zone.event_tz,
          isOnline: zone.is_online,
          friendsGoing: canShowEventAttendees(event) ? event.friends_going || 0 : 0,
          host: {
            username: event.host_username || "unknown",
            avatar: event.host_avatar || "",
          },
        };
      });
      return enrichEventsWithTierPrices(mapped);
    } catch (error) {
      console.error("[Events] getForYouEvents error:", error);
      return this.getEvents(limit);
    }
  },

  /**
   * Get upcoming events
   */
  async getUpcomingEvents(limit: number = 20) {
    return this.getEvents(limit);
  },

  /**
   * Get events the current user is hosting or has RSVP'd to
   */
  async getMyEvents(limit: number = 50) {
    try {
      const authId = await getCurrentUserAuthId();
      if (!authId) return [];

      // Get events user RSVP'd to (event_rsvps.user_id is text/auth_id)
      const { data: rsvps } = await supabase
        .from(DB.eventRsvps.table)
        .select(DB.eventRsvps.eventId)
        .eq(DB.eventRsvps.userId, authId);

      const rsvpEventIds = (rsvps || []).map(
        (r: any) => r[DB.eventRsvps.eventId],
      );

      // Get events user is hosting + events they RSVP'd to
      // events.host_id is text/auth_id
      let query = supabase
        .from(DB.events.table)
        .select("*")
        .order(DB.events.startDate, { ascending: false })
        .limit(limit);

      // Combine: host_id match OR id in rsvp list
      if (rsvpEventIds.length > 0) {
        query = query.or(
          `${DB.events.hostId}.eq.${authId},${DB.events.id}.in.(${rsvpEventIds.join(",")})`,
        );
      } else {
        query = query.eq(DB.events.hostId, authId);
      }

      const { data, error } = await query;
      if (error) throw error;

      // Cancelled events must NOT stay in MY EVENTS. Cancelling is the only
      // exit a host has for an event with ticket tiers, and this list had no
      // status filter — so a cancelled event sat on the profile permanently
      // with no way to clear it, which reads as "it won't let me delete this".
      // Filtered in JS, not with .neq(): `status <> 'cancelled'` is NULL for
      // the older rows whose status is NULL, and PostgREST would drop those
      // too — hiding most of the list.
      // Deliberately the cancelled check alone, NOT filterDiscoverableEvents:
      // this is an ownership surface, and a host must still see their own
      // suspended or draft event here.
      const visible = (data || []).filter(
        (event: any) => event.status !== "cancelled",
      );

      const mapped = visible.map((event: any) => {
        const dateParts = formatEventDate(event[DB.events.startDate], event);
        return {
          id: String(event[DB.events.id]),
          title: event[DB.events.title],
          description: event[DB.events.description],
          ...dateParts,
          endDate: event[DB.events.endDate] || undefined,
          location: event[DB.events.location],
          image: resolveEventImage(event),
          flyerVideoUrl: resolveFlyerVideoUrl(event),
          category: storedEventType(event),
          lynkRoomId: event.lynk_room_id || null,
          showAttendees: event.show_attendees === true,
          hideAttendees: event.hide_attendees === true,
          price: Number(event[DB.events.price]) || 0,
          ticketingEnabled: event.ticketing_enabled ?? undefined,
          attendees: Number(event[DB.events.totalAttendees]) || 0,
          status: event.status || undefined,
          cancelledAt: event.cancelled_at || undefined,
          // My Events is where a host sees "Hidden" / "Goes public ...".
          isHidden: event.is_hidden === true,
          publishAt: event.publish_at ?? null,
          event_tz: event.event_tz ?? null,
          // Only the host sees the Hidden / Goes public badge, not an invitee.
          isHost: event[DB.events.hostId] === authId,
        };
      });
      return enrichEventsWithTierPrices(mapped);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!/not authenticated/i.test(msg)) {
        console.error("[Events] getMyEvents error:", error);
      }
      return [];
    }
  },

  /**
   * Get events HOSTED by a given user (their auth_id). Public — used by the
   * "More events" → host profile Events section. Only that host's events
   * (host_id match), newest first. Readable by anon via events RLS.
   */
  async getEventsByHost(hostAuthId: string, limit: number = 50) {
    try {
      if (!hostAuthId) return [];
      const { data, error } = await supabase
        .from(DB.events.table)
        .select("*")
        .eq(DB.events.hostId, hostAuthId)
        .or("nsfw.is.null,nsfw.eq.false")
        .order(DB.events.startDate, { ascending: false })
        .limit(limit);
      if (error) throw error;

      // Public discovery surface (the host's profile), so it takes the full
      // public-list gate, not just the status check: a cancelled, suspended,
      // draft, private or link_only event must not advertise itself on a
      // profile anyone can open. JS-side for the same NULL reason as
      // getMyEvents — `.neq()` would drop the legacy NULL rows too.
      const mapped = filterPubliclyListableEvents(data || [])
        .map((event: any) => {
        const dateParts = formatEventDate(event[DB.events.startDate], event);
        return {
          id: String(event[DB.events.id]),
          title: event[DB.events.title],
          description: event[DB.events.description],
          ...dateParts,
          endDate: event[DB.events.endDate] || undefined,
          location: event[DB.events.location],
          image: resolveEventImage(event),
          flyerVideoUrl: resolveFlyerVideoUrl(event),
          category: storedEventType(event),
          lynkRoomId: event.lynk_room_id || null,
          showAttendees: event.show_attendees === true,
          hideAttendees: event.hide_attendees === true,
          price: Number(event[DB.events.price]) || 0,
          ticketingEnabled: event.ticketing_enabled ?? undefined,
          attendees: Number(event[DB.events.totalAttendees]) || 0,
          status: event.status || undefined,
          cancelledAt: event.cancelled_at || undefined,
          // The profile grid links to /events/[slug]. A link_only event is no
          // longer resolvable by its title slug, so it has to carry its token.
          visibility: event.visibility || undefined,
          shareSlug: event.share_slug || undefined,
        };
      });
      return enrichEventsWithTierPrices(mapped);
    } catch (error) {
      console.error("[Events] getEventsByHost error:", error);
      return [];
    }
  },

  /**
   * Get past events
   */
  async getPastEvents(limit: number = 20, nsfw = false) {
    try {
      const now = new Date().toISOString();
      // "Past" is end-aware: events with no end_date are assumed to run
      // start + 6h (the get_events_home convention) — an 8pm event must not
      // land in Past at 8:01pm while it is still running.
      const assumedEndBefore = new Date(
        Date.now() - 6 * 60 * 60 * 1000,
      ).toISOString();
      const { data, error } = await supabase
        .from(DB.events.table)
        .select("*")
        .or(
          `end_date.lt.${now},and(end_date.is.null,start_date.lt.${assumedEndBefore})`,
        )
        .or(nsfw ? "nsfw.eq.true" : "nsfw.is.null,nsfw.eq.false")
        .order(DB.events.startDate, { ascending: false })
        .limit(limit);

      if (error) throw error;

      // Same public-list gate as the get_events_* RPCs — a cancelled event
      // does not reappear once its date passes, and a private or link_only
      // event must never sit in a browse list. JS-side, not `.neq()`: the
      // legacy rows carry NULL status/visibility and PostgREST would drop
      // those too.
      const rows = filterPubliclyListableEvents(data || []);

      // Fetch host data separately
      const hostIds = [
        ...new Set(
          rows.map((e: any) => e[DB.events.hostId]).filter(Boolean),
        ),
      ];
      let hostsMap = new Map();

      if (hostIds.length > 0) {
        const { data: hosts } = await supabase
          .from(DB.users.table)
          .select(
            `${DB.users.id}, ${DB.users.authId}, ${DB.users.username}, avatar:${DB.users.avatarId}(url)`,
          )
          .in(DB.users.authId, hostIds);

        hostsMap = new Map(
          (hosts || []).map((h: any) => [h[DB.users.authId], h]),
        );
      }

      const mapped = rows.map((event: any) => {
        const host = hostsMap.get(event[DB.events.hostId]);
        const dateParts = formatEventDate(event[DB.events.startDate], event);
        return {
          id: String(event[DB.events.id]),
          title: event[DB.events.title],
          description: event[DB.events.description],
          ...dateParts,
          endDate: event[DB.events.endDate] || undefined,
          location: event[DB.events.location],
          image: resolveEventImage(event),
          flyerVideoUrl: resolveFlyerVideoUrl(event),
          category: storedEventType(event),
          lynkRoomId: event.lynk_room_id || null,
          showAttendees: event.show_attendees === true,
          hideAttendees: event.hide_attendees === true,
          price: Number(event[DB.events.price]) || 0,
          ticketingEnabled: event.ticketing_enabled ?? undefined,
          attendees: Number(event[DB.events.totalAttendees]) || 0,
          host: {
            username: host?.[DB.users.username] || "unknown",
            avatar: host?.avatar?.url || "",
          },
        };
      });
      return enrichEventsWithTierPrices(mapped);
    } catch (error) {
      console.error("[Events] getPastEvents error:", error);
      return [];
    }
  },

  /**
   * One page of the "Who's going" list, past the 20 the detail RPC ships.
   *
   * Same gate as `getEventById`, and it is the server's: get_event_attendee_page
   * answers [] unless the viewer is the host, a co-organizer, going, or holding
   * a ticket. `visibility` is still accepted so callers need no change; it no
   * longer decides anything.
   */
  async getEventAttendeePage(
    id: string,
    opts: { visibility?: unknown; limit: number; offset: number },
  ): Promise<Record<string, unknown>[]> {
    try {
      const { data, error } = await supabase.rpc("get_event_attendee_page", {
        p_event_id: parseInt(id),
        p_limit: opts.limit,
        p_offset: opts.offset,
      });
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error("Invalid attendee page response");
      return data;
    } catch (error) {
      console.error("[Events] getEventAttendeePage error:", error);
      // A failed request is not an empty final page. Let the roster offer a retry.
      throw error;
    }
  },

  /**
   * Get single event with ALL detail data via batch RPC.
   * Returns event + host + isLiked + reviews + comments + tiers + attendees
   * in a SINGLE round-trip.
   */
  async getEventById(id: string) {
    try {
      console.log("[Events] getEventById (batch RPC)");
      const viewerId = getCurrentUserIdSync() ?? (await getIntUserIdAsync());

      const { data, error } = await supabase.rpc("get_event_detail", {
        p_event_id: parseInt(id),
        p_viewer_id: viewerId ?? null,
      });

      if (error) throw error;
      if (!data || !data.event) return null;

      const ev = data.event;
      const host = data.host || {};
      const dateParts = formatEventDate(ev.start_date, ev);

      // dominant_color isn't in the detail RPC's column list — read it directly
      // (cheap, RLS-visible) so <EventFlyer>/cover can use the edge-fn color and
      // skip on-device extraction. See docs/color-extraction-fit.md.
      const { data: domRow } = await supabase
        .from("events")
        .select("dominant_color")
        .eq("id", parseInt(id))
        .maybeSingle();

      // The detail RPC does not carry cancel_reason. Only a cancelled event
      // needs it, and only to tell an automatic refund (the host didn't start,
      // or the Lynk ended early) from a cancellation by the host.
      const { data: cancelRow } = ev.status === "cancelled"
        ? await supabase.from("events").select("cancel_reason").eq("id", parseInt(id)).maybeSingle()
        : { data: null };

      // Attendee avatars aren't in the detail RPC (it returns only the count) —
      // fetch the same top "going" avatars the feed uses so "Who's going"
      // shows faces, not an empty row.
      //
      // Who may see the list is the server's call, not the client's:
      // get_event_attendee_avatars() answers '[]' unless the viewer is the
      // host, a co-organizer, going, or holding a ticket. Deciding it here by
      // visibility hid the guest list from the host and from the people
      // actually going, while get_event_detail shipped it to anyone holding the
      // link anyway.
      const { data: avatarsJson } = canShowEventAttendees(ev)
        ? await supabase.rpc("get_event_attendee_avatars", { p_event_id: parseInt(id) })
        : { data: [] };
      const attendeeAvatars = Array.isArray(avatarsJson) ? avatarsJson : [];

      return {
        id: String(ev.id),
        dominantColor: domRow?.dominant_color ?? null,
        attendeeAvatars,
        title: ev.title,
        description: ev.description,
        ...dateParts,
        location: ev.location,
        image: resolveEventImage(ev),
        images: parseJsonbArray(ev.images),
        flyerImageUrl: ev.flyer_image_url || null,
        flyerVideoUrl: resolveFlyerVideoUrl(ev) || null,
        youtubeVideoUrl: ev.youtube_video_url || null,
        // Sneaky Lynk room this event is hosted in (video_rooms.uuid).
        lynkRoomId: ev.lynk_room_id || null,
        showAttendees: ev.show_attendees === true,
        hideAttendees: ev.hide_attendees === true,
        price: Number(ev.price) || 0,
        likes: Number(data.likes_count) || 0,
        isLiked: data.is_liked || false,
        attendees: Number(ev.total_attendees) || 0,
        maxAttendees: Number(ev.max_attendees),
        host: {
          id: host.id ? String(host.id) : undefined,
          username: host.username || "unknown",
          name: host.first_name || undefined,
          avatar: host.avatar || "",
          verified: host.verified || false,
          followersCount: host.followers_count || 0,
        },
        coOrganizer: null,
        // Timezone display: venue zone + online flag drive event-local vs
        // viewer-local formatting on the detail screen.
        event_tz: ev.event_tz ?? null,
        isOnline: ev.is_online ?? false,
        // Hide / go-public schedule; the detail screen badges it for the host.
        isHidden: ev.is_hidden === true,
        publishAt: ev.publish_at ?? null,
        // V2 fields
        locationLat:
          ev.location_lat != null ? Number(ev.location_lat) : undefined,
        locationLng:
          ev.location_lng != null ? Number(ev.location_lng) : undefined,
        locationName: ev.location_name || undefined,
        locationAddress: ev.location_address || ev.location || undefined,
        locationType: ev.location_type || undefined,
        visibility: ev.visibility || undefined,
        ticketingEnabled: ev.ticketing_enabled || false,
        category: storedEventType(ev),
        ageRestriction: ev.age_restriction || undefined,
        nsfw: ev.nsfw || false,
        shareSlug: ev.share_slug || undefined,
        // Surface lifecycle status so the detail screen can render the
        // cancelled-event takeover (banner + suppressed purchase CTAs).
        status: ev.status || undefined,
        cancelledAt: ev.cancelled_at || undefined,
        // Either automatic refund rule: the host never started, or the Lynk
        // ended in its first 10 minutes and was not restarted.
        hostNoShowKind: eventLynkHostNoShowKind(cancelRow?.cancel_reason),
        hostNoShow: eventLynkHostNoShowKind(cancelRow?.cancel_reason) !== null,
        // Enrichment fields
        endDate: ev.end_date || undefined,
        dressCode: ev.dress_code || undefined,
        doorPolicy: ev.door_policy || undefined,
        entryWindow: ev.entry_window || undefined,
        lineup: ev.lineup || undefined,
        perks: ev.perks || undefined,
        likesCount: data.likes_count ?? 0,
        // Batch payload fields
        userRsvpStatus: data.user_rsvp_status || null,
        ticketTiers: data.ticket_tiers || [],
        // Earliest upcoming sale_start across all tier rows — drives the
        // "Tickets open in 3d 14h" countdown on the event detail page.
        ticketSaleStart: (() => {
          const tiers = (data.ticket_tiers || []) as any[];
          const now = Date.now();
          const upcoming = tiers
            .map((t) => t?.sale_start)
            .filter((s) => !!s)
            .map((s) => new Date(s).getTime())
            .filter((t) => !isNaN(t) && t > now);
          if (upcoming.length === 0) return null;
          return new Date(Math.min(...upcoming)).toISOString();
        })(),
        rsvpCount: data.attendees?.rsvp_count || 0,
        averageRating: data.review_summary?.average || 0,
        reviewCount: data.review_summary?.count || 0,
        topReviews: data.top_reviews || [],
        topComments: data.top_comments || [],
      };
    } catch (error) {
      console.error("[Events] getEventById error:", error);
      return null;
    }
  },

  /**
   * RSVP to event
   */
  async rsvpEvent(
    eventId: string,
    status: "going" | "interested" | "not_going",
  ) {
    try {
      console.log("[Events] rsvpEvent:", eventId, status);

      const authId = await getCurrentUserAuthId();
      if (!authId) throw new Error("Not authenticated");

      const eventIdInt = parseInt(eventId);

      // Direct table write — no edge function guards this rail, so the
      // sales cutoff has to live here (and in the DB trigger behind it).
      // Cancelling (not_going) stays allowed on ended events.
      if (status !== "not_going") {
        const { data: ev } = await supabase
          .from(DB.events.table)
          .select(`${DB.events.startDate}, ${DB.events.endDate}, date`)
          .eq(DB.events.id, eventIdInt)
          .single();
        if (ev && eventSalesClosed(ev)) {
          throw new Error("This event has ended — RSVPs are closed.");
        }
      }

      // Check if RSVP exists (event_rsvps.user_id is text/auth_id)
      const { data: existing } = await supabase
        .from(DB.eventRsvps.table)
        .select("*")
        .eq(DB.eventRsvps.eventId, eventIdInt)
        .eq(DB.eventRsvps.userId, authId)
        .single();

      if (existing) {
        // Update existing RSVP
        const { error } = await supabase
          .from(DB.eventRsvps.table)
          .update({ [DB.eventRsvps.status]: status })
          .eq(DB.eventRsvps.eventId, eventIdInt)
          .eq(DB.eventRsvps.userId, authId);

        if (error) throw error;
      } else {
        // Create new RSVP
        const { error } = await supabase.from(DB.eventRsvps.table).insert({
          [DB.eventRsvps.eventId]: eventIdInt,
          [DB.eventRsvps.userId]: authId,
          [DB.eventRsvps.status]: status,
        });

        if (error) throw error;

        // Attendee counter is maintained by the trg_maintain_event_total_attendees
        // trigger on the `tickets` table — every "going" RSVP in this app issues
        // a ticket via issueRsvpTicket() right after rsvpEvent(), and the trigger
        // increments `events.total_attendees` on the ticket insert. The previous
        // `supabase.rpc("increment_event_attendees", …)` call here ran ALSO,
        // resulting in double-counting on every free RSVP. Removed per V2-DB-05b.
      }

      return { success: true };
    } catch (error) {
      console.error("[Events] rsvpEvent error:", error);
      throw error;
    }
  },

  /**
   * Get user's RSVP status for event
   */
  /**
   * The event a Sneaky Lynk room belongs to, if any.
   *
   * The room is the inside of the event; without this the room is a video
   * call with a familiar title and no way back to the thing it is for.
   * Read-only and failure-tolerant: no event just means no chip.
   */
  async getLynkEventDoor(roomUuid: string, accountKey: string, isCurrent: () => boolean) {
    if (!isEventDoorRoomId(roomUuid) || !isCurrent()) return null;
    // An anonymously evaluated response must not redirect an already signed-in
    // ticket holder. If the bridge is unavailable, keep the normal join gate.
    if (accountKey) {
      const { ensureSupabaseJwt } = await import("../auth/supabase-jwt");
      if (!await ensureSupabaseJwt(accountKey) || !isCurrent()) return null;
    }
    const { data, error } = await supabase.rpc("get_lynk_event_door", { p_room_id: roomUuid });
    if (error || !isCurrent()) return null; // safely compatible with older deployments
    return decodeLynkEventDoor(Array.isArray(data) ? data[0] : null);
  },

  async getLynkEventRoomPreview(roomUuid: string, accountKey: string, isCurrent: () => boolean) {
    if (!isEventDoorRoomId(roomUuid) || !accountKey || !isCurrent()) return null;
    const { ensureSupabaseJwt } = await import("../auth/supabase-jwt");
    if (!await ensureSupabaseJwt(accountKey) || !isCurrent()) return null;
    const { data, error } = await supabase.rpc("get_lynk_event_room_preview", { p_room_id: roomUuid });
    if (error || !isCurrent()) return null;
    const row = Array.isArray(data) ? data[0] : null;
    if (typeof row?.has_video !== "boolean" || !["open", "ended", "closed"].includes(row?.room_status)) return null;
    return {
      id: roomUuid, createdBy: "", title: "Event Lynk", topic: "", description: "",
      isLive: false, hasVideo: row.has_video as boolean, isPublic: false,
      status: row.room_status === "open" ? "open" as const : "ended" as const, createdAt: "",
      host: { id: "", username: "", displayName: "", avatar: "", isVerified: false },
      speakers: [], listeners: 0,
    };
  },

  async getEventByLynkRoom(roomUuid: string) {
    if (!roomUuid) return null;
    const { data, error } = await supabase
      .from("events")
      .select("id, title, share_slug")
      .eq("lynk_room_id", roomUuid)
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("[Events] getEventByLynkRoom:", error.message);
      return null;
    }
    return data
      ? { id: String(data.id), title: data.title as string, slug: (data as any).share_slug as string | null }
      : null;
  },

  async getUserRsvp(eventId: string) {
    try {
      const authId = await getCurrentUserAuthId();
      if (!authId) return null;

      const { data, error } = await supabase
        .from(DB.eventRsvps.table)
        .select(DB.eventRsvps.status)
        .eq(DB.eventRsvps.eventId, parseInt(eventId))
        .eq(DB.eventRsvps.userId, authId)
        .single();

      if (error) return null;

      return data[DB.eventRsvps.status];
    } catch (error) {
      console.error("[Events] getUserRsvp error:", error);
      return null;
    }
  },

  /**
   * Create new event
   */
  async createEvent(eventData: any) {
    try {
      console.log("[Events] createEvent");

      const eventTz =
        typeof eventData.eventTz === "string" && eventData.eventTz.trim()
          ? eventData.eventTz.trim()
          : Intl.DateTimeFormat().resolvedOptions().timeZone;

      const result = await invokeEdge<{
        ok: boolean;
        data?: { event?: Record<string, any>; replayed?: boolean };
        error?: { code: string; message: string };
      }>("create-event", {
        ...eventData,
        eventTz,
        expectedAuthId: eventData.expectedAuthId || getAuthIdFromStore(),
      });

      if (result.error) throw eventPublishError(result.error);
      if (!result.data?.ok || !result.data.data?.event) {
        throw eventPublishError(result.data?.error);
      }

      const data = result.data.data.event;

      console.log("[Events] Event created:", data?.id);

      // Extract the flyer's dominant color (skeleton bg) — fire-and-forget.
      if (data?.id && (data.flyer_image_url || data.cover_image_url)) {
        void (async () => {
          try {
            const { invokeEdge } = await import("./invoke-edge");
            await invokeEdge("flyer-color", { event_id: data.id }, { requireAuth: false });
          } catch {
            /* non-critical */
          }
        })();
      }

      // Return formatted event data for optimistic updates
      const dateParts = formatEventDate(data[DB.events.startDate], data);
      return {
        replayed: result.data.data.replayed === true,
        id: String(data[DB.events.id]),
        title: data[DB.events.title],
        description: data[DB.events.description],
        ...dateParts,
        location: data[DB.events.location],
        image: resolveEventImage(data),
        flyerVideoUrl: resolveFlyerVideoUrl(data),
        price: Number(data[DB.events.price]) || 0,
        attendees: 0,
        totalAttendees: 0,
        category: storedEventType(data),
        lynkRoomId: data.lynk_room_id || null,
        showAttendees: data.show_attendees === true,
        hideAttendees: data.hide_attendees === true,
        likes: 0,
        host: {
          username: "You",
          avatar: "",
        },
      };
    } catch (error: any) {
      console.error("[Events] createEvent error:", error);
      console.error("[Events] createEvent error code:", error?.code);
      console.error("[Events] createEvent error message:", error?.message);
      console.error("[Events] createEvent error details:", error?.details);
      console.error("[Events] createEvent error hint:", error?.hint);
      throw error;
    }
  },

  /**
   * Update event (only host or co-organizer can update)
   */
  async updateEvent(eventId: string, updates: any, expected?: { expectedAuthId?: string; expectedSessionEpoch?: number }) {
    try {
      const epoch = expected?.expectedSessionEpoch ?? getSessionLifecycle().epoch;
      const authId = await getCurrentUserAuthId();
      if (!authId) throw new Error("Not authenticated");
      const assertIdentity = () => {
        if (!getSessionLifecycle().ready || getSessionLifecycle().epoch !== epoch ||
          (expected?.expectedAuthId && expected.expectedAuthId !== authId) || getAuthIdFromStore() !== authId) {
          throw new Error("Your account changed. Reopen the event before saving.");
        }
      };
      assertIdentity();

      // Check if user is host or co-organizer
      const canEdit = await this.canEditEvent(eventId, authId);
      if (!canEdit) throw new Error("Not authorized to edit this event");

      // V2-EVT-02: pre-fetch the event so we can detect material changes
      // (date / venue / age restriction) and fire notify-event-change to
      // attendees in the background after a successful save. The diff
      // happens client-side; the edge fn re-verifies host and pushes.
      const { data: beforeEvent } = await supabase
        .from(DB.events.table)
        .select(
          "id, start_date, end_date, location, location_name, age_restriction, publish_at, location_type, lynk_room_id",
        )
        .eq(DB.events.id, parseInt(eventId))
        .maybeSingle();

      // Linking a room to an online event makes every ticket a seat in that
      // room. The database refuses the link when the event has more on sale or
      // sold than the room seats; say why before sending it.
      if (beforeEvent && updates.lynkRoomId && becomesSneakyLynkEvent(
        { locationType: beforeEvent.location_type, lynkRoomId: beforeEvent.lynk_room_id },
        { locationType: beforeEvent.location_type, lynkRoomId: updates.lynkRoomId },
      )) {
        const conversionError = await sneakyLynkConversionCheck(parseInt(eventId));
        assertIdentity();
        if (conversionError) throw new Error(conversionError);
      }

      // Same media guard as the create-event edge fn: only hosted http(s)
      // URLs may persist. blob:/data:/file: URLs are device-local — dead for
      // every other viewer — and one already reached cover_image_url via the
      // web editor before it uploaded covers.
      const hosted = (u: unknown): u is string =>
        typeof u === "string" && /^https?:\/\//i.test(u);

      const updateData: any = {};
      if (updates.title) updateData[DB.events.title] = updates.title;
      if (updates.description !== undefined)
        updateData[DB.events.description] = updates.description;
      if (updates.startDate || updates.date)
        updateData[DB.events.startDate] = updates.startDate || updates.date;
      Object.assign(updateData, eventLocationUpdate(updates, beforeEvent?.location));
      if (hosted(updates.coverImage))
        updateData[DB.events.coverImageUrl] = updates.coverImage;
      if (updates.price !== undefined)
        updateData[DB.events.price] = updates.price;
      if (updates.maxAttendees !== undefined)
        updateData[DB.events.maxAttendees] = updates.maxAttendees;
      // V2 fields
      if (updates.endDate !== undefined)
        updateData.end_date = updates.endDate || null;
      // IANA display zone (America/Los_Angeles). There was no write path for
      // it before, so an event created under the wrong zone could never be
      // corrected — display fell back to UTC or the viewer's zone forever.
      if (updates.eventTz !== undefined)
        updateData.event_tz = updates.eventTz || null;
      // Hide / schedule going public (E06). A strict boolean only: a string
      // "false" would otherwise hide the event.
      if (typeof updates.isHidden === "boolean") updateData.is_hidden = updates.isHidden;
      if (updates.publishAt !== undefined)
        updateData.publish_at = updates.publishAt || null;
      if (updates.hideAttendees !== undefined) {
        if (typeof updates.hideAttendees !== "boolean") throw new Error("Attendee visibility must be a boolean");
        updateData.hide_attendees = updates.hideAttendees;
      }
      if (updates.showAttendees !== undefined) {
        if (typeof updates.showAttendees !== "boolean") throw new Error("Attendee visibility must be a boolean");
        updateData.show_attendees = updates.showAttendees;
      }
      if (updates.category !== undefined)
        Object.assign(updateData, eventTypeUpdate(updates.category));
      if (updates.visibility !== undefined)
        updateData.visibility = normalizeVisibility(updates.visibility);
      if (updates.ageRestriction !== undefined)
        updateData.age_restriction = updates.ageRestriction || null;
      if (updates.dressCode !== undefined)
        updateData.dress_code = updates.dressCode || null;
      if (updates.doorPolicy !== undefined)
        updateData.door_policy = updates.doorPolicy || null;
      if (updates.lineup !== undefined)
        updateData.lineup = updates.lineup || null;
      if (updates.perks !== undefined) updateData.perks = updates.perks || null;
      if (updates.youtubeVideoUrl !== undefined)
        updateData.youtube_video_url = updates.youtubeVideoUrl || null;
      if (updates.lynkRoomId !== undefined)
        updateData.lynk_room_id = updates.lynkRoomId || null;

      if (updates.ticketingEnabled !== undefined)
        updateData.ticketing_enabled = updates.ticketingEnabled;
      if (updates.isOnline !== undefined)
        updateData[DB.events.isOnline] = updates.isOnline;
      if (updates.flyerImageUrl !== undefined)
        updateData[DB.events.flyerImageUrl] = hosted(updates.flyerImageUrl)
          ? updates.flyerImageUrl
          : null;
      // The VIDEO flyer was not writable here at all, so the editor could only
      // ever change the still — and a video picked in the editor was written
      // into the still column. Video takes precedence over the still
      // everywhere it renders, so it has to be editable where the still is.
      if (updates.videoFlyerUrl !== undefined)
        updateData[DB.events.videoFlyerUrl] = hosted(updates.videoFlyerUrl)
          ? updates.videoFlyerUrl
          : null;
      // Gallery images — the editor sends `images` (jsonb array of {url}); it was
      // previously dropped here, so edits to the gallery never saved.
      if (updates.images !== undefined)
        updateData.images = Array.isArray(updates.images)
          ? updates.images.filter((m: any) => hosted(m?.url))
          : updates.images;

      // End before start: check the row as it will be after this patch, so
      // moving only the start (or only the end) is caught too. Edits go
      // straight to PostgREST, so until they move into an edge function this
      // client check is the only gate on the edit path.
      const nextStart =
        updateData[DB.events.startDate] ?? beforeEvent?.start_date ?? null;
      const nextEnd =
        "end_date" in updateData ? updateData.end_date : beforeEvent?.end_date ?? null;
      if (endsBeforeStart(nextStart, nextEnd)) {
        throw new Error(END_BEFORE_START_ERROR);
      }
      // Same rule create-event applies; this client check is the only gate on
      // the edit path for the same reason as the end date above.
      const nextPublishAt =
        "publish_at" in updateData ? updateData.publish_at : beforeEvent?.publish_at ?? null;
      const publishError = publishAtError(nextPublishAt, nextStart);
      if (publishError) throw new Error(publishError);

      // Never attempt an authenticated write using an unresolved or other-account
      // bridge. Recheck after async ownership/media work and before dispatch.
      const { ensureSupabaseJwt } = await import("../auth/supabase-jwt");
      assertIdentity();
      if (!await ensureSupabaseJwt(authId)) {
        throw new Error("We couldn't verify the active account. Your uploads are kept; sign in to the event owner's account and retry.");
      }
      assertIdentity();

      const { data, error } = await supabase
        .from(DB.events.table)
        .update(updateData)
        .eq(DB.events.id, parseInt(eventId))
        .select()
        .setHeader("x-dvnt-bridge-epoch", getBridgeRequestEpoch());

      assertIdentity();

      if (error) throw error;
      if (!Array.isArray(data) || data.length === 0) {
        // PostgREST returns 200 with [] when RLS blocks. Treat as a
        // hard failure so the UI rolls back the optimistic patch and
        // shows the user a real error instead of a silent no-op.
        throw new Error(
          "Save blocked: the active account could not update this event. Check that you are signed in as its owner or an editor, then retry.",
        );
      }

      // V2-EVT-02: detect material changes and fire notify-event-change
      // best-effort. Don't block the save flow on push delivery.
      if (beforeEvent) {
        const materialChanges: string[] = [];
        const normIso = (v: unknown) => {
          if (!v) return null;
          try {
            return new Date(String(v)).toISOString();
          } catch {
            return String(v);
          }
        };
        if (
          updates.startDate !== undefined &&
          normIso(updates.startDate) !== normIso(beforeEvent.start_date)
        ) {
          materialChanges.push("start_date");
        }
        if (
          updates.endDate !== undefined &&
          normIso(updates.endDate || null) !== normIso(beforeEvent.end_date)
        ) {
          materialChanges.push("end_date");
        }
        if (
          (updates.location !== undefined &&
            (updates.location || null) !== (beforeEvent.location || null)) ||
          (updates.locationName !== undefined &&
            (updates.locationName || null) !==
              (beforeEvent.location_name || null))
        ) {
          materialChanges.push("location");
        }
        if (
          updates.ageRestriction !== undefined &&
          (updates.ageRestriction || null) !==
            (beforeEvent.age_restriction || null)
        ) {
          materialChanges.push("age_restriction");
        }

        if (materialChanges.length > 0) {
          // Fire-and-forget so the host's save flow doesn't wait on push
          // delivery. The edge fn handles failures internally.
          (async () => {
            try {
              const { invokeEdge } = await import("./invoke-edge");
              await invokeEdge("notify-event-change", {
                eventId: parseInt(eventId),
                changes: materialChanges,
              });
            } catch (notifyErr) {
              console.warn(
                "[Events] notify-event-change failed (non-fatal):",
                notifyErr,
              );
            }
          })();
        }
      }

      // Re-extract the flyer's dominant color if the flyer/cover changed.
      if (
        updates.flyerImageUrl !== undefined ||
        updates.coverImageUrl !== undefined
      ) {
        void (async () => {
          try {
            const { invokeEdge } = await import("./invoke-edge");
            await invokeEdge(
              "flyer-color",
              { event_id: parseInt(eventId) },
              { requireAuth: false },
            );
          } catch {
            /* non-critical */
          }
        })();
      }

      return data?.[0] ?? null;
    } catch (error) {
      console.error("[Events] updateEvent error:", error);
      throw error;
    }
  },

  /**
   * Delete event (only host can delete)
   * Server verifies ownership and all commerce history in one transaction.
   * Media is retained: duplicated events may still reference the same files.
   */
  async deleteEvent(eventId: string) {
    const id = Number(eventId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid event ID");
    const result = await invokeEdge<{
      ok: boolean;
      data?: { eventId: string };
      error?: { code: string; message: string };
    }>("delete-event", { eventId: id });
    if (result.error) throw new Error(result.error.message);
    if (!result.data?.ok || String(result.data.data?.eventId) !== String(id)) {
      throw new Error(result.data?.error?.message || "Event deletion was not confirmed");
    }
    return { success: true };

  },

  /**
   * Cancel an event with automatic refunds (WS-9). Calls the
   * event-cancel edge fn, which flips status→'cancelled', closes the
   * waitlist, refunds every paid order (whole-PI, idempotent), voids
   * free tickets, notifies attendees, and emails guest orders. Refunds
   * run in server-side batches — this loops until the server reports
   * done, so a large event resumes transparently. Safe to re-call.
   */
  async cancelEventWithRefunds(
    eventId: string,
    reason?: string,
  ): Promise<{
    refundsIssued: number;
    refundsFailed: number;
    freeTicketsVoided: number;
    guestEmailsSent: number;
    notified: number;
    done: boolean;
  }> {
    const totals = {
      refundsIssued: 0,
      refundsFailed: 0,
      freeTicketsVoided: 0,
      guestEmailsSent: 0,
      notified: 0,
      done: false,
    };
    // 40 passes × 25 orders = 1,000 orders per user action; anything
    // bigger keeps state server-side and finishes on the next call.
    const MAX_PASSES = 40;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const { data, error } = await invokeEdge<{
        ok: boolean;
        done: boolean;
        refundsIssued: number;
        refundsFailed: number;
        freeTicketsVoided: number;
        guestEmailsSent: number;
        notified: number;
        remainingOrders: number;
        error?: { message: string };
      }>("event-cancel", { eventId: parseInt(eventId), reason });
      if (error || !data?.ok) {
        throw new Error(
          error?.message ||
            (data as any)?.error?.message ||
            "Cancel failed",
        );
      }
      totals.refundsIssued += data.refundsIssued || 0;
      totals.refundsFailed += data.refundsFailed || 0;
      totals.freeTicketsVoided += data.freeTicketsVoided || 0;
      totals.guestEmailsSent += data.guestEmailsSent || 0;
      totals.notified += data.notified || 0;
      if (data.done) {
        totals.done = true;
        break;
      }
      // Stripe refused some refunds this pass and nothing else is
      // pending → retrying immediately would spin on the same orders.
      if (data.refundsFailed > 0 && data.remainingOrders <= data.refundsFailed) {
        break;
      }
    }
    return totals;
  },

  /**
   * Postpone an active event (WS-9). Reversible via resumeEvent. No
   * refunds — tickets stay valid; the server notifies attendees +
   * emails guest orders. (Host-policy refund windows are WS-5 work.)
   */
  async postponeEvent(
    eventId: string,
    note?: string,
  ): Promise<{ status: string; notified: number }> {
    const { data, error } = await invokeEdge<{
      ok: boolean;
      status: string;
      notified: number;
      error?: { message: string };
    }>("event-postpone", {
      eventId: parseInt(eventId),
      action: "postpone",
      note,
    });
    if (error || !data?.ok) {
      throw new Error(
        error?.message || (data as any)?.error?.message || "Postpone failed",
      );
    }
    return { status: data.status, notified: data.notified || 0 };
  },

  /** Flip a postponed event back to active (WS-9). */
  async resumeEvent(
    eventId: string,
  ): Promise<{ status: string; notified: number }> {
    const { data, error } = await invokeEdge<{
      ok: boolean;
      status: string;
      notified: number;
      error?: { message: string };
    }>("event-postpone", { eventId: parseInt(eventId), action: "resume" });
    if (error || !data?.ok) {
      throw new Error(
        error?.message || (data as any)?.error?.message || "Resume failed",
      );
    }
    return { status: data.status, notified: data.notified || 0 };
  },

  /**
   * Build a duplicate draft for an event (WS-9): fetch the source event's
   * ticket tiers (ticket_types) and add-ons (ticket_addons) and clone them
   * into create-event-store draft rows. Server ids, quantity_sold, and sold
   * state are STRIPPED — every row is a fresh unsaved draft. Names, prices,
   * capacity, max-per-user, sale windows, tier_type, visibility, unlock code,
   * early-bird schedule/allocation bands, and the full add-on config
   * (binding, redeemable, variant matrix) are preserved. Add-on per-tier
   * eligibility (requires_tier_id) is re-pointed from the source ticket_type
   * uuid to the NEW local tier id, so publish re-links it to the created row.
   *
   * The caller prefills the scalar fields via the store's public setters and
   * applies `ticketTiers` / `addons` through `setTicketTiers` / `setAddons`.
   * This helper never touches the store — pure data.
   */
  async buildDuplicateDraft(eventId: string): Promise<DuplicateDraft> {
    const [{ ticketTypesApi }, { addonsApi }] = await Promise.all([
      import("./ticket-types"),
      import("./addons"),
    ]);
    const [sourceTiers, sourceAddons] = await Promise.all([
      ticketTypesApi.getByEvent(eventId, false),
      addonsApi.getByEvent(eventId),
    ]);

    const seed = Date.now();
    // Source ticket_type uuid → new local tier id, so add-on per-tier
    // eligibility re-points at the clone (never the original's row).
    const tierIdMap = new Map<string, string>();

    const ticketTiers: DuplicateTierDraft[] = sourceTiers
      .filter((t) => t.is_active !== false)
      .map((t, i) => {
        const localId = `dup_tier_${seed}_${i}`;
        tierIdMap.set(String(t.id), localId);
        return {
          id: localId, // NEW unsaved id — server id stripped
          name: t.name || "General Admission",
          category: t.category,
          priceCents: t.price_cents ?? 0,
          // capacity kept; quantity_sold intentionally dropped (fresh row)
          quantity: t.quantity_total ?? 0,
          maxPerUser: t.max_per_user ?? 4,
          description: t.description ?? "",
          saleStart: t.sale_start ?? "",
          saleEnd: t.sale_end ?? "",
          tierType: t.tier_type ?? undefined,
          visibility: t.tier_visibility ?? undefined,
          unlockCode: t.unlock_code ?? undefined,
          priceSchedule: (t.price_schedule ?? []).map((e) => ({
            effectiveAt: e.effective_at,
            priceDollars: centsToDollarsInput(e.price_cents),
          })),
          subAllocations: (t.sub_allocations ?? []).map((a) => ({
            quantity: String(a.quantity),
            priceDollars: centsToDollarsInput(a.price_cents),
          })),
        };
      });

    const addons: DraftAddon[] = sourceAddons.map((a, i) => ({
      id: `dup_addon_${seed}_${i}`, // NEW unsaved id — dbId stripped
      name: a.name,
      description: a.description ?? "",
      addonType: a.addon_type,
      bindingMode: a.binding_mode,
      priceDollars: centsToDollarsInput(a.price_cents),
      minPriceDollars: centsToDollarsInput(a.min_price_cents),
      // capacity kept; quantity_sold / quantity_held dropped (fresh row)
      quantity: a.quantity_total != null ? String(a.quantity_total) : "",
      requiresTierId: a.requires_tier_id
        ? (tierIdMap.get(String(a.requires_tier_id)) ?? null)
        : null,
      isRedeemable: a.is_redeemable,
      // Terminal/sold states reset so the clone is buyable; other config kept.
      status:
        a.status === "sold_out" || a.status === "ended" ? "on_sale" : a.status,
      variants: (a.ticket_addon_variants ?? []).map((v) => ({
        size: v.option_values?.size ?? "",
        color: v.option_values?.color ?? "",
        priceDollars: centsToDollarsInput(v.price_cents),
        quantity: v.quantity_total != null ? String(v.quantity_total) : "",
      })),
    }));

    return { ticketTiers, addons };
  },

  /**
   * Check if user can edit event (is host or co-organizer)
   */
  async canEditEvent(eventId: string, authId: string): Promise<boolean> {
    try {
      if (!authId || !Number.isSafeInteger(Number(eventId)) || Number(eventId) <= 0) return false;
      // Check if user is host (host_id is text/auth_id)
      const { data: event } = await supabase
        .from(DB.events.table)
        .select(DB.events.hostId)
        .eq(DB.events.id, parseInt(eventId))
        .maybeSingle();

      if (event && event[DB.events.hostId] === authId) return true;

      // Check if user is a co-organizer with editor/admin role
      const { data: coOrg } = await supabase
        .from("event_co_organizers")
        .select("role")
        .eq("event_id", parseInt(eventId))
        .eq("user_id", authId)
        .eq("accepted", true)
        .in("role", ["editor", "admin"])
        .maybeSingle();

      return !!coOrg;
    } catch (error) {
      return false;
    }
  },

  /**
   * Add co-organizer to event (only host or admin co-organizer can add).
   * Calls invite-co-organizer edge function which sends push + in-app
   * notification to the invitee.
   *
   * The edge function expects { action: 'invite', event_id, username, role }
   * — the `username` is what powers the recipient lookup against the
   * Better Auth user table.
   */
  async addCoOrganizer(
    eventId: string,
    username: string,
    role: "scanner" | "editor" | "admin" = "editor",
  ) {
    try {
      const { requireBetterAuthToken } = await import("../auth/identity");
      const token = await requireBetterAuthToken();

      const { data, error } = await supabase.functions.invoke(
        "invite-co-organizer",
        {
          body: {
            action: "invite",
            event_id: parseInt(eventId, 10),
            username,
            role,
          },
          headers: { "x-auth-token": token },
        },
      );

      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    } catch (err) {
      console.error("[Events] addCoOrganizer error:", err);
      throw err;
    }
  },

  /**
   * Remove co-organizer from event (only host can remove)
   */
  async removeCoOrganizer(eventId: string, coOrganizerUserId: string) {
    try {
      const { error } = await supabase
        .from("event_co_organizers")
        .delete()
        .eq("event_id", parseInt(eventId))
        .eq("user_id", coOrganizerUserId);

      if (error) throw error;
      return true;
    } catch (err) {
      console.error("[Events] removeCoOrganizer error:", err);
      throw err;
    }
  },

  /**
   * Get co-organizers for an event
   */
  async getCoOrganizers(eventId: string) {
    try {
      const { data, error } = await supabase
        .from("event_co_organizers")
        .select("id, user_id, role, accepted, created_at")
        .eq("event_id", parseInt(eventId))
        .order("created_at", { ascending: true });

      if (error) throw error;
      return data || [];
    } catch (err) {
      console.error("[Events] getCoOrganizers error:", err);
      return [];
    }
  },

  /**
   * Accept co-organizer invitation. Legacy signature: takes the EVENT_ID
   * (matches activity feed rows where notifications.entity_id was the
   * event id). Internally locates the pending event_co_organizers row
   * for the current user on that event, then routes through the
   * invite-co-organizer edge fn so the inviter gets a push + the audit
   * log entry is created. Bypassing the edge fn (direct DB upsert)
   * dropped both of those — fixed in V2-EVT-03 follow-up.
   */
  async acceptCoOrganizerInvite(eventId: string) {
    try {
      const authId = await getCurrentUserAuthId();
      if (!authId) throw new Error("Not authenticated");

      // Locate the user's pending invite for this event so we can pass
      // its uuid invite_id to the edge fn (which takes invite_id, not
      // event_id + user_id).
      const { data: invite } = await supabase
        .from("event_co_organizers")
        .select("id, accepted")
        .eq("event_id", parseInt(eventId))
        .eq("user_id", authId)
        .maybeSingle();

      if (!invite) throw new Error("No pending invite found");
      if (invite.accepted) return true; // already accepted, idempotent

      const { invokeEdge } = await import("./invoke-edge");
      const { data, error } = await invokeEdge<{
        ok: boolean;
        alreadyAccepted?: boolean;
        error?: { code: string; message: string };
      }>("invite-co-organizer", {
        action: "accept",
        invite_id: invite.id,
      });
      if (error || !data?.ok) {
        throw new Error(
          data?.error?.message || error?.message || "Failed to accept",
        );
      }
      return true;
    } catch (err) {
      console.error("[Events] acceptCoOrganizerInvite error:", err);
      throw err;
    }
  },

  /**
   * Like an event (save it)
   */
  async likeEvent(eventId: string): Promise<boolean> {
    const result = await this.toggleEventLike(eventId);
    return result.liked;
  },

  /**
   * Unlike an event (unsave it)
   */
  async unlikeEvent(eventId: string): Promise<boolean> {
    const result = await this.toggleEventLike(eventId);
    return !result.liked;
  },

  /**
   * Check if current user has liked an event
   */
  async isEventLiked(eventId: string): Promise<boolean> {
    try {
      const userId = getCurrentUserIdSync();
      if (!userId) return false;

      const { data, error } = await supabase
        .from(DB.eventLikes.table)
        .select("id")
        .eq(DB.eventLikes.eventId, parseInt(eventId))
        .eq(DB.eventLikes.userId, userId)
        .maybeSingle();

      return !!data && !error;
    } catch (error) {
      return false;
    }
  },

  /**
   * Get events liked by a user (for profile)
   */
  async getLikedEvents(userId: number, limit: number = 20) {
    try {
      const { data: likes, error } = await supabase
        .from(DB.eventLikes.table)
        .select(DB.eventLikes.eventId)
        .eq(DB.eventLikes.userId, userId)
        .order(DB.eventLikes.createdAt, { ascending: false })
        .limit(limit);

      if (error) throw error;
      if (!likes || likes.length === 0) return [];

      const eventIds = likes.map((l: any) => l[DB.eventLikes.eventId]);

      const { data: events, error: eventsError } = await supabase
        .from(DB.events.table)
        .select("*")
        .in(DB.events.id, eventIds);

      if (eventsError) throw eventsError;

      // Fetch host data
      const hostIds = [
        ...new Set(
          (events || []).map((e: any) => e[DB.events.hostId]).filter(Boolean),
        ),
      ];
      let hostsMap = new Map();

      if (hostIds.length > 0) {
        const { data: hosts } = await supabase
          .from(DB.users.table)
          .select(
            `${DB.users.id}, ${DB.users.authId}, ${DB.users.username}, avatar:${DB.users.avatarId}(url)`,
          )
          .in(DB.users.authId, hostIds);

        hostsMap = new Map(
          (hosts || []).map((h: any) => [h[DB.users.authId], h]),
        );
      }

      const mapped = (events || []).map((event: any) => {
        const host = hostsMap.get(event[DB.events.hostId]);
        return {
          id: String(event[DB.events.id]),
          title: event[DB.events.title],
          description: event[DB.events.description],
          date: event[DB.events.startDate],
          location: event[DB.events.location],
          image: resolveEventImage(event),
          flyerVideoUrl: resolveFlyerVideoUrl(event),
          category: storedEventType(event),
          lynkRoomId: event.lynk_room_id || null,
          showAttendees: event.show_attendees === true,
          hideAttendees: event.hide_attendees === true,
          price: Number(event[DB.events.price]) || 0,
          ticketingEnabled: event.ticketing_enabled ?? undefined,
          attendees: Number(event[DB.events.totalAttendees]) || 0,
          host: {
            username: host?.[DB.users.username] || "unknown",
            avatar: host?.avatar?.url || "",
          },
        };
      });
      return enrichEventsWithTierPrices(mapped);
    } catch (error) {
      console.error("[Events] getLikedEvents error:", error);
      return [];
    }
  },

  /**
   * Get event comments
   */
  async getEventComments(eventId: string, limit: number = 10) {
    try {
      const { data, error } = await supabase
        .from("event_comments")
        .select(
          `
          id,
          content,
          created_at,
          author_id,
          parent_id,
          author:author_id(
            id,
            username,
            avatar:avatar_id(url)
          )
        `,
        )
        .eq("event_id", parseInt(eventId))
        .order("created_at", { ascending: false })
        .limit(limit);

      if (error) {
        console.error("[Events] getEventComments error:", error);
        return [];
      }

      return (data || []).map((c: any) => ({
        id: String(c.id),
        content: c.content || "",
        createdAt: c.created_at,
        parentId: c.parent_id ? String(c.parent_id) : null,
        author: c.author
          ? {
              id: String(c.author.id),
              username: c.author.username,
              avatar: c.author.avatar?.url || "",
            }
          : null,
      }));
    } catch (error) {
      console.error("[Events] getEventComments error:", error);
      return [];
    }
  },

  /**
   * Edit one of YOUR OWN event comments.
   *
   * Goes through the `event-comment-mutate` Edge Function rather than writing
   * the row directly, because ownership cannot be enforced in RLS here: this app
   * authenticates with Better-Auth, so `auth.uid()` is null inside Postgres. The
   * table's public UPDATE/DELETE policies were dropped alongside this — before
   * that, anyone with the anon key could rewrite anyone's comment.
   */
  async updateEventComment(commentId: string, content: string) {
    const { requireBetterAuthToken } = await import("../auth/identity");
    const token = await requireBetterAuthToken();

    const { data, error } = await supabase.functions.invoke(
      "event-comment-mutate",
      {
        body: {
          action: "update",
          commentId: parseInt(commentId, 10),
          content,
        },
        headers: { "x-auth-token": token },
      },
    );

    if (error) throw error;
    if (!data?.ok) {
      throw new Error(data?.error?.message || "Couldn't update that comment");
    }
    return data.data as { id: string; content: string; createdAt: string };
  },

  /** Delete one of YOUR OWN event comments. Same authorization seam as above. */
  async deleteEventComment(commentId: string) {
    const { requireBetterAuthToken } = await import("../auth/identity");
    const token = await requireBetterAuthToken();

    const { data, error } = await supabase.functions.invoke(
      "event-comment-mutate",
      {
        body: { action: "delete", commentId: parseInt(commentId, 10) },
        headers: { "x-auth-token": token },
      },
    );

    if (error) throw error;
    if (!data?.ok) {
      throw new Error(data?.error?.message || "Couldn't delete that comment");
    }
    return { id: commentId, deleted: true };
  },

  /**
   * Add event comment
   */
  async addEventComment(eventId: string, commentContent: string) {
    try {
      const userId = getCurrentUserIdSync();
      if (!userId) throw new Error("Not authenticated");

      const { data, error } = await supabase
        .from("event_comments")
        .insert({
          event_id: parseInt(eventId),
          author_id: userId,
          content: commentContent,
        })
        .select()
        .single();

      if (error) throw error;
      return {
        id: String(data.id),
        content: data.content,
        createdAt: data.created_at,
      };
    } catch (error) {
      console.error("[Events] addEventComment error:", error);
      throw error;
    }
  },

  /**
   * Get event reviews
   */
  async getEventReviews(eventId: string, limit: number = 10) {
    try {
      const { data, error } = await supabase
        .from("event_reviews")
        .select(
          `
          id,
          rating,
          comment,
          created_at,
          user_id,
          user:user_id(
            id,
            username,
            avatar:avatar_id(url)
          )
        `,
        )
        .eq("event_id", parseInt(eventId))
        .order("created_at", { ascending: false })
        .limit(limit);

      if (error) {
        console.error("[Events] getEventReviews error:", error);
        return [];
      }

      return (data || []).map((r: any) => ({
        id: String(r.id),
        rating: r.rating,
        comment: r.comment || "",
        createdAt: r.created_at,
        user: r.user
          ? {
              id: String(r.user.id),
              username: r.user.username,
              avatar: r.user.avatar?.url || "",
            }
          : null,
      }));
    } catch (error) {
      console.error("[Events] getEventReviews error:", error);
      return [];
    }
  },

  /**
   * Add event review
   */
  async addEventReview(eventId: string, rating: number, content: string) {
    try {
      const userId = getCurrentUserIdSync();
      if (!userId) throw new Error("Not authenticated");

      // Upsert: one review per user per event
      const { data, error } = await supabase
        .from("event_reviews")
        .upsert(
          {
            event_id: parseInt(eventId),
            user_id: userId,
            rating,
            comment: content || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "event_id,user_id" },
        )
        .select()
        .single();

      if (error) throw error;
      return {
        id: String(data.id),
        rating: data.rating,
        comment: data.comment,
        createdAt: data.created_at,
      };
    } catch (error) {
      console.error("[Events] addEventReview error:", error);
      throw error;
    }
  },
};
