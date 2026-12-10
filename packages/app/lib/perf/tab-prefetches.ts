import { readViewerScoped } from "@dvnt/app/lib/query/viewer-scoped-read";
/**
 * Tab Prefetch Registrations
 *
 * Registers prefetch functions for each tab route so the prefetch router
 * can warm the cache when the user taps a tab.
 *
 * Import this module in the (tabs) layout to register all prefetches.
 */

import { registerPrefetch } from "@dvnt/app/lib/perf/prefetch-router";
import { postKeys } from "@dvnt/app/lib/hooks/use-posts";
import { messageKeys } from "@dvnt/app/lib/hooks/use-messages";
import { eventKeys } from "@dvnt/app/lib/hooks/use-events";
import { activityKeys } from "@dvnt/app/lib/hooks/use-activities-query";
import { profileKeys } from "@dvnt/app/lib/hooks/use-profile";
import { bookmarkKeys } from "@dvnt/app/lib/hooks/use-bookmarks";
import { postsApi } from "@dvnt/app/lib/api/posts";
import { messagesApi as messagesApiClient } from "@dvnt/app/lib/api/messages-impl";
import { eventsApi as eventsApiClient } from "@dvnt/app/lib/api/events";
import { usersApi } from "@dvnt/app/lib/api/users";
import { STALE_TIMES } from "@dvnt/app/lib/perf/stale-time-config";
import { useAppStore } from "@dvnt/app/lib/stores/app-store";

// ── Feed Tab ──────────────────────────────────────────────────────────
registerPrefetch("index", (qc, userId) => {
  // Pass nsfwEnabled so tab-prefetch uses the same strict filter as the
  // live Feed query. Without this, tapping the Home tab would overwrite the
  // infinite-feed cache with SFW rows even when spicy is ON.
  const nsfwEnabled = useAppStore.getState().nsfwEnabled;
  qc.prefetchInfiniteQuery({
    queryKey: postKeys.feedInfinite(useAppStore.getState().nsfwEnabled),
    queryFn: ({ pageParam = 0 }: { pageParam: number }) =>
      postsApi.getFeedPostsPaginated(pageParam, nsfwEnabled),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage?.nextCursor ?? undefined,
    staleTime: STALE_TIMES.feed,
  });
});

// ── Events Tab ────────────────────────────────────────────────────────
registerPrefetch("events", (qc, userId) => {
  qc.prefetchQuery({
    queryKey: eventKeys.list(),
    queryFn: () => eventsApiClient.getEvents(20),
    staleTime: STALE_TIMES.events,
  });
});

// ── Activity Tab ──────────────────────────────────────────────────────
registerPrefetch("activity", (qc, userId) => {
  const { notificationsApiClient: nApi } = require("@dvnt/app/lib/api/notifications");
  qc.prefetchQuery({
    queryKey: activityKeys.list(userId),
    queryFn: ({ signal }) => readViewerScoped(userId, async () => {
      // One transform for this cache key. This used to keep its own inline
      // copy that dropped `payload` and blanked `timeAgo`; whichever writer
      // landed last won, so a broadcast could render with no title.
      const { notificationToActivity } = await import(
        "@dvnt/app/lib/hooks/use-activities-query"
      );
      const result = await nApi.getNotifications(50);
      return (result.docs || [])
        .map(notificationToActivity)
        .filter(Boolean);
    }, signal),
    staleTime: STALE_TIMES.activities,
  });
  qc.prefetchQuery({
    queryKey: activityKeys.liked(userId),
    queryFn: ({ signal }) => readViewerScoped(userId, async () => {
      const result = await nApi.getLikedActivity(50);
      return (result.docs || []).map((item: any) => ({
        id: String(item.id),
        entityType: item.entityType,
        entityId: String(item.entityId || ""),
        actor: {
          id: item.actor?.id || "",
          username: item.actor?.username || "user",
          avatar: item.actor?.avatar || "",
        },
        title: item.title || "",
        previewImage: item.previewImage || "",
        timeAgo: nApi.formatTimeAgo(item.createdAt || new Date().toISOString()),
        createdAt: item.createdAt || new Date().toISOString(),
      }));
    }, signal),
    staleTime: STALE_TIMES.activities,
  });
});

// ── Profile Tab ───────────────────────────────────────────────────────
registerPrefetch("profile", (qc, userId) => {
  qc.prefetchQuery({
    queryKey: profileKeys.byId(userId),
    queryFn: () => usersApi.getProfileById(userId),
    staleTime: STALE_TIMES.profileSelf,
  });
  qc.prefetchQuery({
    queryKey: postKeys.profilePosts(userId),
    queryFn: () => postsApi.getProfilePosts(userId),
    staleTime: STALE_TIMES.profilePosts,
  });
});

// ── Badges (used by tab bar) ──────────────────────────────────────────
registerPrefetch("badges", (qc, userId) => {
  qc.prefetchQuery({
    queryKey: messageKeys.unreadCount(userId),
    queryFn: ({ signal }) => readViewerScoped(userId, () => messagesApiClient.getUnreadCounts(), signal),
    staleTime: STALE_TIMES.unreadCounts,
  });
});

// ── Conversations (messages screen) ───────────────────────────────────
registerPrefetch("conversations", (qc, userId) => {
  qc.prefetchQuery({
    queryKey: messageKeys.conversations(userId),
    queryFn: ({ signal }) => readViewerScoped(userId, () => messagesApiClient.getConversations(), signal),
    staleTime: STALE_TIMES.conversations,
  });
});
