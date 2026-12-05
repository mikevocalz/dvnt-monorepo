import type { EventCardAdmission } from "../events/event-card-admission";
import { advanceEventAttendanceRevision, getEventAttendanceRevision } from "@dvnt/app/lib/events/event-attendee-revision";
import { canShowEventAttendees, isSensitiveAttendanceEvent } from "@dvnt/app/lib/events/event-attendee-visibility";
import { useEventAttendeesStore } from "@dvnt/app/lib/stores/event-attendees-store";
import { storedEventType, eventTypeUpdate } from "@dvnt/app/lib/events/event-type";
/**
 * React Query hooks for events
 */

import { Platform } from "react-native";
import { useSyncExternalStore } from "react";
import { supabase } from "@dvnt/app/lib/supabase/client";
import { getAuthIdFromStore } from "@dvnt/app/lib/auth/identity";
import { getSessionLifecycle, subscribeSessionLifecycle } from "@dvnt/app/lib/auth/session-lifecycle";
import { removeEventFromData } from "../events/event-cache";
import {
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  eventsApi as eventsApiClient,
  formatEventDate,
} from "@dvnt/app/lib/api/events";
import {
  propagateEntity,
  queryContainsEntity,
  snapshotMatchingQueries,
  rollback,
} from "@dvnt/app/lib/cache/propagate";
import { getCurrentUserIdSync } from "@dvnt/app/lib/api/auth-helper";
import { STALE_TIMES } from "@dvnt/app/lib/perf/stale-time-config";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { activityKeys } from "@dvnt/app/lib/hooks/use-activities-query";
import { eventKeys } from "@dvnt/app/lib/query-keys";
export { eventKeys };

// Filter params for events home
export type EventSort =
  | "soonest"
  | "newest"
  | "popular"
  | "price_low"
  | "price_high";

export interface EventFilters {
  online?: boolean;
  tonight?: boolean;
  weekend?: boolean;
  search?: string;
  category?: string;
  categories?: string[];
  sort?: EventSort;
  cityId?: number | null;
  /** City name for client-side post-filter when server cityId alone is insufficient */
  cityName?: string | null;
  cityLat?: number | null;
  cityLng?: number | null;
  /** null = all, true = nsfw only, false = hide nsfw */
  nsfw?: boolean | null;
}

// Event type for components
export interface Event {
  id: string;
  title: string;
  description: string;
  date: string;
  location: string;
  image: string;
  price: number;
  cardAdmission?: EventCardAdmission | null;
  attendees: number | { image?: string; initials?: string }[];
  totalAttendees?: number;
  images?: { type: string; url: string }[];
  youtubeVideoUrl?: string | null;
  maxAttendees?: number;
  host: {
    id?: string;
    username: string;
    avatar: string;
  };
  coOrganizer?: any;
  month?: string;
  fullDate?: string;
  time?: string;
  /** IANA venue zone; null when the event never recorded one. */
  event_tz?: string | null;
  isOnline?: boolean;
  /** Organizer hid the event (E06). Only the host's own lists carry it. */
  isHidden?: boolean;
  /** When the event goes public; null = already public. */
  publishAt?: string | null;
  /** The signed-in user hosts this event (My Events rows only). */
  isHost?: boolean;
  category?: string;
  lynkRoomId?: string | null;
  showAttendees?: boolean | null;
  showAttendanceCount?: boolean | null;
  likes?: number;
  isLiked?: boolean;
  locationLat?: number;
  locationLng?: number;
  locationName?: string;
  locationAddress?: string;
  isPromoted?: boolean;
  flyerVideoUrl?: string;
}

// Query keys

function findEventInCache(
  queryClient: ReturnType<typeof useQueryClient>,
  eventId: string,
): Event | undefined {
  const detail = queryClient.getQueryData<Event>(eventKeys.detail(eventId));
  if (detail) return detail;

  const queries = queryClient.getQueriesData<Event[]>({
    queryKey: eventKeys.all,
  });
  for (const [, events] of queries) {
    const match = events?.find((event) => String(event.id) === String(eventId));
    if (match) return match;
  }

  return undefined;
}

// Fetch all events with optional filters
// Mode changes must not retain results from the previous Sweet/Spicy query.
// Haversine distance between two lat/lng points in km
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// "Near Me" should behave like a regional metro filter, not a strict city core.
// 225km covers NYC + NJ + CT + much of PA, including Philadelphia.
const NEARBY_RADIUS_KM = 225;
const LOCATION_FILTER_FETCH_LIMIT = 200;

export function useEvents(filters?: EventFilters, options?: { homeFeed?: boolean }) {
  const authId = useAuthStore((state) => state.user?.authId);
  const session = useSyncExternalStore(subscribeSessionLifecycle, getSessionLifecycle, getSessionLifecycle);
  const spicyHome = options?.homeFeed === true && filters?.nsfw === true;
  const currentViewer = () =>
    !!authId && useAuthStore.getState().user?.authId === authId &&
    getSessionLifecycle().epoch === session.epoch && getSessionLifecycle().ready;

  return useQuery({
    queryKey: spicyHome
      ? [...eventKeys.list(filters), "home-feed-spicy", authId, session.epoch]
      : [...eventKeys.list(filters), "spicy-v2"],
    enabled: !spicyHome || (!!authId && session.ready),
    queryFn: async () => {
      if (spicyHome) {
        if (!currentViewer()) return [];
        const { data: adult, error } = await supabase.rpc("viewer_is_verified_adult");
        if (error) throw error;
        if (adult !== true || !currentViewer()) return [];
      }
      const hasClientSideLocationFilter =
        !!filters?.cityName || (filters?.cityLat != null && filters?.cityLng != null);

      const categories = filters?.categories ?? [];
      const singleCategory =
        categories.length === 1
          ? categories[0]
          : (filters?.category ?? undefined);

      // "Near Me" is applied client-side after the batch RPC returns.
      // If we only fetch the default 20 global events first, a valid nearby
      // event can be omitted before the distance filter ever runs.
      const fetchLimit = hasClientSideLocationFilter
        ? LOCATION_FILTER_FETCH_LIMIT
        : 20;

      const results = await eventsApiClient.getEvents(fetchLimit, singleCategory, {
        online: filters?.online,
        tonight: filters?.tonight,
        weekend: filters?.weekend,
        search: filters?.search,
        sort: filters?.sort,
        cityId: filters?.cityId,
        nsfw: filters?.nsfw,
        throwOnError: spicyHome,
      });

      if (spicyHome && !currentViewer()) return [];
      let filtered = results;

      // Client-side "Near Me" post-filter. Priority:
      //   1. Distance from device/city coords when the event has lat/lng
      //   2. City-name substring match in event.location as a fallback
      const { cityName, cityLat, cityLng } = filters ?? {};
      if (cityName || (cityLat != null && cityLng != null)) {
        const cityNameLower = cityName?.toLowerCase().trim() ?? "";
        filtered = results.filter((e: any) => {
          // Coordinate distance check (most reliable)
          if (
            cityLat != null &&
            cityLng != null &&
            e.locationLat != null &&
            e.locationLng != null
          ) {
            const km = haversineKm(cityLat, cityLng, e.locationLat, e.locationLng);
            if (__DEV__) console.log(`[Events] "${e.title}" distance from city: ${km.toFixed(1)}km`);
            return km <= NEARBY_RADIUS_KM;
          }
          // Name match fallback — check location string for city name
          const loc = (e.location || e.locationAddress || "").toLowerCase();
          if (cityNameLower) {
            const passes = loc.includes(cityNameLower);
            if (__DEV__ && !passes) console.log(`[Events] "${e.title}" filtered out — location "${e.location}" doesn't contain "${cityNameLower}"`);
            return passes;
          }
          // GPS filter active but event has no coords and no city name to match — exclude
          if (cityLat != null && cityLng != null) return false;
          return true;
        });
      }

      // Client-side filter for multi-category (RPC only supports single p_category)
      if (categories.length > 1) {
        const catSet = new Set(categories);
        filtered = filtered.filter((e: any) => e.category && catSet.has(e.category));
      }
      return filtered;
    },
    staleTime: spicyHome ? 0 : STALE_TIMES.events,
    gcTime: spicyHome ? 0 : undefined,
    // Always background-revalidate on mount so persisted MMKV cache
    // never serves a cancelled/deleted event. Previous version of cache
    // kept showing 5 cancelled-but-deleted events to the user for up to
    // 5 minutes after server-side cleanup — that's a polish bug we will
    // not ship again.
    refetchOnMount: "always",
    // Web has no pull-to-refresh — refetch when the tab regains focus so new
    // (or cancelled) events show without a manual reload.
    refetchOnWindowFocus: Platform.OS === "web",
    // Do not keep Spicy results visible while switching back to Sweet.
    placeholderData: undefined,
  });
}

// Personalized "For You" events (scored by social + affinity + recency)
export function useForYouEvents() {
  return useQuery({
    queryKey: [...eventKeys.forYou(), "spicy-v2"],
    queryFn: () => eventsApiClient.getForYouEvents(),
    // Same rationale as useEvents — events can be cancelled at any time
    // by hosts, so the personalized list must also revalidate on mount.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: Platform.OS === "web",
  });
}

// Search events (debounced from UI)
export function useEventSearch(query: string) {
  return useQuery({
    queryKey: eventKeys.search(query),
    queryFn: () => eventsApiClient.getEvents(30, undefined, { search: query }),
    enabled: query.length >= 2,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

// Fetch current user's events (hosting + RSVP'd)
export function useMyEvents() {
  return useQuery({
    queryKey: [...eventKeys.all, "mine"] as const,
    queryFn: () => eventsApiClient.getMyEvents(),
    staleTime: STALE_TIMES.events,
    refetchOnMount: "always",
    refetchOnWindowFocus: Platform.OS === "web",
  });
}

// Fetch events HOSTED by a given user (auth_id) — powers the "More events"
// section on another host's profile. Disabled until an id is available.
export function useUserEvents(hostAuthId: string | null | undefined) {
  return useQuery({
    queryKey: [...eventKeys.all, "byHost", hostAuthId ?? ""] as const,
    queryFn: () => eventsApiClient.getEventsByHost(String(hostAuthId)),
    enabled: !!hostAuthId,
    staleTime: STALE_TIMES.events,
    refetchOnMount: "always",
    refetchOnWindowFocus: Platform.OS === "web",
  });
}

// Fetch upcoming events
export function useUpcomingEvents() {
  return useQuery({
    queryKey: eventKeys.upcoming(),
    queryFn: () => eventsApiClient.getUpcomingEvents(),
    staleTime: STALE_TIMES.events,
    refetchOnMount: "always",
    refetchOnWindowFocus: Platform.OS === "web",
  });
}

// Fetch past events
export function usePastEvents(nsfw = false) {
  return useQuery({
    queryKey: [...eventKeys.past(), { nsfw }],
    queryFn: () => eventsApiClient.getPastEvents(20, nsfw),
  });
}

// Fetch single event
export function useEvent(id: string) {
  return useQuery({
    queryKey: eventKeys.detail(id),
    queryFn: () => eventsApiClient.getEventById(id),
    enabled: !!id,
  });
}

// Create event mutation
export function useCreateEvent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: eventsApiClient.createEvent,
    onSuccess: async () => {
      // The server owns list membership (private, host, city and category).
      // Refetch instead of inserting every new event into every cached list.
      await queryClient.invalidateQueries({ queryKey: eventKeys.all });
    },
  });
}

/**
 * Convert a raw form-update payload into the cache patch we need to
 * apply to every reference to this event in the query cache.
 *
 * The cached event shape varies by surface — the event detail uses
 * snake_case (`start_date`, `cover_image_url`), the events feed uses
 * camelCase derived fields (`fullDate`, `date`, `month`, `time`,
 * `image`). When the host edits the date/time, the feed card's "26
 * JUN" badge + the time pill on the detail will both stay stale
 * unless we patch BOTH the raw and the derived fields. This helper
 * centralizes that derivation so every mutation gets the same patch.
 */
function buildEventCachePatch(updates: any): Record<string, unknown> {
  const patch: Record<string, unknown> = {};

  if (updates.title !== undefined) patch.title = updates.title;
  if (updates.description !== undefined)
    patch.description = updates.description;
  if (updates.location !== undefined) patch.location = updates.location;
  if (updates.locationName !== undefined) {
    patch.location_name = updates.locationName;
    patch.locationName = updates.locationName;
  }
  if (updates.locationAddress !== undefined) {
    patch.location_address = updates.locationAddress;
    patch.locationAddress = updates.locationAddress || updates.location || undefined;
  }
  if (updates.locationLat !== undefined) {
    patch.location_lat = updates.locationLat;
    patch.locationLat = updates.locationLat;
  }
  if (updates.locationLng !== undefined) {
    patch.location_lng = updates.locationLng;
    patch.locationLng = updates.locationLng;
  }
  if (updates.price !== undefined) patch.price = updates.price;
  if (updates.maxAttendees !== undefined)
    patch.max_attendees = updates.maxAttendees;
  if (updates.category !== undefined) {
    patch.category = updates.category;
    Object.assign(patch, eventTypeUpdate(updates.category));
  }
  if (updates.lynkRoomId !== undefined) {
    patch.lynk_room_id = updates.lynkRoomId || null;
    patch.lynkRoomId = updates.lynkRoomId || null;
  }
  if (updates.showAttendees === undefined && isSensitiveAttendanceEvent({
    eventType: updates.category, lynkRoomId: updates.lynkRoomId,
  })) {
    // No inherited opt-in when an edit makes an ordinary event protected.
    patch.show_attendees = false;
    patch.showAttendees = false;
  }
  if (updates.showAttendanceCount !== undefined) {
    patch.show_attendance_count = updates.showAttendanceCount;
    patch.showAttendanceCount = updates.showAttendanceCount;
  }
  if (updates.showAttendees !== undefined) {
    patch.show_attendees = updates.showAttendees === true;
    patch.showAttendees = updates.showAttendees === true;
  }
  if (updates.visibility !== undefined) patch.visibility = updates.visibility;
  if (updates.ageRestriction !== undefined)
    patch.age_restriction = updates.ageRestriction;
  if (updates.dressCode !== undefined) patch.dress_code = updates.dressCode;
  if (updates.doorPolicy !== undefined) patch.door_policy = updates.doorPolicy;
  if (updates.lineup !== undefined) patch.lineup = updates.lineup;
  if (updates.perks !== undefined) patch.perks = updates.perks;
  if (updates.youtubeVideoUrl !== undefined)
    patch.youtube_video_url = updates.youtubeVideoUrl;
  if (updates.ticketingEnabled !== undefined)
    patch.ticketing_enabled = updates.ticketingEnabled;
  if (updates.flyerImageUrl !== undefined) {
    patch.flyer_image_url = updates.flyerImageUrl;
    patch.flyerImageUrl = updates.flyerImageUrl;
  }
  if (updates.videoFlyerUrl !== undefined) {
    patch.video_flyer_url = updates.videoFlyerUrl;
    patch.flyerVideoUrl = updates.videoFlyerUrl;
    patch.videoFlyerUrl = updates.videoFlyerUrl;
  }
  if (updates.coverImage !== undefined) {
    patch.cover_image_url = updates.coverImage;
    patch.image = updates.coverImage;
  }

  // Date / time — needs BOTH raw and derived fields so the event feed
  // card badge, the event detail time pill, and the host dashboard
  // start_date all update in one pass.
  const iso = updates.startDate || updates.date;
  if (iso) {
    const parts = formatEventDate(iso);
    patch.start_date = iso;
    patch.fullDate = parts.fullDate;
    patch.date = parts.date;
    patch.month = parts.month;
    patch.time = parts.time;
  }
  if (updates.endDate !== undefined) {
    patch.end_date = updates.endDate || null;
    patch.endDate = updates.endDate || null;
  }
  // IANA display zone — same pass-through updateEvent just gained, so the
  // optimistic cache doesn't flash the old zone until the refetch lands.
  if (updates.eventTz !== undefined) {
    patch.event_tz = updates.eventTz || null;
    patch.eventTz = updates.eventTz || null;
  }

  return patch;
}

// Update event mutation — optimistic across every cache that references
// the event (detail + lists + ticket-detail's embedded event copy + …).
// See `lib/cache/propagate.ts`.
export function useUpdateEvent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ eventId, updates, expectedAuthId, expectedSessionEpoch }: {
      eventId: string; updates: any; expectedAuthId?: string; expectedSessionEpoch?: number;
    }) => eventsApiClient.updateEvent(eventId, updates, { expectedAuthId, expectedSessionEpoch }),

    onMutate: async ({ eventId, updates, expectedAuthId, expectedSessionEpoch }) => {
      const authId = expectedAuthId ?? getAuthIdFromStore();
      const epoch = expectedSessionEpoch ?? getSessionLifecycle().epoch;
      // A failed old-account request must never restore its optimistic snapshot
      // into the new account's freshly cleared query cache (including A → B → A).
      const isCurrent = () => !!authId && getAuthIdFromStore() === authId &&
        getSessionLifecycle().ready && getSessionLifecycle().epoch === epoch;
      const assertCurrent = () => {
        if (!isCurrent()) throw new Error("Your sign-in changed. Reopen the event before saving.");
      };
      assertCurrent();
      const privacyRevision = updates.showAttendanceCount !== undefined || updates.showAttendees !== undefined || updates.category !== undefined || updates.lynkRoomId !== undefined
        ? advanceEventAttendanceRevision(eventId)
        : getEventAttendanceRevision(eventId);
      const predicate = queryContainsEntity("event", eventId);
      await queryClient.cancelQueries({ predicate }, { revert: false });
      assertCurrent();
      // A realtime decision may arrive while cancellation yields. Never apply
      // this older optimistic patch over it; the server result will refetch.
      if (privacyRevision !== getEventAttendanceRevision(eventId)) {
        return { snapshot: [], isCurrent, privacyRevision };
      }
      const snapshot = snapshotMatchingQueries(queryClient, predicate);
      // Patch with derived fields included so the event card badge
      // ("26 / JUN") + time pill update instantly along with start_date.
      propagateEntity(
        queryClient,
        "event",
        eventId,
        buildEventCachePatch(updates),
      );
      if (updates.showAttendanceCount !== undefined || updates.showAttendees !== undefined || updates.category !== undefined || updates.lynkRoomId !== undefined) {
        const updated = queryClient.getQueryData<Event>(eventKeys.detail(eventId));
        if (updated) useEventAttendeesStore.getState().setAllowed(eventId, canShowEventAttendees(updated));
      }
      return { snapshot, isCurrent, privacyRevision };
    },

    onError: (_err, { eventId }, ctx) => {
      if (!ctx?.isCurrent()) return;
      if (ctx.privacyRevision !== getEventAttendanceRevision(eventId)) {
        // A newer opt-out beats a failed older edit's saved snapshot.
        queryClient.invalidateQueries({ predicate: queryContainsEntity("event", eventId) });
        return;
      }
      if (ctx.snapshot) rollback(queryClient, ctx.snapshot);
    },

    onSuccess: (result, { eventId }, ctx) => {
      if (!ctx?.isCurrent()) return;
      if (ctx.privacyRevision !== getEventAttendanceRevision(eventId)) {
        queryClient.invalidateQueries({ predicate: queryContainsEntity("event", eventId) });
        return;
      }
      // Replace optimistic with authoritative server data
      if (result) {
        const r = result as Record<string, unknown>;
        propagateEntity(
          queryClient,
          "event",
          eventId,
          buildEventCachePatch({
            // map server snake_case back to the raw-form shape that
            // buildEventCachePatch expects, so derived fields refresh
            startDate: r.start_date,
            endDate: r.end_date,
            title: r.title,
            description: r.description,
            location: r.location,
            locationName: r.location_name,
            locationAddress: r.location_address,
            locationLat: r.location_lat,
            locationLng: r.location_lng,
            price: r.price,
            maxAttendees: r.max_attendees,
            category: storedEventType(r),
            lynkRoomId: r.lynk_room_id,
            showAttendees: r.show_attendees,
            showAttendanceCount: r.show_attendance_count,
            visibility: r.visibility,
            ageRestriction: r.age_restriction,
            dressCode: r.dress_code,
            doorPolicy: r.door_policy,
            lineup: r.lineup,
            perks: r.perks,
            youtubeVideoUrl: r.youtube_video_url,
            ticketingEnabled: r.ticketing_enabled,
            flyerImageUrl: r.flyer_image_url,
            videoFlyerUrl: r.video_flyer_url,
            coverImage: r.cover_image_url,
          }),
        );
      }
      // Background refresh for any keys the predicate missed
      queryClient.invalidateQueries({ queryKey: eventKeys.detail(eventId) });
      queryClient.invalidateQueries({ queryKey: eventKeys.all });
    },
  });
}

// Delete event mutation with server-confirmed cache removal
export function useDeleteEvent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: eventsApiClient.deleteEvent,
    onSuccess: async (_result, deletedEventId) => {
      // Only remove the event once the server confirms its transaction.
      // Cancel in-flight reads first so an old response cannot resurrect it.
      await queryClient.cancelQueries({
        predicate: (query) => ["events", "search", "promotions", "boosts", "tickets"].includes(String(query.queryKey[0])) ||
          removeEventFromData(query.state.data, deletedEventId) !== query.state.data,
      });
      for (const query of queryClient.getQueryCache().getAll()) {
        const eventContext = query.queryKey[0] === "events";
        const old = query.state.data;
        const next = removeEventFromData(old, deletedEventId, eventContext);
        if (next !== old) queryClient.setQueryData(query.queryKey, next);
      }
      queryClient.removeQueries({ queryKey: eventKeys.detail(deletedEventId) });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: eventKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["search"] }),
        queryClient.invalidateQueries({ queryKey: ["tickets"] }),
        queryClient.invalidateQueries({ queryKey: ["boosts"] }),
        queryClient.invalidateQueries({ queryKey: ["promotions"] }),
      ]);
    },
  });
}

// Fetch events liked/saved by the current user
export function useLikedEvents() {
  const userId = getCurrentUserIdSync();
  return useQuery({
    queryKey: eventKeys.liked(userId || 0),
    queryFn: () => eventsApiClient.getLikedEvents(userId!),
    enabled: !!userId,
  });
}

// Toggle event like with optimistic update across all event list caches
export function useToggleEventLike() {
  const queryClient = useQueryClient();
  const viewerId = useAuthStore((s) => s.user?.id) || "";

  return useMutation({
    mutationFn: async ({
      eventId,
      isLiked: _isLiked,
    }: {
      eventId: string;
      isLiked: boolean;
    }) => {
      return eventsApiClient.toggleEventLike(eventId);
    },
    onMutate: async ({ eventId, isLiked }) => {
      // Cancel outgoing refetches for event lists
      await queryClient.cancelQueries({ queryKey: eventKeys.all });

      // Snapshot all event list caches for rollback
      const previousData = queryClient.getQueriesData({
        queryKey: eventKeys.all,
      });
      const previousLikedActivity = viewerId
        ? queryClient.getQueryData(activityKeys.liked(viewerId))
        : undefined;

      // Helper to patch a single event in any event array cache
      const patchEvent = (old: any) => {
        if (!old || !Array.isArray(old)) return old;
        return old.map((ev: any) =>
          String(ev.id) === eventId
            ? {
                ...ev,
                isLiked: !isLiked,
                likes: isLiked
                  ? Math.max((ev.likes ?? 0) - 1, 0)
                  : (ev.likes ?? 0) + 1,
              }
            : ev,
        );
      };

      // Optimistically update all event list caches
      queryClient.setQueriesData<Event[]>(
        { queryKey: eventKeys.all },
        patchEvent,
      );

      // Also patch event detail cache if it exists
      queryClient.setQueryData(eventKeys.detail(eventId), (old: any) => {
        if (!old) return old;
        return {
          ...old,
          isLiked: !isLiked,
          likes: isLiked
            ? Math.max((old.likes ?? 0) - 1, 0)
            : (old.likes ?? 0) + 1,
        };
      });

      if (viewerId && !isLiked) {
        const event = findEventInCache(queryClient, eventId);
        const createdAt = new Date().toISOString();
        queryClient.setQueryData(
          activityKeys.liked(viewerId),
          (old: any[] | undefined) => [
            {
              id: `optimistic-liked-event-${eventId}-${createdAt}`,
              entityType: "event",
              entityId: eventId,
              actor: {
                id: event?.host?.id || "",
                username: event?.host?.username || "host",
                avatar: event?.host?.avatar || "",
              },
              title: event?.title || "An event you liked",
              previewImage: event?.image || "",
              timeAgo: "Just now",
              createdAt,
            },
            ...(old || []),
          ],
        );
      }

      return { previousData, previousLikedActivity };
    },
    onError: (_err, _variables, context) => {
      console.error("[useToggleEventLike] Like failed:", _err);
      // Rollback all event caches
      if (context?.previousData) {
        context.previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      if (viewerId && context?.previousLikedActivity !== undefined) {
        queryClient.setQueryData(
          activityKeys.liked(viewerId),
          context.previousLikedActivity,
        );
      }
    },
    onSuccess: (result, { eventId }) => {
      // CRITICAL: eventKeys.all matches BOTH list queries (Event[])
      // AND the detail query (single Event object). Calling .map() on
      // the detail object throws "old.map is not a function" and leaves
      // the cache state corrupt — the optimistic patch reverts and
      // the heart icon flips back, looking like the like "didn't work".
      // The onMutate patchEvent helper guards with Array.isArray; this
      // updater must do the same.
      queryClient.setQueriesData<Event[]>(
        { queryKey: eventKeys.all },
        (old) => {
          if (!old || !Array.isArray(old)) return old;
          return old.map((event) =>
            String(event.id) === eventId
              ? { ...event, isLiked: result.liked, likes: result.likes }
              : event,
          );
        },
      );
      queryClient.setQueryData(eventKeys.detail(eventId), (old: any) =>
        old
          ? { ...old, isLiked: result.liked, likes: result.likes }
          : old,
      );

      // Refresh liked events list and activity feed
      const uid = getCurrentUserIdSync();
      if (uid) {
        queryClient.invalidateQueries({ queryKey: eventKeys.liked(uid) });
      }
      if (viewerId) {
        queryClient.invalidateQueries({
          queryKey: activityKeys.liked(viewerId),
        });
      }
      // NOTE: deliberately NOT invalidating eventKeys.detail(eventId)
      // here — the setQueryData call above already wrote the
      // authoritative values from the server. Invalidating would
      // trigger an immediate refetch, and during the brief gap before
      // the refetch resolves, the cache could be considered "stale"
      // and the heart visibly flicker. The optimistic + setQueryData
      // path is sufficient for correctness.
    },
  });
}

// RSVP to event mutation with optimistic update
// Module-level set to track in-flight RSVP mutations
const pendingRsvpMutations = new Set<string>();

export function useRsvpEvent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      eventId,
      status,
      webContact,
    }: {
      eventId: string;
      status: "going" | "interested" | "not_going";
      webContact?: { phone?: string };
    }) => {
      // Prevent concurrent RSVP mutations on the same event
      if (pendingRsvpMutations.has(eventId)) {
        console.log(
          `[useRsvpEvent] Mutation already in flight for ${eventId}, skipping`,
        );
        throw new Error("DUPLICATE_RSVP_MUTATION");
      }
      pendingRsvpMutations.add(eventId);
      try {
        if (status === "going" && webContact) {
          // Validate/issue the web pass before displaying a confirmed RSVP.
          // Repeated issuance is already idempotent for this event+member.
          const { ticketsApi } = await import("@dvnt/app/lib/api/tickets");
          const ticket = await ticketsApi.issueRsvpTicket({ eventId, userId: "", webContact });
          if (!ticket?.id) throw new Error("Could not confirm your RSVP ticket. Please try again.");
        }
        const result = await eventsApiClient.rsvpEvent(eventId, status);
        // Every "going" RSVP issues a free ticket via the idempotent
        // issue_rsvp_ticket RPC. Web never did this (only native called it), so
        // web RSVPs had no ticket. Best-effort: a ticket hiccup must NOT fail or
        // hang the RSVP — the query invalidation + next RSVP cover stragglers.
        if (status === "going" && !webContact) {
          try {
            const { ticketsApi } = await import("@dvnt/app/lib/api/tickets");
            await ticketsApi.issueRsvpTicket({ eventId, userId: "" });
          } catch (e) {
            console.warn("[useRsvpEvent] ticket issue failed (non-fatal):", e);
          }
        }
        return result;
      } finally {
        pendingRsvpMutations.delete(eventId);
      }
    },
    onMutate: async ({ eventId, status }) => {
      await queryClient.cancelQueries({ queryKey: eventKeys.detail(eventId) });

      const previousDetail = queryClient.getQueryData(
        eventKeys.detail(eventId),
      );
      const previousLists = queryClient.getQueriesData({
        queryKey: eventKeys.all,
      });

      // Patch event detail cache
      queryClient.setQueryData(eventKeys.detail(eventId), (old: any) => {
        if (!old) return old;
        const wasGoing = old.userRsvpStatus === "going";
        const isNowGoing = status === "going";
        const delta =
          isNowGoing && !wasGoing ? 1 : !isNowGoing && wasGoing ? -1 : 0;
        return {
          ...old,
          userRsvpStatus: status,
          attendees: Math.max((old.attendees || 0) + delta, 0),
          rsvpCount: Math.max((old.rsvpCount || 0) + delta, 0),
        };
      });

      return { previousDetail, previousLists };
    },
    onError: (err, { eventId }, context) => {
      // Silently ignore duplicate mutations
      if (err.message === "DUPLICATE_RSVP_MUTATION") {
        return;
      }
      // A failed RSVP used to roll the cache back and say nothing, so the
      // button read as dead. It is the only feedback a member gets here.
      useUIStore.getState().showToast(
        "error",
        "RSVP didn't go through",
        (err as any)?.message || "Try again in a moment.",
      );
      if (context?.previousDetail) {
        queryClient.setQueryData(
          eventKeys.detail(eventId),
          context.previousDetail,
        );
      }
      if (context?.previousLists) {
        context.previousLists.forEach(([key, data]) => {
          queryClient.setQueryData(key, data);
        });
      }
    },
    onSuccess: (_result, { eventId, status }) => {
      // Cancelling flips the button and nothing else happened on screen, so a
      // cancel and a cancel that failed looked identical. Confirm both ways.
      const toast = useUIStore.getState().showToast;
      if (status === "not_going") {
        toast("success", "RSVP cancelled", "You're off the guest list.");
      } else if (status === "going") {
        toast("success", "You're going", "Your ticket is in My Tickets.");
      }
      queryClient.invalidateQueries({ queryKey: eventKeys.detail(eventId) });
      queryClient.invalidateQueries({
        queryKey: [...eventKeys.all, "mine"],
      });
      // A "going" RSVP now issues a ticket — refresh My Tickets + this event's
      // ticket so the new ticket shows without a manual reload.
      queryClient.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
}
