"use client";
import { usePostMediaLease } from "@dvnt/app/lib/media/use-post-media-lease";
import "@dvnt/app/lib/posts/revoke-post-overlays";

import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { X, ChevronLeft, ChevronRight, Volume2, VolumeX } from "lucide-react";
import { useLightboxStore } from "@dvnt/app/lib/stores/lightbox-store";
import { LivePhotoBadge, LivePhotoMedia, useLivePhoto } from "./feed/live-photo-player.web";
import { useFeedVideo } from "./feed/use-feed-video.web";
import { isWebLivePhoto, resolveWebPostMedia } from "./feed/web-post-media";
import { semantic } from "@dvnt/app/lib/theme";

const subscribeToMount = () => () => {};
const clientMounted = () => true;
const serverMounted = () => false;

/**
 * Fullscreen media lightbox (web). Mount once per screen; it reads the shared
 * lightbox store. Esc / arrow keys, click-away, prev/next, video with controls.
 *
 * Portaled to <body> (like the story viewer overlay) so the `fixed inset-0`
 * cover escapes the app shell's stacking context — the shell uses
 * backdrop-filter / transforms, which would otherwise make `fixed` resolve
 * against the shell column instead of the viewport and stop the viewer from
 * covering the whole screen.
 */
export function Lightbox() {
  const open = useLightboxStore((s) => s.open);
  const snapshotItems = useLightboxStore((s) => s.items);
  const leasedItems = usePostMediaLease(snapshotItems[0]?.postId, snapshotItems);
  const items = snapshotItems[0]?.postId
    ? snapshotItems.flatMap(item => leasedItems.filter(fresh => fresh.order === item.order && fresh.type === item.type))
    : snapshotItems;
  const index = useLightboxStore((s) => s.index);
  const close = useLightboxStore((s) => s.close);
  const next = useLightboxStore((s) => s.next);
  const prev = useLightboxStore((s) => s.prev);

  // Portal target only exists on the client; gate the portal until mounted.
  const mounted = useSyncExternalStore(subscribeToMount, clientMounted, serverMounted);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") close();
      else if (ev.key === "ArrowRight") next();
      else if (ev.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, close, next, prev]);

  if (!mounted || !open || items.length === 0) return null;
  const item = items[Math.min(index, items.length - 1)];
  if (!item) return null;
  const { videoUrl, posterUrl } = resolveWebPostMedia({ ...item, thumbnail: (item as any).thumbnail ?? item.poster });
  const multi = items.length > 1;
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  // Portal to <body> so the overlay sits above the entire app and the
  // full-screen cover is measured against the viewport, not the app shell.
  return createPortal(
    <div
      className="fixed inset-0 z-[2000] bg-black flex items-center justify-center"
      onClick={close}
      role="dialog"
      aria-modal="true"
    >
      {/* Liquid glass close button — mirrors the story viewer overlay. */}
      <button
        onClick={(e) => {
          stop(e);
          close();
        }}
        aria-label="Close"
        className="absolute right-4 z-10 w-11 h-11 rounded-xl flex items-center justify-center active:scale-95 border border-white/20"
        style={{
          top: "calc(env(safe-area-inset-top) + 14px)",
          background: "rgba(255,255,255,0.12)",
          backdropFilter: "saturate(160%) blur(18px)",
          WebkitBackdropFilter: "saturate(160%) blur(18px)",
        }}
      >
        <X size={20} color={semantic.text} />
      </button>
      {multi ? (
        <span
          className="absolute left-1/2 -translate-x-1/2 text-white/80 text-sm font-medium"
          style={{ top: "calc(env(safe-area-inset-top) + 22px)" }}
        >
          {index + 1} / {items.length}
        </span>
      ) : null}

      {videoUrl && isWebLivePhoto(item) ? (
        <LightboxLivePhoto key={videoUrl} still={posterUrl || item.url} motion={videoUrl} />
      ) : videoUrl ? (
        <LightboxVideo key={videoUrl} source={videoUrl} poster={posterUrl} loop={item.type === "livePhoto" || item.type === "animated_video"} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.url}
          alt=""
          onClick={stop}
          className="w-screen h-dvh object-contain"
        />
      )}

      {multi ? (
        <>
          <button
            onClick={(e) => {
              stop(e);
              prev();
            }}
            disabled={index === 0}
            aria-label="Previous"
            className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center disabled:opacity-30"
          >
            <ChevronLeft size={24} color={semantic.text} />
          </button>
          <button
            onClick={(e) => {
              stop(e);
              next();
            }}
            disabled={index === items.length - 1}
            aria-label="Next"
            className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center disabled:opacity-30"
          >
            <ChevronRight size={24} color={semantic.text} />
          </button>
        </>
      ) : null}
    </div>,
    document.body,
  );
}

function LightboxVideo({ source, poster, loop }: { source: string; poster?: string; loop: boolean }) {
  // This is the foreground player; opening it suspends the feed/carousel below.
  const { ref, muted, toggleSound } = useFeedVideo(source, { pauseForLightbox: false });
  return (
    <>
      {/* Mobile browsers can place native sound controls at the video's top
          edge. Keep the entire media/control surface below our close toolbar,
          and provide a separate 44px sound target beside (never over) Close. */}
      <button
        type="button"
        aria-label={muted ? "Unmute video" : "Mute video"}
        onClick={(event) => { event.stopPropagation(); toggleSound(); }}
        className="absolute right-[72px] z-10 w-11 h-11 rounded-xl border border-white/20 bg-white/10 flex items-center justify-center"
        style={{ top: "calc(env(safe-area-inset-top) + 14px)" }}
      >
        {muted ? <VolumeX size={20} color={semantic.text} /> : <Volume2 size={20} color={semantic.text} />}
      </button>
      <div className="w-screen h-dvh flex items-center justify-center" style={{
        paddingTop: "calc(env(safe-area-inset-top) + 72px)",
        paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)",
      }}>
        <video
          ref={ref}
          src={source}
          poster={poster}
          controls
          muted={muted}
          loop={loop}
          playsInline
          onClick={(e) => e.stopPropagation()}
          className="max-w-[100vw] bg-black"
          style={{ maxHeight: "calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 84px)" }}
        />
      </div>
    </>
  );
}

function LightboxLivePhoto({ still, motion }: { still: string; motion: string }) {
  // This is the foreground player: the open lightbox must not pause it.
  const live = useLivePhoto(motion, { pauseForLightbox: false });
  return (
    <div
      {...live.containerProps}
      onClick={(e) => e.stopPropagation()}
      className="relative"
    >
      <LivePhotoMedia live={live} fit="contain">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={still} alt="" className="block max-w-[100vw] max-h-dvh object-contain" />
      </LivePhotoMedia>
      <LivePhotoBadge live={live} className="absolute top-2 left-2" />
    </div>
  );
}
