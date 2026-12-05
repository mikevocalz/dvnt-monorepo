import { publicEventAttendanceCount } from "@dvnt/app/lib/events/event-attendee-visibility";
import { useLeasedPost } from "@dvnt/app/lib/media/use-post-media-lease";
import { SpicyFollowGate } from "@dvnt/app/components/feed/spicy-follow-gate";
import { useSpicyPostLocked } from "@dvnt/app/components/feed/spicy-lock";
import { MemberDistanceBadge } from "@dvnt/app/components/feed/member-distance-badge";
import { useFeedVideo } from "@dvnt/app/components/feed/use-feed-video.web";
import { isWebLivePhoto, resolveWebPostMedia } from "@dvnt/app/components/feed/web-post-media";
import { LivePhotoBadge, LivePhotoMedia, useLivePhoto } from "@dvnt/app/components/feed/live-photo-player.web";
import { PostUploadStatus } from "@dvnt/app/components/feed/post-upload-status.web";
import { VerifiedAdmissionBanner } from "@dvnt/app/components/verified-admission-banner.web";
/**
 * Home / Feed screen — WEB variant (@dvnt/app/features/home/screen). MATCHES the
 * mobile masonry design (packages/app/components/feed/masonry-feed) but is a
 * SEPARATE web implementation: the mobile component imports native-only modules
 * (ExpoMediaLibraryNext, expo-video…) that crash on web.
 *
 * Lists on web = TanStack Virtual (ALWAYS) — here using its `lanes` option for a
 * Pinterest masonry. Columns are responsive: 2 at phone width, 3–4 on larger
 * screens. Cards mirror mobile: cover thumbnail, multi-image (Grid) / video
 * (Play) indicator, bottom gradient overlay with likes + bookmark + time.
 * Styling = raw semantic tags + Tailwind; media via @dvnt/ui Image (next/image);
 * routing via Solito. Avatars/story tiles are rounded squares (never circles).
 */
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useWindowDimensions } from "react-native";
import { useRouter } from "solito/navigation";
import { CardLink } from "@dvnt/app/components/ui/card-link.web";
import { useFeedScrollStore } from "@dvnt/app/lib/stores/feed-scroll-store";
import { useScrollRestoration } from "@dvnt/app/lib/hooks/use-scroll-restoration.web";
import { Bookmark, Play, Grid3x3, Plus, Send } from "lucide-react";
import { useInfiniteFeedPosts, useSyncLikedPosts } from "@dvnt/app/lib/hooks/use-posts";
import { useEvents } from "@dvnt/app/lib/hooks/use-events";
// Event cards rendered in the feed on mobile and never on web, because this
// screen only ever fetched posts. Same builder the native masonry uses.
import { buildFeedSlots } from "@dvnt/app/components/feed/feed-slots";
import {
  feedBodyState,
  FEED_COPY,
} from "@dvnt/app/components/feed/feed-body-state";
import {
  packMasonry,
  type PackTile,
} from "@dvnt/app/components/feed/masonry-pack";
import {
  FeedEventCard,
  type FeedEventCardData,
} from "@dvnt/app/components/event/FeedEventCard.web";
import { feedEventCardHeight, feedEventCardMeasurementKey } from "@dvnt/app/components/event/feed-event-card-shape";
import type { Event } from "@dvnt/app/lib/hooks/use-events";
import { useFeedRealtime } from "@dvnt/app/lib/hooks/use-feed-realtime";
import { PostEngagementCounts } from "@dvnt/ui/post-engagement-counts";
import {
  deriveIgdbGameCardData,
  IGDB_COMPACT_CARD_HEIGHT,
  IgdbGameCard,
  igdbMasonryHeightReservation,
} from "@dvnt/ui/igdb-game-card";
import { getPostCommentCount } from "@dvnt/app/lib/posts/engagement-counts";
import { usePostLikeState } from "@dvnt/app/lib/hooks/usePostLikeState";
import { useToggleBookmark } from "@dvnt/app/lib/hooks/use-bookmarks";
import { useBookmarkStore } from "@dvnt/app/lib/stores/bookmark-store";
import { useStories } from "@dvnt/app/lib/hooks/use-stories";
import { useAppStore } from "@dvnt/app/lib/stores/app-store";
import { useVerifiedGate } from "@dvnt/app/lib/hooks/use-verified-gate";
import { feedColumnCount } from "@dvnt/app/lib/stores/feed-layout-preference";
import {
  useStoryViewerStore,
  toStoryViewerGroup,
} from "@dvnt/app/lib/stores/story-viewer-store";
// Lazy, because this overlay renders nothing until someone opens a story, and
// statically importing it put a large subtree on /feed's First Load JS: it
// pulls the @dvnt/ui barrel (which re-exports MapPicker via
// @vis.gl/react-google-maps, ImageCropper via react-easy-crop and QrScanner via
// html5-qrcode), plus StoryOverlaysLayer and StoryViewersSheetWeb.
// React.lazy rather than next/dynamic: this is a shared package and should not
// depend on Next. Same intent as the dynamic() sidecars in feed/layout.tsx.
const StoryViewerOverlay = lazy(() =>
  import("@dvnt/app/components/story-viewer-overlay.web").then((m) => ({
    default: m.StoryViewerOverlay,
  })),
);
import { resolveTextPostPresentation } from "@dvnt/app/lib/posts/text-post";
// Subpath, not the features/post barrel: that barrel also exports ImageTagger,
// which pulls react-native-keyboard-controller, expo-image, lucide-react-native,
// @legendapp/motion, expo-haptics and @tanstack/react-pacer at module scope.
// eslint-disable-next-line no-restricted-imports -- Web feed needs this render-only leaf; the native post barrel loads camera/keyboard modules on first paint.
import { TextPostSurface } from "@dvnt/app/features/post/ui/TextPostSurface";
import type { Post } from "@dvnt/app/lib/types";
import { useLikesSheet } from "@dvnt/app/lib/stores/post-detail-ui-store";
import { useWebPostShareStore } from "@dvnt/app/lib/stores/web-post-share-store";
import { sharedPostContext } from "@dvnt/app/lib/posts/share-post";
const LikesSheet = lazy(() => import("@dvnt/app/features/posts/likes/LikesSheet.web").then((m) => ({ default: m.LikesSheet })));
const ShareToInboxSheet = lazy(() => import("@dvnt/app/components/share-to-inbox-sheet.web").then((m) => ({ default: m.ShareToInboxSheet })));

const GAP = 10;
const MAX_W = 1320;
const VARIATION = 0.3;

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h % 1000) / 1000;
}

// Deterministic per-post aspect — same heuristic as the mobile masonry so the
// staggered rhythm matches.
function estimateRatio(post: Post): number {
  const media = post.media?.[0];
  let base = 1.2;
  if (media?.type === "video") base = 1.5;
  else if (post.hasMultipleImages || (post.media?.length ?? 0) > 1) base = 1.0;
  else if (media?.type === "gif") base = 0.75;
  return base + (hashId(post.id) * 2 - 1) * VARIATION;
}

/**
 * Contains a single event card. One card throwing used to take the whole feed
 * with it — React unmounts the nearest boundary, and with none here that was
 * the page, which is how a bad card rendered as a black screen in production.
 * A card that cannot render is now simply absent.
 */
class EventCardBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error("[Feed] event card failed to render:", error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Feed `Event` -> the web card's data. The card takes a flat display shape
 * rather than the query model, so the mapping lives here instead of widening
 * the component. Attendees can arrive as a count or as an avatar array.
 */
function toFeedEventCardData(e: Event): FeedEventCardData {
  return {
    id: String(e.id),
    title: e.title,
    category: e.category ?? null,
    dateDay: e.date ?? null,
    month: e.month ?? null,
    location: e.location ?? null,
    time: e.time ?? null,
    attendeeCount: publicEventAttendanceCount(e),
    promoted: e.isPromoted ?? false,
    media: {
      eventId: e.id,
      videoFlyerUrl: e.flyerVideoUrl ?? null,
      staticFlyerUrl: e.image ?? null,
      title: e.title,
    },
  };
}

// A still-image cover for any post type. Video / live-photo / animated posts
// must use a thumbnail — never their video URL (an <img> can't render mp4/mov,
// which collapses the cell). Returns "" when only a video source exists.
const VIDEO_URL_RE = /post-video|\.mp4(\?|$)|\.mov(\?|$)|\.m3u8(\?|$)|\.webm(\?|$)/i;
function coverFor(post: Post): string {
  const m = post.media?.[0];
  const candidates = [post.thumbnail, m?.thumbnail, m?.url];
  for (const c of candidates) {
    if (c && !VIDEO_URL_RE.test(c)) return c;
  }
  return "";
}


export function HomeScreen() {
  const router = useRouter();
  const { activePostId: likesPostId, close: closeLikes } = useLikesSheet();
  const sharePost = useWebPostShareStore((s) => s.post);
  const closeShare = useWebPostShareStore((s) => s.close);
  useEffect(() => () => { closeLikes(); closeShare(); }, [closeLikes, closeShare]);
  const { width: winW } = useWindowDimensions();
  const feedMode = useAppStore((s) => s.feedMode);
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isError,
    isRefetching,
    refetch,
  } = useInfiniteFeedPosts();
  const nsfwEnabled = useAppStore((s) => s.nsfwEnabled);
  const setNsfwEnabled = useAppStore((s) => s.setNsfwEnabled);
  // Live feed: refetch when other users post/delete (web has no pull-to-refresh).
  useFeedRealtime();
  const {
    data: feedEvents,
    isLoading: isLoadingEvents,
    isError: isEventsError,
    refetch: refetchEvents,
  } = useEvents(nsfwEnabled ? { nsfw: true } : undefined, { homeFeed: true });
  // Reconcile hearts against the server, the way the native feeds do
  // (masonry-feed / feed both call this). Without it web had no path to
  // correct a like made on another device.
  useSyncLikedPosts();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const posts: Post[] = data?.pages?.flatMap((p: any) => p?.data ?? []) ?? [];
  const bodyState = feedBodyState({
    isLoading: isLoading || (nsfwEnabled && isLoadingEvents),
    isError: isError || (nsfwEnabled && isEventsError),
    spicy: nsfwEnabled,
    postCount: posts.length,
    eventCount: nsfwEnabled ? feedEvents?.length : undefined,
  });

  // Size the grid from the ACTUAL container width (the shell's center column),
  // not the window. Driving it off `winW` made the grid compute a window-wide
  // layout that overflowed the narrower app-shell column → clipped columns + a
  // horizontal scrollbar. Measuring the scroller makes it fit any container and
  // stay responsive (2/3/4 columns by the real available width).
  const parentRef = useRef<HTMLDivElement>(null);
  // Back from a post lands where you left the feed, not at the top. The
  // feed owns its scroll (it slides under the glass header), so the
  // browser's own restoration never applied to it.
  const scrollTrigger = useFeedScrollStore((s) => s.scrollToTopTrigger);
  const consumedScrollTrigger = useFeedScrollStore((s) => s.consumedTrigger);
  const resetToTop = scrollTrigger > consumedScrollTrigger;
  useScrollRestoration(parentRef, "feed", true, false, resetToTop, scrollTrigger);
  useEffect(() => {
    if (resetToTop) useFeedScrollStore.getState().consumeScrollToTop(scrollTrigger);
  }, [resetToTop, scrollTrigger]);
  const [measuredW, setMeasuredW] = useState(0);
  useEffect(() => {
    const el = parentRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w) setMeasuredW(Math.round(w));
    });
    ro.observe(el);
    setMeasuredW(Math.round(el.clientWidth));
    return () => ro.disconnect();
  }, []);
  const availW = measuredW || winW;

  const containerWidth = Math.max(1, Math.min(availW - 16, feedMode === "classic" ? 640 : MAX_W));
  const numColumns = feedColumnCount(feedMode, availW);
  const columnWidth = Math.floor(
    (containerWidth - (numColumns - 1) * GAP) / numColumns,
  );
  const cellHeight = (post: Post) =>
    Math.round(estimateRatio(post) * columnWidth) +
    igdbMasonryHeightReservation(post);

  // Metadata is natural-height. Reserve the measured extent in BOTH columns,
  // and invalidate by width when text wraps after a responsive resize.
  const [eventHeights, setEventHeights] = useState<Record<string, number>>({});
  const handleEventHeight = useCallback((id: string, width: number, height: number) => {
    const key = feedEventCardMeasurementKey(id, width);
    setEventHeights((previous) => Math.abs((previous[key] ?? 0) - height) < 0.5
      ? previous : { ...previous, [key]: height });
  }, []);
  const eventCardHeight = useCallback((width: number, event: Event) =>
    eventHeights[feedEventCardMeasurementKey(String(event.id), width)] ?? feedEventCardHeight(width),
  [eventHeights]);

  // Post sizes remain deterministic. Event media has a fixed aspect; only its
  // natural metadata height is measured, then shared by both spanning columns.
  // ONE masonry over the whole feed, with event cards packed in as tiles.
  //
  // The first attempt chunked posts into a separate masonry per run with the
  // event card as a full-width break between them. On a desktop that produced
  // sixteen stacks of one to three tiles with ragged seams and large empty
  // gaps — measured on production — because every chunk restarted the column
  // packing. Treating an event as just another tile keeps the columns tall and
  // balanced, which is what a masonry is for.
  const columns = useMemo(() => {
    // The cadence comes from the shared contract, not from a loop repeated
    // here. Slots are flattened back into individual tiles because the masonry
    // packs per tile; the ORDER is the contract's.
    const { slots } = buildFeedSlots<Post, Event>({
      posts,
      events: feedEvents ?? [],
      googleSlotsAllowed: false,
      includeRemainingOrganicEvents: nsfwEnabled,
      eventId: (event) => String(event.id),
    });
    const tiles: PackTile<Post, Event>[] = slots.flatMap(
      (slot): PackTile<Post, Event>[] => {
        if (slot.type === "masonry") {
          return slot.posts.map((post) => ({
            kind: "post" as const,
            key: `p-${post.id}`,
            post,
          }));
        }
        if (slot.type === "organic_event" || slot.type === "promoted_event") {
          return [
            { kind: "event" as const, key: `e-${slot.event.id}`, event: slot.event },
          ];
        }
        return [];
      },
    );

    return packMasonry<Post, Event>({
      tiles,
      numColumns,
      columnWidth,
      gap: GAP,
      postHeight: cellHeight,
      eventHeight: eventCardHeight,
    }).columns;
  }, [posts, feedEvents, nsfwEnabled, numColumns, columnWidth, eventCardHeight]);

  // Infinite scroll — observe a sentinel near the end of the list inside the
  // scroller (replaces the virtualizer's last-item heuristic).
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = parentRef.current;
    const target = sentinelRef.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { root, rootMargin: "800px 0px" },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, posts.length]);

  // Header offset (responsive: mobile header is flush/shorter than desktop).
  // The scroller fills the FULL viewport and is pulled up under the fixed header
  // (negative margin cancels the shell's top padding); the inner content is
  // padded down by the offset. Result: content scrolls UNDER the glass header,
  // so its backdrop-filter actually blurs content → real liquid glass.
  const headerOffset =
    winW < 768 ? "calc(56px + env(safe-area-inset-top))" : "78px";

  return (
    <div
      ref={parentRef}
      className="overflow-y-auto bg-[#02030A]"
      // The scroller is pulled UP by -headerOffset to slide under the glass
      // header, so it must be that much TALLER or its bottom ends headerOffset
      // above the viewport bottom — leaving a black strip on desktop.
      style={{ height: `calc(100dvh + ${headerOffset})`, marginTop: `calc((${headerOffset}) * -1)` }}
    >
      <div
        className="mx-auto w-full"
        style={{ maxWidth: MAX_W, paddingTop: headerOffset }}
      >
        <PostUploadStatus />
        <VerifiedAdmissionBanner />
        <div className="flex items-center gap-2 pr-3">
          <div className="flex-1 min-w-0">
            <StoriesRow />
          </div>
          <SpicyToggle />
        </div>

        {bodyState === "loading" ? (
          <FeedSkeleton columns={numColumns} columnWidth={columnWidth} />
        ) : bodyState === "error" ? (
          <div role="alert" className="flex flex-col items-center gap-4 pt-20 px-6">
            <p className="text-white/60 text-center">{FEED_COPY.error}</p>
            <button
              type="button"
              onClick={() => {
                if (isError) void refetch();
                if (nsfwEnabled && isEventsError) void refetchEvents();
              }}
              disabled={isRefetching}
              className="h-10 px-5 rounded-xl border border-white/15 bg-white/[0.06] text-white text-sm font-semibold disabled:opacity-50"
            >
              {FEED_COPY.retry}
            </button>
          </div>
        ) : bodyState === "spicy-empty" ? (
          <div className="flex flex-col items-center gap-4 pt-20 px-6">
            <p className="text-white/60 text-center">{FEED_COPY.spicyHomeEmpty}</p>
            <button
              type="button"
              onClick={() => setNsfwEnabled(false, "feed_empty_spicy_off")}
              className="h-10 px-5 rounded-xl border border-white/15 bg-white/[0.06] text-white text-sm font-semibold"
            >
              {FEED_COPY.spicyOff}
            </button>
          </div>
        ) : bodyState === "empty" ? (
          <p className="text-white/60 text-center pt-20">{FEED_COPY.empty}</p>
        ) : (
          <section
            className="mx-auto pb-28"
            style={{ width: containerWidth }}
            aria-label={feedMode === "classic" ? "Feed list" : "Feed grid"}
          >
            <div className="flex" style={{ gap: GAP }}>
              {columns.map((col, ci) => (
                <div
                  key={ci}
                  className="flex flex-col"
                  // `overflow: visible` is load-bearing: a two-column event card
                  // is wider than the column that holds it.
                  style={{ width: columnWidth, gap: GAP, overflow: "visible" }}
                >
                  {col.map((tile) =>
                    tile.kind === "spacer" ? (
                      <div
                        key={tile.key}
                        aria-hidden
                        // ponytail: a levelling deficit below GAP would make this
                        // negative, which the browser clamps to 0 while the
                        // flex gap still adds GAP — so the column runs up to
                        // GAP-1 px short of the packer's model. Bounded and
                        // invisible at GAP=10; if it ever matters, make the
                        // packer round `top` up so no spacer is thinner than
                        // the gap it sits next to.
                        style={{ height: Math.max(0, tile.height - GAP) }}
                      />
                    ) : tile.kind === "event" ? (
                      <EventCardBoundary key={tile.key}>
                        {/* A spanning card breaks OUT of its column: the
                            neighbour holds a spacer of the same height, so the
                            overflow lands on reserved space rather than on a
                            post. */}
                        <div
                          // The initial estimate is replaced by the card's intrinsic
                          // measurement before paint; never constrain its footer.
                          style={{
                            width:
                              tile.span === 2
                                ? columnWidth * 2 + GAP
                                : undefined,
                            height: eventCardHeight(
                              tile.span === 2
                                ? columnWidth * 2 + GAP
                                : columnWidth,
                              tile.event,
                            ),
                          }}
                        >
                          <FeedEventCard data={toFeedEventCardData(tile.event)} onHeightChange={handleEventHeight} />
                        </div>
                      </EventCardBoundary>
                    ) : tile.kind === "post" ? (
                      <MasonryCell
                        key={tile.key}
                        post={tile.post}
                        fallbackHeight={cellHeight(tile.post)}
                      />
                    ) : null,
                  )}
                </div>
              ))}
            </div>
            <div ref={sentinelRef} aria-hidden style={{ height: 1 }} />
            {isFetchingNextPage ? (
              <p className="text-white/40 text-center text-sm pt-4">Loading…</p>
            ) : null}
          </section>
        )}
      </div>
      <Suspense fallback={null}>
        <StoryViewerOverlay />
        {likesPostId ? <LikesSheet postId={likesPostId} onClose={closeLikes} onProfilePress={(username) => router.push(`/feed/${username}`)} /> : null}
        {sharePost ? <ShareToInboxSheet /> : null}
      </Suspense>
    </div>
  );
}

export default HomeScreen;

function MasonryCell(props: { post: Post; fallbackHeight: number }) {
  return useSpicyPostLocked(props.post) ? <SpicyFollowGate postId={props.post.id} presentation="feed" author={props.post.author} height={props.fallbackHeight} /> : <UnlockedMasonryCell {...props} />;
}
function UnlockedMasonryCell({
  post: rawPost,
  fallbackHeight,
}: {
  post: Post;
  fallbackHeight: number;
}) {
  const post = useLeasedPost(rawPost)!;
  const router = useRouter();
  const media = post.media?.[0];
  const isVideo = media?.type === "video";
  const isCarousel = (post.media?.length ?? 0) > 1;
  const isText =
    post.kind === "text" || (post.textSlides?.length ?? 0) > 0;
  const cover = coverFor(post);
  const motionUrl = media ? resolveWebPostMedia(media).videoUrl : undefined;
  // Live Photos sit still with a LIVE badge and move on hover or press-and-hold,
  // as on iOS. Videos and animated videos auto-play (muted loop), like mobile.
  const isLivePhoto = !!media && isWebLivePhoto(media);
  const liveVideoUrl = isLivePhoto ? undefined : motionUrl;
  const playback = useFeedVideo(liveVideoUrl);
  const live = useLivePhoto(isLivePhoto && cover ? motionUrl : undefined);
  const {
    likes,
    hasLiked,
    toggle: toggleLike,
    isPending: isLikePending,
  } = usePostLikeState(post.id, post.likes || 0, post.viewerHasLiked || false);
  const bookmarkedPosts = useBookmarkStore((s) => s.bookmarkedPosts);
  const isBookmarked = bookmarkedPosts.includes(post.id);
  const toggleBookmark = useToggleBookmark();
  const { open: openLikes, prefetch: prefetchLikes } = useLikesSheet();
  const openShare = useWebPostShareStore((s) => s.open);

  // Text posts mirror the mobile TextPostSurface: themed gradient + the
  // resolved preview text (from textSlides, caption fallback).
  const textPreview = isText
    ? resolveTextPostPresentation(post.textSlides, post.caption).previewText
    : "";
  const igdbGame = useMemo(() => deriveIgdbGameCardData(post), [post]);
  const igdbHeight = igdbGame ? IGDB_COMPACT_CARD_HEIGHT : 0;
  const mediaHeight = Math.max(1, fallbackHeight - igdbHeight);

  return (
    // The tile is a wrapper with two siblings: the link (the post) and the
    // actions layer (Like, Bookmark). The buttons used to sit INSIDE the link.
    // nextjs-toploader starts its bar on any document click whose target has an
    // `<a href>` ancestor and ignores defaultPrevented, and Next's App Router
    // roots React at `document`, so stopPropagation in the button could not
    // stop it: liking a post started a navigation progress bar. A button inside
    // a link is also invalid interactive nesting. Keep controls OUT of the link;
    // no-control-inside-link.test.ts enforces it.
    <div
      {...(isLivePhoto ? live.containerProps : null)}
      className="group relative overflow-hidden rounded-2xl bg-white/5"
      style={{ height: fallbackHeight }}
    >
      {/* A post tile goes somewhere, so it is a link. It was `role="button"` with
          no tabIndex and no key handler: focusable by nothing, operable by
          nothing, and announced as a button it could never be. */}
      <CardLink
        href={`/feed/post/${post.id}`}
        ariaLabel={post.caption || "Open post"}
        className="block cursor-pointer rounded-2xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#3FDCFF]"
      >
        {isText ? (
          // Real shared surface (gradient + DVNT badge + glow + subtitle) so web
          // text posts match mobile exactly — was a bare gradient div before.
          <TextPostSurface
            text={textPreview || post.caption || ""}
            theme={post.textTheme}
            variant="grid"
            style={{ minHeight: mediaHeight, height: mediaHeight }}
          />
        ) : isLivePhoto && cover ? (
          <LivePhotoMedia live={live}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cover}
              alt={post.caption ?? ""}
              loading="lazy"
              draggable={false}
              className="block w-full object-cover"
              style={{ height: mediaHeight }}
            />
          </LivePhotoMedia>
        ) : liveVideoUrl ? (
          // Video / animated video — auto-playing muted loop.
          <video
            ref={playback.ref}
            data-feed-motion
            src={liveVideoUrl}
            preload="metadata"
            poster={cover || undefined}
            muted={playback.muted}
            loop
            playsInline
            className="block w-full object-cover"
            style={{ height: mediaHeight }}
          />
        ) : cover ? (
          // Rendered at the height the packer RESERVED, not the image's natural
          // one. `h-auto` let every photo flow to its true aspect while the
          // packer placed it using a hash heuristic (estimateRatio), so the
          // column heights it computed were fiction and the DOM's were real. A
          // card spanning two columns is positioned from that arithmetic, so it
          // landed on top of a post. The staggered rhythm is unchanged — it comes
          // from the same heuristic either way, and it is what mobile uses too.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={cover}
            alt={post.caption ?? ""}
            loading="lazy"
            className="block w-full object-cover"
            style={{ height: mediaHeight }}
          />
        ) : (
          <div style={{ height: mediaHeight }} className="bg-white/6" />
        )}

        {/* Top-right media indicator — Play for video, Grid for multi-image. */}
        {isVideo || isCarousel ? (
          <span className="absolute top-2 right-2 w-6 h-6 rounded-lg bg-black/50 flex items-center justify-center backdrop-blur-sm">
            {isVideo ? (
              <Play size={12} color="#fff" fill="#fff" />
            ) : (
              <Grid3x3 size={12} color="#fff" />
            )}
          </span>
        ) : null}
      </CardLink>

      {isLivePhoto && cover ? <LivePhotoBadge live={live} className="absolute top-1 left-1" /> : null}

      {liveVideoUrl && (isVideo || playback.blocked) ? (
        <div className="absolute top-2 left-2 flex gap-2">
          {playback.blocked ? (
            <button type="button" onClick={playback.play} className="min-h-11 rounded-lg bg-black/70 px-3 text-white" aria-label="Play video">Play</button>
          ) : null}
          {isVideo ? (
            <button type="button" onClick={playback.toggleSound} className="min-h-11 rounded-lg bg-black/70 px-3 text-white" aria-label={playback.muted ? "Unmute video" : "Mute video"} aria-pressed={!playback.muted}>
              {playback.muted ? "Sound on" : "Mute"}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Actions layer: a sibling of the link, laid over its bottom edge.
          Counts and actions stay visible on touch and desktop. The layer itself ignores
          the pointer so a click on the gradient or the timestamp still opens
          the post; only the buttons take clicks. */}
      <div
        className="absolute inset-x-0 bottom-0 pointer-events-none"
        style={{ bottom: igdbHeight }}
      >
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-black/70 to-transparent"
        />
        <div className="relative px-2"><MemberDistanceBadge username={post.author?.username} /></div>
        <div className="relative flex flex-wrap items-center justify-between gap-x-1 px-1">
          <PostEngagementCounts
            compact
            likes={likes}
            hasLiked={hasLiked}
            comments={getPostCommentCount(post.comments)}
            onLike={toggleLike}
            disabled={isLikePending}
            onViewLikes={() => openLikes(post.id)}
            onPrefetchLikes={() => prefetchLikes(post.id)}
            onComments={() => router.push(`/feed/post/${post.id}#comments`)}
          />
          <button type="button" onClick={() => openShare(sharedPostContext(post))} aria-label="Reshare post" className="pointer-events-auto flex min-h-11 min-w-6 items-center justify-center rounded-lg text-white focus-visible:outline-2 focus-visible:outline-[#3FDCFF]">
            <Send size={14} />
          </button>
          <button
            type="button"
            onClick={() =>
              toggleBookmark.mutate({ postId: post.id, isBookmarked })
            }
            className="pointer-events-auto flex min-h-11 min-w-6 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-[#3FDCFF]"
            aria-label="Bookmark"
            aria-pressed={isBookmarked}
          >
            <Bookmark
              size={14}
              color={isBookmarked ? "#3FDCFF" : "#fff"}
              fill={isBookmarked ? "#3FDCFF" : "transparent"}
            />
          </button>
          <span className="absolute bottom-11 right-2 text-white/85 text-[11px]">
            {post.timeAgo || ""}
          </span>
        </div>
      </div>

      {igdbGame ? (
        <div
          className="absolute inset-x-0 bottom-0"
          style={{ height: igdbHeight }}
        >
          <IgdbGameCard game={igdbGame} variant="compact" />
        </div>
      ) : null}
    </div>
  );
}

/* The tile shows the STORY'S media (first frame), not the avatar —
   thumbnail if present, else the image URL, else a first-frame
   <video> for videos; avatar only as a last-resort fallback. A
   small avatar sits in the corner for identity. */
function StoryTileMedia({ s }: { s: any }) {
  const first = (s.items ?? [])[0] as any;
  const img =
    first?.thumbnail || (first && first.type !== "video" ? first.url : null);
  return (
    <span className="relative block w-full h-full rounded-lg overflow-hidden bg-white/10">
      {img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={img} alt={s.username} className="w-full h-full object-cover" />
      ) : first?.type === "video" && first.url ? (
        <video
          src={`${first.url}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          className="w-full h-full object-cover"
        />
      ) : first?.sharedSource ? (
        <span className="flex h-full flex-col justify-center bg-gradient-to-br from-[#1A0A2E] via-[#8A40CF] to-[#34A2DF] p-2 text-white">
          <span className="line-clamp-4 text-[10px] font-semibold">{first.sharedSource.title || first.sharedSource.caption || "Shared post"}</span>
          <span className="mt-2 text-[8px] font-bold tracking-widest">DVNT</span>
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={s.avatar}
          alt={s.username}
          className="w-full h-full object-cover"
        />
      )}
      {s.avatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={s.avatar}
          alt=""
          className="absolute bottom-1 left-1 w-5 h-5 rounded-md object-cover border border-white/80"
        />
      ) : null}
    </span>
  );
}

function StoriesRow() {
  const router = useRouter();
  const { data: stories } = useStories();
  const openAt = useStoryViewerStore((st) => st.openAt);
  // Your own story renders as a ring too (parity with mobile stories-bar);
  // the + badge on it (or the bare tile when you have none) opens create.
  const mine = (stories ?? []).find((s) => s.isYou);
  const others = (stories ?? []).filter((s) => !s.isYou);
  // Pre-build the viewer groups (only those with playable segments).
  const groups = [...(mine ? [mine] : []), ...others]
    .map(toStoryViewerGroup)
    .filter((g) => g.segments.length > 0);
  const openStory = (storyId: string) => {
    const idx = groups.findIndex((g) => g.id === String(storyId));
    if (idx >= 0) openAt(groups, idx);
  };
  const myGroup = mine
    ? groups.find((g) => g.id === String(mine.id))
    : undefined;

  return (
    <nav
      className="flex gap-3 overflow-x-auto px-3 py-3 no-scrollbar"
      aria-label="Stories"
    >
      <div className="relative flex flex-col items-center gap-1.5 shrink-0 w-[74px]">
        {mine && myGroup ? (
          <>
            <button
              onClick={() => openStory(String(mine.id))}
              className="w-full"
              aria-label="View your story"
            >
              <span
                className={`block w-[74px] h-[104px] rounded-xl p-[2px] ${
                  mine.isViewed
                    ? "bg-white/15"
                    : "bg-linear-to-tr from-[#3FDCFF] to-[#8A40CF]"
                }`}
              >
                <StoryTileMedia s={mine} />
              </span>
            </button>
            <button
              onClick={() => router.push("/feed/story/create")}
              aria-label="Add to your story"
              className="absolute bottom-[26px] right-0 w-[26px] h-[26px] rounded-lg bg-[#3FDCFF] border-2 border-black flex items-center justify-center"
            >
              <Plus size={15} color="#0c0a09" strokeWidth={3} />
            </button>
          </>
        ) : (
          <button
            onClick={() => router.push("/feed/story/create")}
            className="w-full"
            aria-label="Create a story"
          >
            <span className="block w-[74px] h-[104px] rounded-xl bg-white/5 border border-white/10 flex items-center justify-center">
              <span className="w-10 h-10 rounded-full bg-[#3FDCFF] flex items-center justify-center">
                <Plus size={22} color="#0c0a09" strokeWidth={3} />
              </span>
            </span>
          </button>
        )}
        <span className="text-white/70 text-[11px] truncate w-[74px] text-center">
          Your Story
        </span>
      </div>

      {others.map((s) => (
        <button
          key={s.id}
          onClick={() => openStory(String(s.id))}
          className="flex flex-col items-center gap-1.5 shrink-0 w-[74px]"
        >
          <span
            className={`w-[74px] h-[104px] rounded-xl p-[2px] ${
              s.isViewed
                ? "bg-white/15"
                : "bg-linear-to-tr from-[#3FDCFF] to-[#8A40CF]"
            }`}
          >
            <StoryTileMedia s={s} />
          </span>
          <span className="text-white/70 text-[11px] truncate w-[74px] text-center">
            {s.username}
          </span>
        </button>
      ))}
    </nav>
  );
}

function SpicyToggle() {
  const nsfwEnabled = useAppStore((s) => s.nsfwEnabled);
  const setNsfwEnabled = useAppStore((s) => s.setNsfwEnabled);
  const guardVerified = useVerifiedGate();
  return (
    <button
      // Verified-only: turning Spicy ON needs a verified account.
      onClick={() =>
        nsfwEnabled
          ? setNsfwEnabled(false, "feed_toggle")
          : guardVerified("spicy", () => setNsfwEnabled(true, "feed_toggle"))
      }
      aria-label={nsfwEnabled ? "Switch to sweet feed" : "Switch to spicy feed"}
      className="shrink-0 w-10 h-10 rounded-xl flex items-center justify-center border text-lg"
      style={{
        backgroundColor: nsfwEnabled
          ? "rgba(153,27,27,0.3)"
          : "rgba(255,255,255,0.06)",
        borderColor: nsfwEnabled
          ? "rgba(153,27,27,0.6)"
          : "rgba(255,255,255,0.12)",
      }}
    >
      {nsfwEnabled ? "😈" : "😇"}
    </button>
  );
}

function FeedSkeleton({
  columns,
  columnWidth,
}: {
  columns: number;
  columnWidth: number;
}) {
  const heights = [1.4, 1.05, 1.25, 1.55, 1.1, 1.35, 1.2, 1.5];
  return (
    <div className="flex gap-1.5 px-3 pt-1" aria-hidden>
      {Array.from({ length: columns }).map((_, col) => (
        <div
          key={col}
          className="flex flex-col gap-1.5"
          style={{ width: columnWidth }}
        >
          {heights
            .filter((_, i) => i % columns === col)
            .map((r, i) => (
              <div
                key={i}
                className="rounded-xl bg-white/[0.05]"
                style={{ height: Math.round(r * columnWidth) }}
              />
            ))}
        </div>
      ))}
    </div>
  );
}

