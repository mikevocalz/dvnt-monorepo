"use client";
import { withLeasedHandoffScan } from "@dvnt/app/lib/media/handoff-upload-lease";

/**
 * Create Post — web port of `(protected)/(tabs)/create.tsx`.
 *
 * Law 1 (data wiring is sacred): calls the EXACT portable hooks the native
 * screen calls — `useCreatePostStore` (Zustand form state), `usePublishPost`
 * (the resumable publish queue, which itself holds `useCreatePost`,
 * `useMediaUpload` and `useAuthStore`), `useUIStore`, and `useResponsiveGrid`
 * for the preview tiles. Caption, location, tags, text-slides, spicy toggle and
 * publish all flow through them.
 *
 * Law 3 (web idioms): raw semantic HTML + Tailwind className on DOM tags only,
 * NativeWind interop OFF. Media intake is a `<input type=file multiple>` (object-URL
 * previews) replacing the native picker; on publish the same `useMediaUpload` runs.
 * Camera links to /feed/camera. Avatars / media tiles are rounded SQUARES, no pills.
 */

import { clearReviewReturn, consumeReviewReturn } from "@dvnt/app/lib/auth/review-return";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";

import { PostLinkField, postLinkErrorId } from "@dvnt/app/components/post/post-link-field.web";
import { parsePostLink } from "@dvnt/app/lib/posts/post-link";
import { getCaptionMetrics, validatePostCaption, MAX_CAPTION_LENGTH, MAX_CAPTION_RAW_LENGTH } from "@dvnt/app/lib/posts/post-caption";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useRef } from "react";
import { useRouter } from "solito/navigation";
import {
  Hash,
  X,
  MapPin,
  Trash2,
  Plus,
  Type as TypeIcon,
  Image as ImageIcon,
  CalendarPlus,
  Crop,
} from "lucide-react";
import { useCreatePostStore } from "@dvnt/app/lib/stores/create-post-store";
import { useVerifiedGate } from "@dvnt/app/lib/hooks/use-verified-gate";
import { usePublishPost } from "@dvnt/app/lib/hooks/use-publish-post";
import { postPublishQueue } from "@dvnt/app/lib/posts/publish-queue";
import { fetchNewMemberProgress } from "@dvnt/app/lib/profile/new-member-progress";
import { assertFirstPostPublishable } from "@dvnt/app/lib/posts/first-post-event";
import { useFirstPostOfferStore } from "@dvnt/app/lib/stores/first-post-offer-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import {
  TEXT_POST_MAX_LENGTH,
  TEXT_POST_MAX_SLIDES,
} from "@dvnt/app/lib/posts/text-post";
import type { MediaAsset } from "@dvnt/app/lib/hooks/use-media-picker";
import { canCropMedia } from "@dvnt/app/lib/media/live-photo-original";
import { useCameraResultStore } from "@dvnt/app/lib/stores/camera-result-store";
// Resolves to `use-responsive-grid.web.ts` (webpack `.web.ts` extension order):
// a `resize` listener instead of react-native's `useWindowDimensions`, feeding
// the same `resolveResponsiveGrid` the native composer calls.
import { useResponsiveGrid } from "@dvnt/app/lib/hooks/use-responsive-grid";
import { useCreatePostUIStore } from "./create-post-ui-store";

import { NativeLivePhotoHandoff } from "./native-live-photo-handoff.web";
import { BrowserMediaPicker } from "./browser-media-picker.web";
import { captureBrowserMediaReplacement, releaseUnselectedBrowserMedia } from "./browser-media-intake";
import {
  MAX_BROWSER_POST_MEDIA,
} from "./browser-live-photo-import";

import { reviewFingerprint, type NudityReview } from "./nudity-review-policy";
import { runNudityReviewTask } from "./nudity-review-task";
import { NudityReviewDialog } from "./nudity-review-dialog.web";

const MAX_PHOTOS = MAX_BROWSER_POST_MEDIA;
const MAX_ANIMATED_VIDEO_DURATION = 15; // seconds

// Same three numbers `(tabs)/create.tsx` passes, so a tablet browser and a
// tablet lay the preview tiles out identically. `maxContainerWidth` is the
// composer's own `max-w-2xl` (Tailwind 2xl = 42rem) — without it the grid would
// size tiles for the whole monitor while they sit in a 672px column.
const MIN_MEDIA_PREVIEW = 150;
const MEDIA_GRID_GAP = 16;
const COMPOSER_MAX_WIDTH = 672;

const inputCls =
  "w-full h-11 px-3 rounded-xl bg-white/6 border border-white/10 text-[15px] text-white placeholder:text-white/35 outline-none focus:border-cyan-500/60";

const CreatePostLocation = dynamic(
  () => import("./create-post-location.web").then((m) => m.CreatePostLocation),
  {
    ssr: false,
    loading: () => <div className="mt-3 h-11 rounded-xl border border-white/10 bg-white/6" />,
  },
);

export function CreatePostScreen() {
  const router = useRouter();
  const linkFieldId = useId();
  const handoffPendingRef = useRef(false);
  const handoffPending = useCreatePostUIStore((s) => s.handoffPending);
  const onHandoffPendingChange = useCallback((pending: boolean) => {
    handoffPendingRef.current = pending; useCreatePostUIStore.getState().setHandoffPending(pending);
  }, []);
  const pendingMediaRef = useRef(false);
  const pendingMedia = useCreatePostUIStore((s) => s.pendingMedia);
  const onPendingMediaChange = useCallback((pending: boolean) => {
    pendingMediaRef.current = pending;
    useCreatePostUIStore.getState().setPendingMedia(pending);
  }, []);
  const mounted = useRef(true);
  const filePickVersion = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; filePickVersion.current += 1; useCreatePostUIStore.getState().resetScreen(); };
  }, []);

  // Preview tiles scale with the window instead of being frozen at two across —
  // the same call the native composer makes, so the two surfaces show the same
  // number of tiles at the same width.
  const { columns: mediaColumns } = useResponsiveGrid({
    minCellWidth: MIN_MEDIA_PREVIEW,
    gap: MEDIA_GRID_GAP,
    horizontalPadding: 48,
    maxColumns: 4,
    maxContainerWidth: COMPOSER_MAX_WIDTH,
  });

  const {
    selectedMedia,
    setSelectedMedia,
    caption,
    setCaption,
    linkUrl,
    setLinkUrl,
    linkUrlChecked,
    setLinkUrlChecked,
    textSlides,
    activeTextSlideIndex,
    setActiveTextSlideIndex,
    updateTextSlide,
    addTextSlide,
    removeTextSlide,
    isNSFW,
    setIsNSFW,
    tags,
    addTag,
    removeTag,
    postKind,
    setPostKind,
    reset,
  } = useCreatePostStore();

  const ui = useCreatePostUIStore();
  const showToast = useUIStore((s) => s.showToast);
  const publishPost = usePublishPost();
  const guardVerified = useVerifiedGate();
  const submittingRef = useRef(false);
  const scanAbort = useRef<AbortController | null>(null);
  const nudityReview = useCreatePostUIStore((s) => s.nudityReview);
  const setNudityReview = useCreatePostUIStore((s) => s.setNudityReview);
  useEffect(() => () => scanAbort.current?.abort(), []);

  // Same hand-off as native `(tabs)/create.tsx`: the /feed/camera screen writes
  // `useCameraResultStore` before routing back here; consume it into the
  // composer. Subscribing (not a one-shot mount read) covers the case where
  // this page stays mounted across the camera route hop.
  const cameraResult = useCameraResultStore((s) => s.result);
  useEffect(() => {
    if (!cameraResult) return;
    const media: MediaAsset = {
      id: `cam-${Date.now()}`,
      uri: cameraResult.uri,
      type: cameraResult.type,
      kind: cameraResult.type === "video" ? "video" : "image",
      width: cameraResult.width,
      height: cameraResult.height,
      duration: cameraResult.duration,
    };
    const current = useCreatePostStore.getState().selectedMedia;
    if (current.length < MAX_PHOTOS) {
      setSelectedMedia([...current, media]);
    } else {
      showToast("warning", "Photo limit", `Maximum ${MAX_PHOTOS} photos per post.`);
    }
    useCameraResultStore.getState().clear();
  }, [cameraResult, setSelectedMedia, showToast]);

  const isTextPost = postKind === "text";
  const captionMetrics = getCaptionMetrics(caption);
  const captionValidation = validatePostCaption(caption);
  const activeTextSlide = textSlides[activeTextSlideIndex] ?? textSlides[0];

  const areTextSlidesValid =
    textSlides.length > 0 &&
    textSlides.every(
      (slide) =>
        slide.content.trim().length > 0 &&
        slide.content.trim().length <= TEXT_POST_MAX_LENGTH,
    );
  const isLinkValid = parsePostLink(linkUrl).valid;
  const isValid = isLinkValid && (isTextPost ? areTextSlidesValid : selectedMedia.length > 0 && selectedMedia.length <= MAX_PHOTOS && captionValidation.valid);
  const busy = ui.isSubmitLocked;
  // An invalid link stays hidden until the field loses focus, so a plain
  // disabled Share would give no reason. Keep Share operable in that case:
  // pressing it shows the link error and moves focus to the field.
  const linkBlocksShare = !isLinkValid && !busy && !pendingMedia && !handoffPending;
  const shareDisabled = !linkBlocksShare && (!isValid || busy || pendingMedia || handoffPending);
  const linkErrorShown = !isLinkValid && linkUrlChecked;

  // ---- Media intake (file input → object-URL MediaAssets) ----

  const beginMediaUpdate = () => {
    const operation = filePickVersion.current;
    return captureBrowserMediaReplacement(
      useCreatePostStore.getState,
      () => mounted.current && !submittingRef.current && operation === filePickVersion.current,
    );
  };

  const handleCrop = () => {
    if (submittingRef.current || pendingMediaRef.current || handoffPendingRef.current) return;
    const draft = useCreatePostStore.getState();
    if (draft.postKind !== "media" || !draft.selectedMedia.some(canCropMedia)) return;
    // Invalidate any Share callback waiting on an account verification prompt.
    filePickVersion.current += 1;
    router.push("/feed/crop-preview");
  };

  const handleSetPostKind = (nextKind: "media" | "text") => {
    if (nextKind === postKind || submittingRef.current) return;
    filePickVersion.current += 1;
    setPostKind(nextKind);
    if (nextKind === "text") {
      if (selectedMedia.length > 0) { setSelectedMedia([]); releaseUnselectedBrowserMedia(selectedMedia, []); }
      if (isNSFW) setIsNSFW(false);
    }
  };

  const handleAddTag = () => {
    const value = ui.tagInput.trim();
    if (!value) return;
    addTag(value);
    ui.setTagInput("");
  };

  // ---- Publish (same upload + mutation path as native) ----

  const handleShare = () => {
    if (linkBlocksShare) {
      setLinkUrlChecked(true);
      document.getElementById(linkFieldId)?.focus();
      return;
    }
    handlePost();
  };

  const handlePost = () => {
    const operation = filePickVersion.current;
    guardVerified("post", () => {
      if (mounted.current && filePickVersion.current === operation) void submitPost();
    });
  };

  const submitPost = async (reviewedFingerprint?: string) => {
    if (!mounted.current || submittingRef.current) return;
    // A ref closes the same-event/verification-delay race before React rerenders.
    if (pendingMediaRef.current || handoffPendingRef.current) {
      showToast("warning", "Media is still being checked", "Wait for the selected files or motion to finish, or cancel checking before sharing.");
      return;
    }
    if (useCreatePostStore.getState().selectedMedia.length > MAX_PHOTOS) {
      showToast("warning", "Too many media items", `Pair or remove files until the post contains ${MAX_PHOTOS} items or fewer.`);
      return;
    }
    filePickVersion.current += 1;
    const submittingUserId = useAuthStore.getState().user?.id;
    const operation = filePickVersion.current;
    const stillCurrent = () => mounted.current && filePickVersion.current === operation &&
      useAuthStore.getState().user?.id === submittingUserId;
    submittingRef.current = true;
    ui.setIsSubmitLocked(true);
    try {
      const draft = useCreatePostStore.getState();
      const fingerprint = reviewFingerprint(draft);
      if (draft.postKind === "media" && !draft.isNSFW && fingerprint !== reviewedFingerprint) {
        const controller = new AbortController();
        scanAbort.current = controller;
        let result: NudityReview;
        try {
          result = await runNudityReviewTask(async (signal) => {
            const { scanPostMedia } = await import("./nudity-scan.web");
            if (signal.aborted) return { flagged: false, incomplete: true };
            return withLeasedHandoffScan(draft.selectedMedia, signal, media => scanPostMedia(media, signal));
          }, controller.signal);
        } catch { result = { flagged: false, incomplete: true }; }
        finally {
          if (scanAbort.current === controller) scanAbort.current = null;
        }
        if (!stillCurrent() || controller.signal.aborted) return;
        if (reviewFingerprint(useCreatePostStore.getState()) !== fingerprint) {
          showToast("warning", "Draft changed", "Review your changes and tap Share again.");
          return;
        }
        // Only a positive detection interrupts Share. A missing advisory result
        // leaves the user's label unchanged; all normal publish checks still run.
        if (result.flagged) {
          setNudityReview({ ...result, fingerprint });
          return;
        }
      }
      // Same publication-time visibility recheck as native.
      await assertFirstPostPublishable();
      if (!stillCurrent()) return;
      // Ordinary members keep the background publish queue. During mandatory
      // first-post onboarding, do NOT clear the draft or navigate on enqueue:
      // only a successfully persisted server post unlocks the app.
      const progress = await fetchNewMemberProgress();
      if (!stillCurrent()) return;
      const mandatoryFirstPost = progress.step === "first_post";
      if (reviewFingerprint(useCreatePostStore.getState()) !== fingerprint) {
        showToast("warning", "Draft changed", "Review your changes and tap Share again.");
        return;
      }
      const publishId = publishPost(useCreatePostStore.getState());
      if (mandatoryFirstPost) {
        await postPublishQueue.whenFinished(publishId);
        if (!stillCurrent()) return;
        const checked = await fetchNewMemberProgress();
        if (!stillCurrent()) return;
        if (checked.step !== "complete" || !checked.hasPost) {
          throw new Error("Your first post is still processing. Please retry after it finishes.");
        }
      }
      if (!stillCurrent()) return;
      useFirstPostOfferStore.getState().clearPending();
      reset();
      ui.setTagInput("");
      if (useAuthStore.getState().user?.id === submittingUserId) {
        router.replace((mandatoryFirstPost ? consumeReviewReturn(submittingUserId) : null) || "/feed");
      }
    } catch (error) {
      if (stillCurrent()) showToast("error", "Could not share", error instanceof Error ? error.message : "Please try again.");
    } finally {
      submittingRef.current = false;
      if (stillCurrent()) ui.setIsSubmitLocked(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#06070d] text-white">
      {nudityReview && <NudityReviewDialog result={nudityReview} onCancel={() => setNudityReview(null)} onContinue={(spicy) => {
        const current = useCreatePostStore.getState();
        if (reviewFingerprint(current) !== nudityReview.fingerprint) {
          setNudityReview(null);
          showToast("warning", "Draft changed", "Review your changes and tap Share again.");
          return;
        }
        if (spicy) setIsNSFW(true);
        const reviewed = reviewFingerprint(useCreatePostStore.getState());
        setNudityReview(null);
        guardVerified("post", () => void submitPost(reviewed));
      }} />}
      {/* Header */}
      <div
        className="sticky top-0 z-20 flex items-center justify-between px-4 py-3 border-b border-white/8 bg-[#06070d]/85 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <button onClick={() => { filePickVersion.current += 1; scanAbort.current?.abort(); clearReviewReturn(); ui.setIsSubmitLocked(false); router.back(); }} className="text-white/80 active:opacity-60" aria-label="Close">
          <X size={22} />
        </button>
        <h1 className="text-[17px] font-semibold">New Post</h1>
        <span className="w-[22px]" aria-hidden="true" />
      </div>

      <div className="mx-auto w-full max-w-2xl px-4 pb-32">
        {/* Post-type switch */}
        <div className="mt-4 flex gap-1.5 sm:gap-2.5 rounded-2xl border border-white/8 bg-[#0E1320] p-1.5">
          {[
            { key: "media" as const, label: "Media", icon: ImageIcon, description: "Photos or video" },
            { key: "text" as const, label: "Text", icon: TypeIcon, description: "Text only" },
            { key: "event" as const, label: "Event", icon: CalendarPlus, description: "Party, meetup, etc." },
          ].map((option) => {
            const Icon = option.icon;
            const isActive = postKind === option.key;
            return (
              <button
                key={option.key}
                onClick={() => {
                  if (option.key === "event") {
                    // Web parity with mobile: Event tab navigates out to the
                    // dedicated events flow rather than setting postKind.
                    filePickVersion.current += 1;
                    router.push("/feed/events/create");
                    return;
                  }
                  handleSetPostKind(option.key);
                }}
                className={`flex-1 min-w-0 rounded-xl px-2 py-2.5 sm:py-3 text-left border ${
                  isActive ? "bg-cyan-500/16 border-cyan-400/40" : "border-transparent"
                }`}
              >
                <span className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <Icon size={18} className={`shrink-0 ${isActive ? "text-cyan-300" : "text-white/45"}`} />
                  <span className={`truncate text-sm sm:text-[15px] font-bold ${isActive ? "text-white" : "text-white/75"}`}>
                    {option.label}
                  </span>
                </span>
                <span
                  className={`mt-1.5 sm:mt-2 block truncate text-[11px] sm:text-xs leading-4 ${
                    isActive ? "text-white/80" : "text-white/45"
                  }`}
                >
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>

        {!isTextPost ? (
          <>
            <BrowserMediaPicker selectedMedia={selectedMedia} draftIdentity={textSlides} disabled={busy}
              beginUpdate={beginMediaUpdate} onPendingChange={onPendingMediaChange} columns={mediaColumns} />
            {selectedMedia.some(canCropMedia) ? (
              <button type="button" onClick={handleCrop} disabled={busy || pendingMedia || handoffPending}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/6 px-3 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:opacity-45">
                <Crop size={17} aria-hidden="true" />
                Edit photos
              </button>
            ) : null}
          </>
        ) : null}

        {!isTextPost && process.env.NEXT_PUBLIC_ENABLE_NATIVE_LIVE_PHOTO_HANDOFF === "true" ? (
          <NativeLivePhotoHandoff disabled={busy || pendingMedia} onPendingChange={onHandoffPendingChange} />
        ) : null}

        <CreatePostLocation />

        {/* Text-post composer */}
        {isTextPost ? (
          <div className="mt-4">
            {/* Slide tabs + add/remove */}
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[15px] font-bold text-white">
                Slide {activeTextSlideIndex + 1} of {textSlides.length}
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  onClick={() => removeTextSlide(activeTextSlideIndex)}
                  disabled={textSlides.length <= 1}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/8 bg-white/4 text-white disabled:opacity-45"
                  aria-label="Remove slide"
                >
                  <Trash2 size={16} />
                </button>
                <button
                  onClick={addTextSlide}
                  disabled={textSlides.length >= TEXT_POST_MAX_SLIDES}
                  className="flex h-10 items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/16 px-3.5 text-[13px] font-bold text-white disabled:border-white/6 disabled:bg-white/4 disabled:text-white/55"
                >
                  <Plus size={16} />
                  New Slide
                </button>
              </div>
            </div>

            <div className="mt-3 flex gap-2.5 overflow-x-auto pb-1">
              {textSlides.map((slide, index) => {
                const isActive = index === activeTextSlideIndex;
                return (
                  <button
                    key={slide.id}
                    onClick={() => setActiveTextSlideIndex(index)}
                    className={`w-[76px] shrink-0 rounded-2xl border px-2.5 py-2.5 text-left ${
                      isActive ? "border-cyan-400/40 bg-cyan-500/18" : "border-white/8 bg-white/4"
                    }`}
                  >
                    <span className={`block text-xs font-bold ${isActive ? "text-white" : "text-white/85"}`}>
                      Slide {index + 1}
                    </span>
                    <span className="mt-2 block text-[11px] leading-[15px] text-white/55 line-clamp-2">
                      {slide.content.trim() || "Empty"}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Plain editor — matches the mobile composer (white text on the dark
                screen, no themed box; DVNT branding styles the published
                card, shown in the feed/detail, not the input). */}
            <textarea
              value={activeTextSlide?.content ?? ""}
              onChange={(e) => updateTextSlide(activeTextSlideIndex, e.target.value)}
              placeholder="Speak your mind…"
              maxLength={TEXT_POST_MAX_LENGTH}
              rows={6}
              className="mt-3 w-full resize-none bg-transparent text-white text-[18px] leading-7 outline-none placeholder:text-white/45"
            />
            <p
              className="mt-2 text-right text-xs"
              style={{
                color:
                  (activeTextSlide?.content.length ?? 0) > TEXT_POST_MAX_LENGTH ? "#FB7185" : "#64748B",
              }}
            >
              {activeTextSlide?.content.length ?? 0}/{TEXT_POST_MAX_LENGTH}
            </p>
          </div>
        ) : null}

        {isTextPost ? <PostLinkField id={linkFieldId} value={linkUrl} onChange={setLinkUrl} checked={linkUrlChecked} onCheck={() => setLinkUrlChecked(true)} disabled={busy} /> : null}

        {/* Text-card tags belong directly below the text, not above the editor. */}
        {isTextPost ? (
          <div className="mt-4">
            <div className="flex items-center gap-2">
              <div className="flex flex-1 items-center gap-1.5 rounded-xl border border-white/40 bg-[#111] px-3 h-11">
                <Hash size={16} className="text-[#8A40CF]" strokeWidth={2.5} />
                <input
                  value={ui.tagInput}
                  onChange={(e) => ui.setTagInput(e.target.value.replace(/\s/g, ""))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder="Add tag"
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="flex-1 bg-transparent text-[15px] text-white placeholder:text-white/40 outline-none"
                />
              </div>
              <button
                onClick={handleAddTag}
                className={`h-11 rounded-xl px-4 text-sm font-semibold text-white ${
                  ui.tagInput.trim() ? "bg-[#8A40CF]" : "bg-white/15"
                }`}
              >
                Add
              </button>
            </div>
            {tags.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    onClick={() => removeTag(tag)}
                    className="flex items-center gap-1 rounded-lg border border-[#8A40CF]/25 bg-[#8A40CF]/12 px-2.5 py-1.5"
                  >
                    <Hash size={11} className="text-[#8A40CF]" strokeWidth={2.5} />
                    <span className="text-[13px] font-semibold text-[#8A40CF]">{tag}</span>
                    <X size={12} className="text-[#8A40CF]" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Spicy / Sweet toggle (media posts with media) */}
        {!isTextPost && selectedMedia.length > 0 ? (
          <div
            className={`mt-4 flex items-center justify-between rounded-xl border px-4 py-3 ${
              isNSFW ? "border-red-500/30 bg-red-500/10" : "border-white/15 bg-transparent"
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="text-xl">{isNSFW ? "😈" : "😇"}</span>
              <div>
                <p className={`text-[15px] font-semibold ${isNSFW ? "text-red-500" : "text-white"}`}>
                  {isNSFW ? "Spicy" : "Sweet"}
                </p>
                <p className="text-xs text-white/45">
                  {isNSFW ? "Mature content warning" : "All audiences"}
                </p>
              </div>
            </div>
            <button
              role="switch"
              aria-checked={isNSFW}
              onClick={() => setIsNSFW(!isNSFW)}
              className={`relative h-7 w-12 rounded-full transition-colors ${
                isNSFW ? "bg-red-500" : "bg-white/20"
              }`}
            >
              <span
                className={`absolute top-0.5 h-6 w-6 rounded-full bg-white transition-transform ${
                  isNSFW ? "translate-x-5" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
        ) : null}

        {/* Caption — media posts */}
        {!isTextPost ? (
          <div className="mt-4">
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Caption (optional). Add #hashtags here"
              maxLength={MAX_CAPTION_RAW_LENGTH}
              rows={3}
              className="w-full resize-none rounded-xl border border-white/40 bg-white/6 px-3 py-2.5 text-[16px] text-white placeholder:text-white/35 outline-none focus:border-cyan-400"
            />
            <p className="mt-1.5 text-xs text-white/40">Hashtags don’t count toward your caption limit.</p>
            <p className="mt-1.5 text-right text-xs text-white/40">{captionMetrics.characterCount}/{MAX_CAPTION_LENGTH}</p>
            {!captionValidation.valid ? <p role="alert" className="mt-1 text-xs text-red-400">{captionValidation.error}</p> : null}
          </div>
        ) : null}
        {!isTextPost ? <PostLinkField id={linkFieldId} value={linkUrl} onChange={setLinkUrl} checked={linkUrlChecked} onCheck={() => setLinkUrlChecked(true)} disabled={busy} /> : null}

        {/* Publish after reviewing the draft, without returning to the header.
            Bottom content padding keeps this above the mobile navigation. */}
        <div className="mt-6" data-testid="composer-publish-footer">
          <button
            type="button"
            onClick={handleShare}
            disabled={shareDisabled}
            aria-disabled={linkBlocksShare ? true : undefined}
            aria-describedby={linkErrorShown ? postLinkErrorId(linkFieldId) : undefined}
            className="min-h-12 w-full rounded-xl px-4 py-3 text-[16px] font-bold bg-cyan-500 text-white disabled:bg-white/8 disabled:text-white/30 aria-disabled:bg-white/8 aria-disabled:text-white/30"
          >
            {busy ? "Posting…" : "Share"}
          </button>
        </div>
      </div>

    </div>
  );
}
