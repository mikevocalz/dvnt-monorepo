import { capturePostReadOwner } from "@dvnt/app/lib/posts/post-read-owner";
/**
 * Bootstrap Feed Hook
 *
 * When `perf_bootstrap_feed` flag is ON, fetches all feed above-the-fold
 * data in a single request and hydrates the TanStack Query cache.
 *
 * When the flag is OFF, returns null and the feed falls back to
 * individual queries (useInfiniteFeedPosts, useSyncLikedPosts, etc.)
 *
 * Cache hydration strategy:
 * 1. Call bootstrap-feed edge function (1 request)
 * 2. Seed the infinite feed query cache with posts
 * 3. Leave unread totals to the authoritative viewer-scoped query
 * 4. Seed like state cache per post
 * 5. Return stories data for the StoriesBar
 */

import { useEffect, useMemo, useRef } from "react";
import { createStore, useStore } from "zustand";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useAppStore } from "@dvnt/app/lib/stores/app-store";
import { isFeatureEnabled } from "@dvnt/app/lib/feature-flags";
import { bootstrapApi, type BootstrapFeedResponse } from "@dvnt/app/lib/api/bootstrap";
import { postKeys } from "@dvnt/app/lib/hooks/use-posts";
import { seedLikeState } from "@dvnt/app/lib/hooks/usePostLikeState";
import { useScreenTrace } from "@dvnt/app/lib/perf/screen-trace";
import {
  normalizeTextPostTheme,
  resolveTextPostPresentation,
} from "@dvnt/app/lib/posts/text-post";

/**
 * Hydrate TanStack Query cache from bootstrap response.
 * This replaces 5+ individual queries with cache writes from a single response.
 */
function hydrateFromBootstrap(
  queryClient: ReturnType<typeof useQueryClient>,
  userId: string,
  data: BootstrapFeedResponse,
) {
  // 1. Seed the infinite feed query cache
  // Transform bootstrap posts to match the existing feed page format
  const feedPage = {
    data: data.posts.map((p) => {
      const media = p.media || [];
      const hasTextContent =
        typeof p.caption === "string" && p.caption.trim().length > 0;
      const kind =
        p.kind === "text" || (media.length === 0 && hasTextContent)
          ? ("text" as const)
          : ("media" as const);
      const primaryMedia = media[0];
      const textPresentation =
        kind === "text"
          ? resolveTextPostPresentation(
              p.textSlides,
              p.caption,
            )
          : { textSlides: [], caption: "", previewText: "" };

      return {
        id: p.id,
        kind,
        textTheme:
          kind === "text" ? normalizeTextPostTheme(p.textTheme) : undefined,
        caption: kind === "text" ? textPresentation.caption : p.caption,
        textSlides: kind === "text" ? textPresentation.textSlides : undefined,
        textSlideCount:
          kind === "text" ? textPresentation.textSlides.length : undefined,
        createdAt: p.createdAt,
        isNSFW: p.isNSFW,
        isSpicyLocked: p.isSpicyLocked,
        spicyAccessViewerId: p.spicyAccessViewerId,
        location: p.location,
        likes: p.likes,
        comments: p.commentsCount,
        viewerHasLiked: p.viewerHasLiked,
        author: {
          id: p.author.id,
          username: p.author.username,
          avatar: p.author.avatar,
          verified: p.author.verified,
        },
        media: media.map((m, index) => ({
          order: m.order ?? index,
          type: m.type,
          url: m.url,
          ...(m.mimeType ? { mimeType: m.mimeType } : {}),
          ...(m.livePhotoVideoUrl ? { livePhotoVideoUrl: m.livePhotoVideoUrl } : {}),
        })),
        thumbnail:
          kind === "media" && primaryMedia?.type !== "video"
            ? primaryMedia?.url
            : undefined,
        type:
          kind === "media" ? (primaryMedia?.type as any) || "image" : undefined,
        hasMultipleImages: kind === "media" && media.length > 1,
        timeAgo: "", // Computed client-side from createdAt
      };
    }),
    nextCursor: data.nextCursor,
    hasMore: data.hasMore,
  };

  // Bootstrap and pagination share the same server access projection.
  queryClient.setQueryData(
    postKeys.feedInfinite(useAppStore.getState().nsfwEnabled),
    { pages: [feedPage], pageParams: [0] },
  );

  // Unread totals are fetched independently. This accelerator's bounded
  // history count must not overwrite the canonical inbox/Requests snapshot.

  // 3. Seed like state per post
  data.posts.forEach((post) => {
    seedLikeState(
      queryClient,
      userId,
      post.id,
      post.viewerHasLiked,
      post.likes,
    );
  });

  console.log(
    `[BootstrapFeed] Hydrated cache: ${data.posts.length} posts, ` +
      `${data.stories.length} stories, ` +
      `unread=${data.viewer.unreadMessages} authoritative=${data.viewer.unreadMessagesAuthoritative === true}`,
  );
}

function getCachedFeedItems(
  queryClient: ReturnType<typeof useQueryClient>,
): unknown[] {
  const existingFeed = queryClient.getQueryData(postKeys.feedInfinite(useAppStore.getState().nsfwEnabled)) as any;
  if (!Array.isArray(existingFeed?.pages)) return [];
  return existingFeed.pages.flatMap((page: any) => page?.data || []);
}

/**
 * Any feed data at all, sweet OR spicy. The bootstrap gate exists to stop a
 * cold start double-loading — not to block a mode switch. Keying the feed by
 * nsfw means the mode you switch TO is always empty, so checking only that key
 * disabled the feed query on every toggle.
 */
function hasAnyCachedFeed(
  queryClient: ReturnType<typeof useQueryClient>,
): boolean {
  return queryClient
    .getQueriesData({ queryKey: postKeys.feedInfiniteAll() })
    .some(([, data]) => {
      const pages = (data as any)?.pages;
      return (
        Array.isArray(pages) &&
        pages.some((page: any) => (page?.data || []).length > 0)
      );
    });
}

/**
 * Hook: use bootstrap feed if the feature flag is enabled.
 *
 * Returns bootstrap status to gate dependent queries.
 * Prevents double-loading by ensuring bootstrap completes BEFORE
 * useInfiniteFeedPosts runs.
 */
export function useBootstrapFeed() {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id) || "";
  const nsfwEnabled = useAppStore((s) => s.nsfwEnabled);
  const hasRun = useRef(false);
  const isBootstrapping = useRef(false);
  const requestSequence = useRef(0);
  const bootstrapStore = useMemo(
    () =>
      createStore<{ key: string; status: "idle" | "bootstrapping" | "ready" }>()(() => ({
        key: "",
        status: "idle",
      })),
    [],
  );
  const bootstrapKeySeen = useStore(bootstrapStore, (s) => s.key);
  const bootstrapStatus = useStore(bootstrapStore, (s) => s.status);
  const bootstrapState = { key: bootstrapKeySeen, status: bootstrapStatus };
  const setBootstrapState = bootstrapStore.setState;
  const trace = useScreenTrace("Feed");

  const enabled = isFeatureEnabled("perf_bootstrap_feed");
  const canBootstrap = enabled && !!userId;
  const bootstrapKey = canBootstrap ? `${userId}:${nsfwEnabled}` : "disabled";
  const hasCachedFeed = hasAnyCachedFeed(queryClient);
  const status =
    bootstrapState.key === bootstrapKey ? bootstrapState.status : "idle";

  useEffect(() => {
    if (bootstrapState.key !== bootstrapKey) {
      requestSequence.current++;
      hasRun.current = false;
      isBootstrapping.current = false;
      setBootstrapState({
        key: bootstrapKey,
        status: canBootstrap ? "idle" : "ready",
      });
      return;
    }

    if (!canBootstrap) {
      return;
    }

    if (hasRun.current || isBootstrapping.current) return;

    // Check if we already have fresh feed data from MMKV cache
    const existingFeed = queryClient.getQueryData(postKeys.feedInfinite(nsfwEnabled)) as any;
    const cachedItems = getCachedFeedItems(queryClient);

    if (
      existingFeed &&
      Array.isArray(existingFeed.pages) &&
      cachedItems.length > 0
    ) {
      trace.markCacheHit();
      trace.markUsable();
      console.log("[BootstrapFeed] Cache hit — skipping bootstrap call");
      hasRun.current = true;
      setBootstrapState({ key: bootstrapKey, status: "ready" });
      return;
    }

    if (
      existingFeed &&
      Array.isArray(existingFeed.pages) &&
      cachedItems.length === 0
    ) {
      queryClient.removeQueries({
        queryKey: postKeys.feedInfinite(nsfwEnabled),
        exact: true,
      });
    }

    // Mark as bootstrapping to prevent duplicate calls
    hasRun.current = true;
    isBootstrapping.current = true;
    setBootstrapState({ key: bootstrapKey, status: "bootstrapping" });

    // Capture both viewer and mode; a late accelerator must not seed a newer session.
    const requestAuthId = useAuthStore.getState().user?.authId;
    const requestId = ++requestSequence.current;
    const accessIsCurrent = capturePostReadOwner(queryClient);
    const requestIsLatest = () => requestId === requestSequence.current &&
      useAuthStore.getState().user?.id === userId &&
      useAuthStore.getState().user?.authId === requestAuthId &&
      useAppStore.getState().nsfwEnabled === nsfwEnabled;
    // Fire bootstrap request
    console.log("[BootstrapFeed] No cached data, running bootstrap");
    bootstrapApi
      .feed({ userId, includeNSFW: nsfwEnabled })
      .then((data) => {
        if (!requestIsLatest()) return;
        isBootstrapping.current = false;
        // Let ordinary queries recover, but never hydrate a revoked response.
        if (!accessIsCurrent()) {
          setBootstrapState({ key: bootstrapKey, status: "ready" });
          return;
        }

        if (!data) {
          console.warn(
            "[BootstrapFeed] Bootstrap failed — falling back to individual queries",
          );
          setBootstrapState({ key: bootstrapKey, status: "ready" });
          return;
        }

        hydrateFromBootstrap(queryClient, userId, data);
        trace.markUsable();
        setBootstrapState({ key: bootstrapKey, status: "ready" });
      })
      .catch((error) => {
        if (!requestIsLatest()) return;
        isBootstrapping.current = false;
        setBootstrapState({ key: bootstrapKey, status: "ready" });
        console.error("[BootstrapFeed] Bootstrap error:", error);
      });
  }, [
    bootstrapKey,
    bootstrapState.key,
    canBootstrap,
    nsfwEnabled,
    queryClient,
    trace,
    userId,
  ]);

  const shouldEnableFeedQuery =
    !canBootstrap || hasCachedFeed || status === "ready";

  return {
    enabled,
    isBootstrapping:
      canBootstrap && !hasCachedFeed && status === "bootstrapping",
    shouldEnableFeedQuery,
  };
}
