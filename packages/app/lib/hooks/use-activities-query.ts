import { cohostActivityRoute } from "@dvnt/app/features/sneaky-lynk/cohost-invite-policy";
/**
 * Activities Query Hook — TanStack Query
 *
 * Fetches, transforms, and deduplicates notifications into Activity objects.
 * This enables MMKV persistence so the activity/notifications screen renders
 * instantly on cold start from cache.
 *
 * The Zustand activity-store remains the authority for mutations (markAsRead,
 * toggleFollow) and realtime subscriptions. This hook provides the READ path.
 */

import { eventActivityRoute } from "@dvnt/app/lib/activity/event-activity";
import { ticketActivityRoute } from "@dvnt/app/lib/activity/ticket-activity";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { createStore, useStore } from "zustand";
import { createActivityHistory, type ActivityCursor } from "@dvnt/app/lib/activity/activity-history";
import { useActivityStore } from "@dvnt/app/lib/stores/activity-store";
import { notificationKeys } from "@dvnt/app/lib/hooks/use-notifications-query";
import {
  getPostDetailCommentsRoute,
  getPostDetailRoute,
} from "@dvnt/app/lib/routes/post-routes";
import {
  notificationsApiClient,
  type Notification,
  type LikedActivityRecord,
} from "@dvnt/app/lib/api/notifications";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { STALE_TIMES } from "@dvnt/app/lib/perf/stale-time-config";
import { postKeys, profileKeys, activityKeys } from "@dvnt/app/lib/query-keys";
export { activityKeys };

// Re-export Activity type so consumers don't need the store import
export type ActivityType =
  | "like"
  | "comment"
  | "follow"
  | "follow_request"
  | "follow_request_approved"
  | "mention"
  | "tag"
  | "event_invite"
  | "event_update"
  | "event_co_organizer_invited"
  | "event_co_organizer_accepted"
  | "event_co_organizer_declined"
  | "event_co_organizer_revoked"
  | "event_cancelled"
  | "event_changed"
  | "event_broadcast"
  // Promoter added to an event — entity_id is the EVENT id (fixed in
  // manage-promoters; the promoter row uuid lives in entity_payload).
  | "event_promoter_added"
  | "ticket_transfer_initiated"
  | "ticket_transfer_accepted"
  | "ticket_transfer_declined"
  | "ticket_transfer_cancelled"
  | "ticket_comped"
  | "ticket_refunded"
  | "ticket_claim_required"
  | "ticket_delivery_failed"
  | "ticket_voided"
  | "event_postponed"
  | "event_time_changed"
  | "event_venue_changed"
  | "room_invite"
  | "lynk_cohost_invited"
  | "lynk_cohost_accepted"
  | "lynk_cohost_declined"
  | "sneaky_lynk"
  // App-wide announcement. No actor and no entity — the copy travels in
  // `entity_payload` as { title, body }.
  | "system";

export interface Activity {
  id: string;
  type: ActivityType;
  user: {
    id?: string;
    username: string;
    displayName?: string;
    avatar: string;
    viewerFollows?: boolean;
  };
  entityType?: "post" | "comment" | "user" | "event" | "room";
  entityId?: string;
  post?: {
    id: string;
    thumbnail: string;
  };
  event?: {
    id: string;
    title?: string;
    /** Event artwork. Carried for surfaces that draw the event, e.g. the watch. */
    imageURL?: string;
    /** Raw `events.dominant_color`; normalize before handing to a renderer. */
    dominantHex?: string;
  };
  comment?: string;
  commentId?: string;
  postId?: string;
  timeAgo: string;
  isRead: boolean;
  createdAt?: string;
  /** Inline content carried by certain activity types (e.g. broadcast). */
  payload?: {
    event_id?: string | number;
    eventId?: string | number;
    title?: string;
    body?: string;
    summary?: string;
    changes?: string[];
    /** Specific pass for ticket rows, when the emitter sends one. */
    ticket_id?: string;
    /** room_invite: the event the Lynk belongs to (event-lynk-invite). */
    event_title?: string | null;
  } | null;
}

export interface LikedActivity {
  id: string;
  entityType: "post" | "event";
  entityId: string;
  actor: {
    id?: string;
    username: string;
    avatar: string;
  };
  title: string;
  previewImage?: string;
  videoUrl?: string;
  timeAgo: string;
  createdAt?: string;
}

// Query keys

/**
 * Transform a backend Notification into an Activity.
 * DEFENSIVE: never crash on malformed data.
 */
export function notificationToActivity(notif: Notification): Activity | null {
  try {
    if (!notif || !notif.id) return null;

    const senderUsername = notif.sender?.username || "user";
    const resolvedPostId = notif.postId || notif.post?.id || undefined;
    const shouldRouteToComments =
      (notif.type === "comment" || notif.type === "mention") &&
      !!resolvedPostId;

    return {
      id: String(notif.id),
      type: (notif.type as ActivityType) || "like",
      user: {
        id: notif.sender?.id || "",
        username: senderUsername,
        displayName: notif.sender?.displayName,
        avatar: notif.sender?.avatar || "",
        viewerFollows: notif.sender?.viewerFollows,
      },
      entityType: notif.entityType as
        | "post"
        | "comment"
        | "user"
        | "event"
        | "room"
        | undefined,
      entityId:
        shouldRouteToComments && notif.commentId
          ? notif.commentId
          : notif.entityId,
      post: notif.post
        ? {
            id: String(notif.post.id || resolvedPostId || ""),
            thumbnail: notif.post.thumbnail || "",
          }
        : resolvedPostId
          ? { id: resolvedPostId, thumbnail: "" }
          : undefined,
      event: notif.event
        ? {
            id: String(notif.event.id || ""),
            title: notif.event.title,
            imageURL: notif.event.imageURL,
            dominantHex: notif.event.dominantHex,
          }
        : undefined,
      comment: notif.content,
      commentId: notif.commentId || undefined,
      postId: resolvedPostId,
      timeAgo: notificationsApiClient.formatTimeAgo(
        notif.createdAt || new Date().toISOString(),
      ),
      isRead: !!notif.readAt,
      createdAt: notif.createdAt || new Date().toISOString(),
      payload: notif.payload || null,
    };
  } catch (error) {
    console.error("[ActivitiesQuery] notificationToActivity error:", error);
    return null;
  }
}

/**
 * Fetch, transform, and deduplicate activities.
 */
async function fetchActivityPage(cursor?: ActivityCursor) {
  const result = await notificationsApiClient.getNotifications(50, cursor);
  const allActivities = (result.docs || [])
    .map((n: Notification) => notificationToActivity(n))
    .filter((a): a is Activity => a !== null);

  // Deduplicate: first by ID, then by composite key (type + actor + entity)
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const rows = allActivities.filter((a) => {
    if (seenIds.has(a.id)) return false;
    seenIds.add(a.id);
    // Ticket actions and broadcasts are distinct occurrences, even from the same sender/event.
    // Their notification ID is the only safe deduplication key.
    if (a.type === "event_broadcast" || a.type.startsWith("ticket_")) return true;
    // A system notice has no actor and no entity, so every one of them keys as
    // `system::` — the second announcement would be dropped as a duplicate of
    // the first for anyone still holding it. They are already unique by id.
    if (a.type === "system") return true;
    const compositeKey = `${a.type}:${a.user?.id || ""}:${a.entityId || a.post?.id || ""}`;
    if (seenKeys.has(compositeKey)) return false;
    seenKeys.add(compositeKey);
    return true;
  });
  return { rows, nextCursor: result.nextCursor || null, headCursor: result.headCursor || null };
}

async function fetchActivities(): Promise<Activity[]> {
  return (await fetchActivityPage()).rows;
}

async function fetchLikedActivities(): Promise<LikedActivity[]> {
  const result = await notificationsApiClient.getLikedActivity(50);

  return (result.docs || []).map((item: LikedActivityRecord) => ({
    id: item.id,
    entityType: item.entityType,
    entityId: item.entityId,
    actor: {
      id: item.actor?.id || "",
      username: item.actor?.username || "user",
      avatar: item.actor?.avatar || "",
    },
    title:
      item.title ||
      (item.entityType === "event" ? "An event you liked" : "A post you liked"),
    previewImage: item.previewImage || "",
    videoUrl: item.videoUrl || "",
    timeAgo: notificationsApiClient.formatTimeAgo(
      item.createdAt || new Date().toISOString(),
    ),
    createdAt: item.createdAt || new Date().toISOString(),
  }));
}

/**
 * TanStack Query hook for activities. Enables MMKV persistence
 * so the notifications screen renders instantly on cold start.
 */
export function useActivitiesQuery() {
  const viewerId = useAuthStore((s) => s.user?.id) || "";
  const queryClient = useQueryClient();
  const { history, revisions } = useMemo(() => {
    let restartHead = false;
    // The paging history mutates in place; bumping this re-renders its readers.
    const revisions = createStore<{ revision: number }>()(() => ({ revision: 0 }));
    const history = createActivityHistory<Activity>({
      fetchPage: fetchActivityPage,
      read: () => queryClient.getQueryData<Activity[]>(activityKeys.list(viewerId)) || [],
      write: (rows) => queryClient.setQueryData(activityKeys.list(viewerId), rows),
      beforeWrite: async () => {
        const filter = { queryKey: activityKeys.list(viewerId), exact: true };
        restartHead = queryClient.isFetching(filter) > 0;
        await queryClient.cancelQueries(filter, { revert: false });
      },
      afterWrite: () => {
        if (restartHead && useAuthStore.getState().user?.id === viewerId) {
          void queryClient.invalidateQueries({ queryKey: activityKeys.list(viewerId), exact: true }).catch(() => {});
        }
        restartHead = false;
      },
      isCurrent: () => !!viewerId && useAuthStore.getState().user?.id === viewerId,
      changed: () => revisions.setState((s) => ({ revision: s.revision + 1 })),
    });
    return { history, revisions };
  }, [viewerId, queryClient]);
  useStore(revisions, (s) => s.revision);

  // The screen renders this query, not the legacy Zustand activities array.
  // Subscribe here so both platforms refresh the actual visible cache and
  // resubscribe when the viewer changes (including cold-start hydration).
  useEffect(() => {
    if (!viewerId) return;
    let active = true;
    const unsubscribe = useActivityStore.getState().subscribeToNotifications(() => {
      if (!active || useAuthStore.getState().user?.id !== viewerId) return;
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: activityKeys.list(viewerId), exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: notificationKeys.list(viewerId), exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: notificationKeys.badges(viewerId), exact: true,
        }),
        // Request notifications update both the owner's inbox and the
        // requester's status without touching another signed-in account.
        queryClient.invalidateQueries({
          queryKey: ["follow-requests", viewerId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["follow-request-status", viewerId],
        }),
      ]).catch(() => {
        // Keep cached rows; the query retains its error/retry state.
        console.warn("[ActivitiesQuery] Notification refresh unavailable");
      });
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [viewerId, queryClient]);

  const query = useQuery({
    queryKey: activityKeys.list(viewerId),
    queryFn: () => history.refresh(),
    enabled: !!viewerId,
    // Rebuild this mount's raw-page cursor while cached rows render instantly.
    refetchOnMount: "always",
    staleTime: STALE_TIMES.activities,
    // Realtime is best-effort (and may not publish this table). Keep a bounded
    // foreground fallback; native AppState is wired to TanStack focusManager.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  return { ...query, hasMore: history.hasMore, loadingMore: history.loadingMore,
    loadMoreError: history.loadMoreError, loadMore: () => history.loadMore() };
}

export function useLikedActivitiesQuery() {
  const viewerId = useAuthStore((s) => s.user?.id) || "";

  return useQuery({
    queryKey: activityKeys.liked(viewerId),
    queryFn: fetchLikedActivities,
    enabled: !!viewerId,
    refetchOnMount: true,
    staleTime: STALE_TIMES.activities,
  });
}

/**
 * Helper to get the correct route for an activity item.
 * Pure function — no store dependency.
 */
export function getRouteForActivity(activity: Activity): string {
  const { type, entityType, entityId, post, postId, event, user, commentId } =
    activity;
  if (type === "follow_request") return "/settings/privacy";
  const cohostRoute = cohostActivityRoute(type, "native");
  if (cohostRoute) return cohostRoute;
  const commentsPostId =
    post?.id ||
    postId ||
    (entityType === "post" && entityId ? entityId : undefined);

  if ((type === "comment" || type === "mention") && commentsPostId) {
    return getPostDetailCommentsRoute(commentsPostId, commentId);
  }

  // Promoter taps land on the promoter self-service dashboard, not the
  // public event page — must run before the generic entityType "event"
  // branch which would send them to the event detail.
  if (type === "event_promoter_added" && entityId) {
    return `/(protected)/events/${entityId}/promoter`;
  }

  // Ticket rows open the pass or the transfer/claim screen (T04), ahead of
  // the generic entityType "event" branch that comp and refund rows hit.
  const ticketRoute = ticketActivityRoute(
    { type, entityType, entityId, eventId: event?.id, payload: activity.payload },
    "native",
  );
  if (ticketRoute) return ticketRoute;

  const eventRoute = eventActivityRoute(activity, "native");
  if (eventRoute) return eventRoute;

  // Use entityType/entityId if available (preferred routing)
  if (entityType && entityId) {
    switch (entityType) {
      case "post":
        return getPostDetailRoute(entityId);
      case "comment":
        if (commentsPostId) {
          return getPostDetailCommentsRoute(commentsPostId, commentId);
        }
        break;
      case "user":
        return `/(protected)/profile/${user.username}`;
      case "event":
        return `/(protected)/events/${entityId}`;
      case "room":
        return `/(protected)/sneaky-lynk/room/${entityId}`;
    }
  }

  // Fallback to type-based routing
  switch (type) {
    case "like":
    case "tag":
      if (commentsPostId) {
        return getPostDetailRoute(commentsPostId);
      }
      return `/(protected)/profile/${user.username}`;
    case "comment":
    case "mention":
      if (commentsPostId) {
        return getPostDetailCommentsRoute(commentsPostId, commentId);
      }
      return `/(protected)/profile/${user.username}`;
    case "system":
      return "";
    case "follow":
    case "follow_request_approved":
      return `/(protected)/profile/${user.username}`;
    case "event_invite":
    case "event_update":
      if (event?.id) {
        return `/(protected)/events/${event.id}`;
      }
      return `/(protected)/events`;
    case "room_invite":
    case "sneaky_lynk":
      if (entityId) {
        return `/(protected)/sneaky-lynk/room/${entityId}`;
      }
      return "/(protected)/messages";
    default:
      return `/(protected)/profile/${user.username}`;
  }
}

export function getRouteForLikedActivity(activity: LikedActivity): string {
  if (activity.entityType === "event") {
    return `/(protected)/events/${activity.entityId}`;
  }

  return getPostDetailRoute(activity.entityId);
}

