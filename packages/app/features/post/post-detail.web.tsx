import { PostLink } from "@dvnt/app/components/post/post-link.web";
import { useLeasedPost } from "@dvnt/app/lib/media/use-post-media-lease";
import { SpicyFollowGate } from "@dvnt/app/components/feed/spicy-follow-gate";
import { useSpicyPostLocked } from "@dvnt/app/components/feed/spicy-lock";
/**
 * Post detail — WEB (@dvnt/app/features/post/post-detail). Instagram-style URL
 * /feed/{username}/post/{id}; id read from Solito route params. The native post
 * screen can't run on web (native modules), so this is a focused web view over
 * the SHARED data (usePost / useComments / useCreateComment → react-query).
 * Raw semantic tags + Tailwind; threaded comments + composer (draft in Zustand).
 */
import { lazy, Suspense, useEffect } from "react";
import { useParams, useRouter } from "solito/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bookmark,
  Send,
  MoreHorizontal,
  Pencil,
  Trash2,
  Flag,
  Languages,
  ImagePlus,
} from "lucide-react";
import { UserAvatar } from "@dvnt/app/components/ui/avatar";
import { usePost, useDeletePost } from "@dvnt/app/lib/hooks/use-posts";
import { useComments } from "@dvnt/app/lib/hooks/use-comments";
import { PostEngagementCounts } from "@dvnt/ui/post-engagement-counts";
import { getPostCommentCount } from "@dvnt/app/lib/posts/engagement-counts";
import { usePostLikeState } from "@dvnt/app/lib/hooks/usePostLikeState";
import {
  useToggleBookmark,
  useBookmarks,
} from "@dvnt/app/lib/hooks/use-bookmarks";
import { usePostTags } from "@dvnt/app/lib/hooks/use-post-tags";
import { useBookmarkStore } from "@dvnt/app/lib/stores/bookmark-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useCommentDraftStore } from "@dvnt/app/lib/stores/comment-draft-store";
import { usePostTagsUIStore } from "@dvnt/app/lib/stores/post-tags-store";
import { useContentTranslation } from "@dvnt/app/lib/stores/translation-store";
import { shouldShowTranslateButton } from "@dvnt/app/lib/utils/language-detection";
import { useReportSheetStore } from "@dvnt/app/lib/stores/report-sheet-store";
import {
  usePostDetailUIStore,
  useLikesSheet,
} from "@dvnt/app/lib/stores/post-detail-ui-store";
import { WebCommentComposer } from "@dvnt/app/features/comments/comment-composer.web";
import { ThreadedComment } from "@dvnt/app/features/comments";
import { Lightbox } from "@dvnt/app/components/lightbox.web";
import { Dialog, Drawer } from "@dvnt/ui";
import { postsApi } from "@dvnt/app/lib/api/posts";
import { resolveTextPostPresentation } from "@dvnt/app/lib/posts/text-post";
import { TextPostSurface } from "./ui/TextPostSurface";
import { PostMediaCarousel } from "@dvnt/app/components/feed/post-media-carousel.web";
import { ownsContent } from "@dvnt/app/lib/profile/same-user";
import { LikesSheet } from "@dvnt/app/features/posts/likes/LikesSheet.web";
import { useWebPostShareStore } from "@dvnt/app/lib/stores/web-post-share-store";
import { sharedPostContext } from "@dvnt/app/lib/posts/share-post";
import { useSharePostToStory } from "@dvnt/app/lib/hooks/use-share-post-to-story";
import { color, semantic } from "@dvnt/app/lib/theme";
const ShareToInboxSheet = lazy(() => import("@dvnt/app/components/share-to-inbox-sheet.web").then((m) => ({ default: m.ShareToInboxSheet })));


export function PostDetailScreen() {
  const params = useParams();
  const router = useRouter();
  const { data: post } = usePost(String((params as any)?.id ?? ""));
  const locked = useSpicyPostLocked(post ?? {});
  if (post && locked) return <main className="min-h-screen bg-background p-4 text-white"><button type="button" onClick={() => router.back()}>Back</button><SpicyFollowGate author={post.author} /></main>;
  return <UnlockedPostDetailScreen />;
}
function UnlockedPostDetailScreen() {
  const params = useParams();
  const router = useRouter();
  const id = String((params as any)?.id ?? "");
  const { data: rawPost, isLoading } = usePost(id);
  const post = useLeasedPost(rawPost);
  const { data: comments } = useComments(id);
  const setReplyTo = useCommentDraftStore((s) => s.setReplyTo);
  const openComposer = useCommentDraftStore((s) => s.openComposer);
  const currentUser = useAuthStore((s) => s.user);
  const openShare = useWebPostShareStore((s) => s.open);
  const closeShare = useWebPostShareStore((s) => s.close);
  const sharingPost = useWebPostShareStore((s) => s.post);
  const shareToStory = useSharePostToStory();
  // Functional like + bookmark (writes authenticate via the same-origin proxy).
  const {
    likes,
    hasLiked,
    toggle: toggleLike,
    isPending: isLikePending,
  } = usePostLikeState(id, post?.likes || 0, post?.viewerHasLiked || false);
  // Server is the source of truth for is-bookmarked (same hook native uses);
  // the Zustand store mirrors it for instant optimistic flips.
  const { data: bookmarkedPostIds = [] } = useBookmarks();
  const bookmarkedPosts = useBookmarkStore((s) => s.bookmarkedPosts);
  const isBookmarked =
    bookmarkedPostIds.includes(id) || bookmarkedPosts.includes(id);
  const toggleBookmark = useToggleBookmark();
  const deletePost = useDeletePost();

  // ⋯ overflow menu + delete-confirm dialog (Zustand, not useState).
  const showMenu = usePostDetailUIStore((s) => s.showMenu);
  const setShowMenu = usePostDetailUIStore((s) => s.setShowMenu);
  const showDeleteConfirm = usePostDetailUIStore((s) => s.showDeleteConfirm);
  const setShowDeleteConfirm = usePostDetailUIStore(
    (s) => s.setShowDeleteConfirm,
  );
  const isDeleting = usePostDetailUIStore((s) => s.isDeleting);
  const setIsDeleting = usePostDetailUIStore((s) => s.setIsDeleting);
  const resetPostDetailUI = usePostDetailUIStore((s) => s.reset);
  const openReportSheet = useReportSheetStore((s) => s.openReportSheet);

  // Tagged-people (Instagram-style tap-to-reveal), same hook/store as native.
  const { data: postTags = [] } = usePostTags(id);
  const tagsVisible = usePostTagsUIStore((s) => s.visibleTags[id] ?? false);
  const toggleTags = usePostTagsUIStore((s) => s.toggleTags);

  // Who-liked sheet (web mirror of native LikesSheetController).
  const {
    open: openLikesSheet,
    close: closeLikesSheet,
    prefetch: prefetchLikesSheet,
    activePostId: likesSheetPostId,
  } = useLikesSheet();

  // Caption translation toggle — same hook + store as native.
  const captionText = post?.caption ?? "";
  const {
    displayText: translatedCaption,
    isTranslated: isCaptionTranslated,
    translate: translateCaption,
    showOriginal: showOriginalCaption,
  } = useContentTranslation(`post-detail-${id}-caption`, captionText, "en");

  // Text-post slides: native hydrates the full slide set via this query key
  // when the post is a text post (the list payload only carries a preview).
  const isTextPost =
    post?.kind === "text" || (post?.textSlides?.length ?? 0) > 0;
  const { data: hydratedTextPost } = useQuery({
    queryKey: ["postDetailTextSlides", id],
    queryFn: () => postsApi.getPostById(id),
    enabled: !!id && isTextPost,
    staleTime: 60_000,
    gcTime: 10 * 60 * 1000,
  });

  // Clear transient menu/dialog/sheet flags when leaving the screen.
  useEffect(() => () => { resetPostDetailUI(); closeShare(); }, [id, resetPostDetailUI, closeShare]);

  // By id, not username. This compared handles, so the moment a member renamed
  // themselves the cached post still carried the old one, the comparison
  // failed, and Delete vanished from their own post.
  const isOwner = ownsContent(currentUser, post);

  const handleDelete = () => {
    if (!id || isDeleting) return;
    setIsDeleting(true);
    deletePost.mutate(id, {
      onSuccess: () => {
        setIsDeleting(false);
        setShowDeleteConfirm(false);
        setShowMenu(false);
        router.back();
      },
      onError: () => {
        setIsDeleting(false);
      },
    });
  };

  const handleTranslateCaption = () => {
    if (isCaptionTranslated) {
      showOriginalCaption();
    } else {
      void translateCaption();
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-[100dvh] bg-ink-deep flex items-center justify-center">
        <span className="text-white/50">Loading…</span>
      </div>
    );
  }
  if (!post) {
    return (
      <div className="min-h-[100dvh] bg-ink-deep flex items-center justify-center">
        <span className="text-white/50">Post not found</span>
      </div>
    );
  }

  const media = post.media ?? [];
  const isText = isTextPost;
  // Prefer the fully-hydrated slides over the list preview when available.
  const textPresentation = resolveTextPostPresentation(
    hydratedTextPost?.textSlides ?? post.textSlides,
    hydratedTextPost?.caption ?? post.caption,
  );
  const commentCount = getPostCommentCount(post.comments);
  const metaLine =
    (post.timeAgo ?? "") + (post.location ? ` · ${post.location}` : "");

  return (
    <main className="min-h-[100dvh] bg-ink-deep text-white">
      <div className="mx-auto max-w-[600px]">
        {/* Header: avatar + username, with time · location underneath. */}
        <header className="flex items-center gap-3 px-4 h-16">
          <button onClick={() => router.back()} aria-label="Back">
            <ArrowLeft size={22} color={color.text} />
          </button>
          <button
            onClick={() => router.push(`/feed/${post.author.username}`)}
            className="flex items-center gap-3 text-left"
            aria-label={`View @${post.author.username}'s profile`}
          >
            {/* Shared Avatar: same roundedSquare shape the comment rows use. */}
            <UserAvatar
              uri={post.author.avatar}
              username={post.author.username}
              size={40}
            />
            <div className="flex flex-col leading-tight">
              <span className="font-bold text-[15px]">
                @{post.author.username}
                {post.author.verified ? " ✓" : ""}
              </span>
              {metaLine ? (
                <span className="text-white/45 text-xs">{metaLine}</span>
              ) : null}
            </div>
          </button>
          {/* ⋯ overflow menu — opens the action Drawer. */}
          <button
            onClick={() => setShowMenu(true)}
            className="ml-auto p-2 -mr-2"
            aria-label="More options"
          >
            <MoreHorizontal size={22} color={color.text} />
          </button>
        </header>

        {isText ? (
          // Shared surface so the detail view matches mobile (DVNT badge, glow,
          // subtitle, exact gradient) — was a bare gradient div.
          <div className="px-3 py-2">
            <TextPostSurface
              text={textPresentation.previewText || post.caption || ""}
              theme={post.textTheme}
              variant="detail"
            />
          </div>
        ) : (
          <PostMediaCarousel key={post.id} media={media} caption={post.caption ?? ""} />
        )}

        <div className="flex items-center gap-5 px-4 py-3">
          <PostEngagementCounts
            likes={likes}
            hasLiked={hasLiked}
            comments={commentCount}
            onLike={toggleLike}
            disabled={isLikePending}
            onViewLikes={() => openLikesSheet(id)}
            onPrefetchLikes={() => prefetchLikesSheet(id)}
            onComments={() => openComposer()}
          />
          <button type="button" onClick={() => openShare(sharedPostContext(post))} aria-label="Reshare post">
            <Send size={22} color={color.text} />
          </button>
          <button
            onClick={() => toggleBookmark.mutate({ postId: id, isBookmarked })}
            className="ml-auto"
            aria-label="Bookmark"
          >
            <Bookmark
              size={22}
              color={isBookmarked ? semantic.info : color.text}
              fill={isBookmarked ? semantic.info : "transparent"}
            />
          </button>
        </div>

        {post.caption ? (
          <div className="px-4 pb-3">
            <p className="text-[15px] leading-relaxed">
              <button
                onClick={() => router.push(`/feed/${post.author.username}`)}
                className="font-bold"
              >
                @{post.author.username}
              </button>{" "}
              {translatedCaption || post.caption}
            </p>
            {/* Caption translate toggle — same hook/store native uses. Only
                shown when the caption is detectably non-English, like the
                native feed (shouldShowTranslateButton gate). */}
            {captionText && shouldShowTranslateButton(captionText, "en") ? (
              <button
                onClick={handleTranslateCaption}
                className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-info"
                aria-label={
                  isCaptionTranslated ? "Show original" : "Translate caption"
                }
              >
                <Languages size={14} color={semantic.info} />
                {isCaptionTranslated ? "Show original" : "Translate"}
              </button>
            ) : null}
          </div>
        ) : null}

        {post.linkUrl && !post.isSpicyLocked ? (
          <div className="px-4 pb-2"><PostLink value={post.linkUrl} /></div>
        ) : null}

        {/* Tagged people (Instagram-style tap-to-reveal). */}
        {!isText && postTags.length > 0 ? (
          <div className="px-4 pb-3">
            <button
              onClick={() => toggleTags(id)}
              className="text-xs font-semibold text-white/60"
              aria-label="Toggle tagged people"
            >
              {tagsVisible
                ? "Hide tagged"
                : `Tagged ${postTags.length} ${postTags.length === 1 ? "person" : "people"}`}
            </button>
            {tagsVisible ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {postTags.map((tag) => (
                  <button
                    key={`${tag.taggedUserId}-${tag.mediaIndex}`}
                    onClick={() => router.push(`/feed/${tag.username}`)}
                    className="flex items-center gap-1.5 rounded-lg bg-white/8 px-2 py-1"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={tag.avatar}
                      alt=""
                      className="w-5 h-5 rounded-md object-cover bg-white/10"
                    />
                    <span className="text-xs font-medium">@{tag.username}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Threaded comments (Instagram-style). */}
        <section id="comments" className="scroll-mt-20 border-t border-white/10 pt-2 pb-3" aria-label="Comments">
          {comments && comments.length > 0 ? (
            comments.map((c) => (
              <ThreadedComment
                key={c.id}
                comment={c}
                postId={id}
                showAllReplies
                onReply={(username, commentId) =>
                  setReplyTo({ commentId, username })
                }
                onProfilePress={(username) => router.push(`/feed/${username}`)}
              />
            ))
          ) : (
            <p className="px-4 py-8 text-center text-white/40 text-sm">
              No comments yet. Be the first to comment.
            </p>
          )}
        </section>
        {/* The input is discoverable immediately; focus/keyboard stays user-initiated. */}
        <WebCommentComposer postId={id} alwaysVisible />
      </div>
      <Lightbox />

      {/* ⋯ action menu — kit Drawer (bottom sheet on web). */}
      <Drawer
        open={showMenu}
        onClose={() => setShowMenu(false)}
        side="bottom"
        title="Post options"
      >
        <div className="flex flex-col">
          <button
            onClick={() => {
              setShowMenu(false);
              void sharePostLink(id, post.caption ?? "");
            }}
            className="flex items-center gap-3 py-3 text-left text-[15px] text-white"
          >
            <Send size={18} color={color.text} /> Share
          </button>
          <button type="button" disabled={shareToStory.isPending} onClick={() => shareToStory.share(post, () => setShowMenu(false))} className="flex items-center gap-3 py-3 text-left text-[15px] text-white disabled:opacity-50">
            <ImagePlus size={18} /> {shareToStory.isPending ? "Sharing…" : "Share to Story"}
          </button>
          {isOwner ? (
            <button
              onClick={() => {
                setShowMenu(false);
                // Web routes are mounted under /feed — /edit-post/:id 404s.
                router.push(`/feed/edit-post/${id}`);
              }}
              className="flex items-center gap-3 py-3 text-left text-[15px] text-white"
            >
              <Pencil size={18} color={color.text} /> Edit
            </button>
          ) : null}
          {isOwner ? (
            <button
              onClick={() => {
                setShowMenu(false);
                setShowDeleteConfirm(true);
              }}
              className="flex items-center gap-3 py-3 text-left text-[15px] text-rose-500"
            >
              <Trash2 size={18} color="#f43f5e" /> Delete
            </button>
          ) : (
            <button
              onClick={() => {
                setShowMenu(false);
                openReportSheet({
                  entityType: "post",
                  entityId: id,
                  label: post.author?.username
                    ? `@${post.author.username}`
                    : undefined,
                });
              }}
              className="flex items-center gap-3 py-3 text-left text-[15px] text-rose-500"
            >
              <Flag size={18} color="#f43f5e" /> Report
            </button>
          )}
        </div>
      </Drawer>

      {/* Author-only delete confirmation — kit Dialog, real useDeletePost. */}
      <Dialog
        open={showDeleteConfirm}
        onClose={() => {
          if (!isDeleting) setShowDeleteConfirm(false);
        }}
        title="Delete post"
        footer={
          <>
            <button
              disabled={isDeleting}
              onClick={() => setShowDeleteConfirm(false)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              disabled={isDeleting}
              onClick={handleDelete}
              className="flex-1 rounded-xl bg-rose-500 py-3 font-semibold text-white disabled:opacity-50"
            >
              {isDeleting ? "Deleting…" : "Delete"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-5 text-white/60">
          Are you sure you want to delete this post? This can&apos;t be undone.
        </p>
        {deletePost.isError ? (
          <p className="mt-2 text-sm leading-5 text-rose-400">
            {(deletePost.error as Error)?.message || "Failed to delete post"} —
            try again.
          </p>
        ) : null}
      </Dialog>

      {/* Who-liked sheet — opened by tapping the like count. */}
      <LikesSheet
        postId={likesSheetPostId}
        onClose={closeLikesSheet}
        onProfilePress={(username) => router.push(`/feed/${username}`)}
      />
      {sharingPost ? <Suspense fallback={null}><ShareToInboxSheet /></Suspense> : null}
    </main>
  );
}

export default PostDetailScreen;

/**
 * Web share — native uses expo Sharing (native module). On web we use the
 * Web Share API where available, falling back to copying the post URL.
 */
async function sharePostLink(postId: string, caption: string) {
  if (typeof window === "undefined") return;
  const url = `${window.location.origin}/post/${postId}`;
  try {
    const nav = window.navigator as Navigator & {
      share?: (data: ShareData) => Promise<void>;
    };
    if (nav.share) {
      await nav.share({ title: caption || "DVNT post", url });
      return;
    }
    await nav.clipboard?.writeText(url);
  } catch {
    // user cancelled / unsupported — no-op
  }
}
