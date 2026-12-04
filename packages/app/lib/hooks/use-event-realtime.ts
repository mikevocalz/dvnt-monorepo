import { invalidateEventMapLocation } from "@dvnt/app/lib/events/event-map-cache";
import { advanceEventAttendanceRevision, getEventAttendanceRevision } from "@dvnt/app/lib/events/event-attendee-revision";
import { canShowEventAttendees, sanitizeEventAttendance } from "@dvnt/app/lib/events/event-attendee-visibility";
import { useEventAttendeesStore } from "@dvnt/app/lib/stores/event-attendees-store";
import { propagateEntity, queryContainsEntity } from "@dvnt/app/lib/cache/propagate";
import { realtimeEventType } from "@dvnt/app/lib/events/event-type";
/**
 * useEventRealtime — subscribe to live changes for a single event
 *
 * Listens for UPDATEs on `events` and INSERT/UPDATE/DELETE on
 * `ticket_types` (filtered by event_id) and invalidates the matching
 * React Query keys so the event detail screen + any feed cards that
 * happen to be mounted refresh without a manual pull-to-refresh.
 *
 * Used by the event detail screen. Cards in lists rely on this
 * indirectly: if a list is showing the event, the broader
 * entity-predicate invalidation catches it.
 */

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@dvnt/app/lib/supabase/client";
import { freshChannel } from "@dvnt/app/lib/supabase/realtime";
import { eventKeys } from "@dvnt/app/lib/hooks/use-events";
import { formatEventDate } from "@dvnt/app/lib/api/events";
import { isDiscoverableEvent } from "@dvnt/app/lib/events/event-discovery";

/** Apply privacy changes immediately, before the detail refetch finishes. */
async function applyRealtimeAttendeePrivacy(queryClient: ReturnType<typeof useQueryClient>, eventId: string, row: Record<string, any>): Promise<boolean> {
  const patch: Record<string, unknown> = {};
  if (row.event_type !== undefined) patch.event_type = row.event_type;
  if (row.category !== undefined) patch.category = row.category;
  if (row.lynk_room_id !== undefined) {
    patch.lynk_room_id = row.lynk_room_id;
    patch.lynkRoomId = row.lynk_room_id;
  }
  if (row.show_attendees !== undefined) {
    patch.show_attendees = row.show_attendees;
    patch.showAttendees = row.show_attendees;
  }
  if (row.show_attendance_count !== undefined) {
    patch.show_attendance_count = row.show_attendance_count;
    patch.showAttendanceCount = row.show_attendance_count;
  }
  if (!Object.keys(patch).length) return true;
  const revision = advanceEventAttendanceRevision(eventId);
  // Invalidation alone does not cancel an initial query with no data. Cancel
  // detail AND lists first so a pre-opt-out response cannot repopulate them.
  const cancellation = queryClient.cancelQueries({ predicate: queryContainsEntity("event", eventId) }, { revert: false });
  propagateEntity(queryClient, "event", eventId, patch);
  const cached = queryClient.getQueryData<any>(eventKeys.detail(eventId));
  if (cached) useEventAttendeesStore.getState().setAllowed(eventId, canShowEventAttendees(cached));
  else if (!canShowEventAttendees(row)) useEventAttendeesStore.getState().setAllowed(eventId, false);
  await cancellation;
  return getEventAttendanceRevision(eventId) === revision;
}

const TICKET_TYPES_KEY = (id: string) => ["tickets", "types", id] as const;

export function useEventRealtime(eventId: string | undefined): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!eventId) return;
    const evIdInt = parseInt(eventId, 10);
    if (!Number.isFinite(evIdInt)) return;

    const channelId = `event-rt:${eventId}:${Date.now()}`;
    const channel = freshChannel(channelId)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "events",
          filter: `id=eq.${evIdInt}`,
        },
        async (payload) => {
          invalidateEventMapLocation(queryClient, eventId);
          if (!await applyRealtimeAttendeePrivacy(queryClient, eventId, payload.new as Record<string, any>)) return;
          queryClient.invalidateQueries({ predicate: queryContainsEntity("event", eventId) });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ticket_types",
          filter: `event_id=eq.${evIdInt}`,
        },
        () => {
          queryClient.invalidateQueries({
            queryKey: eventKeys.detail(eventId),
          });
          queryClient.invalidateQueries({
            queryKey: TICKET_TYPES_KEY(eventId),
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "tickets",
          filter: `event_id=eq.${evIdInt}`,
        },
        () => {
          // A new ticket was issued — quantity_sold + attendee counts
          // need to refresh. Soft invalidate so animation has fresh
          // numbers to roll into.
          queryClient.invalidateQueries({
            queryKey: eventKeys.detail(eventId),
          });
          queryClient.invalidateQueries({
            queryKey: TICKET_TYPES_KEY(eventId),
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "event_rsvps",
          filter: `event_id=eq.${evIdInt}`,
        },
        () => {
          queryClient.invalidateQueries({
            queryKey: eventKeys.detail(eventId),
          });
        },
      )
      // Comments — invalidate detail so the comment count + preview
      // refreshes live. Also invalidates the dedicated comments query
      // the modal listens to.
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "event_comments",
          filter: `event_id=eq.${evIdInt}`,
        },
        () => {
          queryClient.invalidateQueries({
            queryKey: eventKeys.detail(eventId),
          });
          queryClient.invalidateQueries({
            queryKey: ["event-comments", "event", eventId],
          });
        },
      )
      // Reviews — average rating + recent review previews on detail.
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "event_reviews",
          filter: `event_id=eq.${evIdInt}`,
        },
        () => {
          queryClient.invalidateQueries({
            queryKey: eventKeys.detail(eventId),
          });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventId, queryClient]);
}

/**
 * useEventsFeedRealtime — subscribe to ALL event updates and patch the
 * matching row in any cached event list. Mount on the events tab and
 * any other screen showing a feed of events. The patch is in-place
 * (no refetch) so the list doesn't reorder or flicker — just the
 * affected card updates.
 */
export function useEventsFeedRealtime(enabled = true): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;

    const channelId = `events-feed-rt:${Date.now()}`;
    const channel = freshChannel(channelId)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "events",
        },
        async (payload) => {
          const next = payload.new as Record<string, any>;
          if (!next?.id) return;
          const targetId = String(next.id);
          invalidateEventMapLocation(queryClient, targetId);
          if (!await applyRealtimeAttendeePrivacy(queryClient, targetId, next)) return;

          // Patch in-place across every events list cache before restarting
          // canceled reads. Existing cards update without a loading flash.
          //
          // IMPORTANT: this must cover every field a feed card renders.
          // The earlier version patched only 6 fields and silently dropped
          // image/location/price/category/flyer + derived date/month/time
          // updates, which made cards look stale after a host edited the
          // event. If a new field gets added to the card, add it here too.
          const dateParts = next.start_date
            ? formatEventDate(next.start_date)
            : null;
          // A status that leaves the discovery gate — "deleted", and now
          // "cancelled" too — yanks the row from every list cache, so a host
          // cancelling mid-session removes the card from lists already on
          // screen instead of leaving it there behind a Cancelled badge.
          // The detail query is invalidated rather than dropped: a ticket
          // holder with the event open must still see it, now as the
          // cancelled-event takeover. The cancel-event edge function notifies
          // attendees server-side; this only changes what discovery shows.
          // An event changed to Spicy must leave any Sweet cache immediately.
          // Re-fetch mode-aware lists rather than inserting it into the wrong mode.
          if (next.nsfw === true || !isDiscoverableEvent(next as { status?: string | null })) {
            queryClient.setQueriesData<any[]>(
              { queryKey: eventKeys.all },
              (old) => {
                if (!old || !Array.isArray(old)) return old;
                const filtered = old.filter(
                  (e: any) => String(e?.id) !== targetId,
                );
                return filtered.length !== old.length ? filtered : old;
              },
            );
            queryClient.invalidateQueries({ predicate: queryContainsEntity("event", targetId) });
            queryClient.invalidateQueries({ queryKey: eventKeys.all });
            return;
          }
          queryClient.setQueriesData<any[]>(
            { queryKey: eventKeys.all },
            (old) => {
              if (!old || !Array.isArray(old)) return old;
              let changed = false;
              const patched = old.map((e) => {
                if (String(e?.id) !== targetId) return e;
                changed = true;
                return sanitizeEventAttendance({
                  ...e,
                  title: next.title ?? e.title,
                  description: next.description ?? e.description,
                  ticketingEnabled:
                    next.ticketing_enabled ?? e.ticketingEnabled,
                  status: next.status ?? e.status,
                  startDate: next.start_date ?? e.startDate,
                  endDate: next.end_date ?? e.endDate,
                  // Display image — feed cards read `image` (or
                  // `coverImage`); DB column is `cover_image_url`.
                  image: next.cover_image_url ?? e.image,
                  coverImage: next.cover_image_url ?? e.coverImage,
                  flyerImageUrl: next.flyer_image_url ?? e.flyerImageUrl,
                  // Cards render `flyerVideoUrl` as a separate field, but
                  // DB stores both image + video in `flyer_image_url` and
                  // the API derives the video form by extension. Mirror
                  // that derivation here so a flyer-video swap shows up
                  // on the card without a full refetch.
                  flyerVideoUrl:
                    next.flyer_image_url !== undefined
                      ? typeof next.flyer_image_url === "string" &&
                        /\.(mp4|mov|webm|m4v)(\?|$)/i.test(next.flyer_image_url)
                        ? next.flyer_image_url
                        : null
                      : e.flyerVideoUrl,
                  // Location bits
                  location: next.location ?? e.location,
                  locationName: next.location_name ?? e.locationName,
                  locationLat: next.location_lat ?? e.locationLat,
                  locationLng: next.location_lng ?? e.locationLng,
                  // Numeric / categorical
                  price: next.price ?? e.price,
                  maxAttendees: next.max_attendees ?? e.maxAttendees,
                  category: realtimeEventType(next, e.category),
                  ...(next.event_type !== undefined ? { event_type: next.event_type } : {}),
                  ...(next.lynk_room_id !== undefined ? { lynk_room_id: next.lynk_room_id, lynkRoomId: next.lynk_room_id } : {}),
                  ...(next.show_attendance_count !== undefined ? { show_attendance_count: next.show_attendance_count, showAttendanceCount: next.show_attendance_count } : {}),
                  ...(next.show_attendees !== undefined ? { show_attendees: next.show_attendees, showAttendees: next.show_attendees } : {}),
                  visibility: next.visibility ?? e.visibility,
                  ageRestriction: next.age_restriction ?? e.ageRestriction,
                  dressCode: next.dress_code ?? e.dressCode,
                  doorPolicy: next.door_policy ?? e.doorPolicy,
                  lineup: next.lineup ?? e.lineup,
                  perks: next.perks ?? e.perks,
                  youtubeVideoUrl: next.youtube_video_url ?? e.youtubeVideoUrl,
                  // Derived display fields (event.date is a day number,
                  // event.month is "JUN", event.time is "8:00 PM" —
                  // see docs/engineering-contract.md ⚠️ Events date warning). Without these
                  // the card badge keeps the old day after a date edit.
                  ...(dateParts
                    ? {
                        fullDate: dateParts.fullDate,
                        date: dateParts.date,
                        month: dateParts.month,
                        time: dateParts.time,
                      }
                    : {}),
                });
              });
              return changed ? patched : old;
            },
          );

          // Restart the exact canceled set, including initial list reads and
          // ticket/search queries embedding this event, not only event keys.
          queryClient.invalidateQueries({ predicate: queryContainsEntity("event", targetId) });
        },
      )
      // DELETE — yank the event out of every list cache. Catches hard
      // deletes (no-buyer cancellations) coming from another device.
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "events",
        },
        (payload) => {
          const old = payload.old as Record<string, any>;
          if (!old?.id) return;
          const targetId = String(old.id);
          invalidateEventMapLocation(queryClient, targetId);
          queryClient.setQueriesData<any[]>(
            { queryKey: eventKeys.all },
            (cache) => {
              if (!cache || !Array.isArray(cache)) return cache;
              const filtered = cache.filter(
                (e: any) => String(e?.id) !== targetId,
              );
              return filtered.length !== cache.length ? filtered : cache;
            },
          );
          queryClient.removeQueries({
            queryKey: eventKeys.detail(targetId),
          });
        },
      )
      // New events published elsewhere → surface them in the browse lists.
      // Invalidate (re-run the RPC) so server-side ordering/filters apply,
      // rather than guessing where to splice a raw row into the cache.
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "events",
        },
        () => {
          queryClient.invalidateQueries({ queryKey: eventKeys.all });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [enabled, queryClient]);
}
