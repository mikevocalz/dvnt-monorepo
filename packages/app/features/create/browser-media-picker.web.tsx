"use client";
import { useHandoffUploadLease } from "@dvnt/app/lib/media/use-handoff-upload-lease";

import { useEffect, useEffectEvent, useRef } from "react";
import { useStore, type StoreApi } from "zustand";
import { ArrowDown, ArrowUp, ImageIcon, ImagePlus, Trash2 } from "lucide-react";
import type { MediaAsset } from "../../lib/hooks/use-media-picker";
import { videoLimitsLabel } from "../../lib/media/video-pick-policy";
import { MAX_BROWSER_POST_MEDIA } from "./browser-live-photo-import";
import {
  associateBrowserMedia,
  BROWSER_MEDIA_ACCEPT,
  MAX_BROWSER_REVIEW_FILES,
  mergeByAppleContentId,
  readBrowserMediaFiles,
  releaseUnselectedBrowserMedia,
  separateBrowserMedia,
  type BrowserPairedMedia,
} from "./browser-media-intake";
import { useBrowserMediaPickerStore } from "./stores/browser-media-picker-store";
import { createStillPreviewStore, type StillPreviewState } from "./stores/still-preview-store";

interface Props {
  selectedMedia: readonly MediaAsset[];
  draftIdentity: readonly unknown[];
  disabled: boolean;
  beginUpdate: () => (media: MediaAsset[]) => boolean;
  /** Synchronous event notification: the parent's submit guard must use a ref. */
  onPendingChange: (pending: boolean) => void;
  columns?: number;
}

const MEDIA_CHECK_TIMEOUT_MS = 30_000;

const isHeic = (mime?: string) => mime === "image/heic" || mime === "image/heif";

/**
 * Chrome and Firefox can't decode HEIC, so the card would show a broken image.
 * Decode a preview copy with libheif (loaded only when needed). The original
 * HEIC bytes are what upload; this only affects the card.
 */
function useStillPreview(src: string, mime?: string): { url: string | null; failed: boolean; onError: () => void } {
  const store = useRef<StoreApi<StillPreviewState> | null>(null);
  if (store.current === null) store.current = createStillPreviewStore();
  const decoded = useStore(store.current, (s) => s.decoded);
  const failed = useStore(store.current, (s) => s.failed);
  const needsDecode = useStore(store.current, (s) => s.needsDecode);
  const { setDecoded, setFailed, setNeedsDecode } = store.current.getState();
  useEffect(() => {
    if (!needsDecode) return;
    let cancelled = false, url: string | null = null;
    (async () => {
      try {
        const { heicTo } = await import("heic-to/next");
        const blob = await heicTo({ blob: await (await fetch(src)).blob(), type: "image/jpeg", quality: 0.7 });
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setDecoded(url);
      } catch { if (!cancelled) setFailed(true); }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [needsDecode, src]);
  return {
    url: decoded ?? (needsDecode ? null : src),
    failed,
    onError: () => (isHeic(mime) && !needsDecode ? setNeedsDecode(true) : setFailed(true)),
  };
}

function StillPreview({ src, mime, name }: { src: string; mime?: string; name: string }) {
  const preview = useStillPreview(src, mime);
  if (preview.failed) {
    return <div role="img" aria-label={name} className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#161616] px-3 text-center text-xs text-white/55">
      <ImageIcon size={28} aria-hidden />
      <span>This browser can&apos;t preview this photo. It will upload and show normally.</span>
    </div>;
  }
  if (!preview.url) return <div role="img" aria-label={name} aria-busy className="h-full w-full animate-pulse bg-[#161616]" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={preview.url} alt={name} onError={preview.onError} className="h-full w-full object-cover" />;
}

/** A Live Photo's HEIC poster has the same problem; probe it through an img. */
function LivePreview({ media, motionURI, label }: { media: MediaAsset; motionURI: string; label: string }) {
  const poster = useStillPreview(media.uri, media.mimeType);
  return <>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {poster.url && poster.url === media.uri ? <img src={media.uri} alt="" hidden onError={poster.onError} /> : null}
    <video src={motionURI} poster={poster.url ?? undefined} controls muted loop playsInline preload="metadata"
      aria-label={label} className="h-full w-full object-cover" />
  </>;
}

function MediaPreview({media,index,name}:{media:MediaAsset;index:number;name:string}) {
  const preview=useHandoffUploadLease(media);
  if(!preview)return <div role="img" aria-label="Upload preview unavailable" className="h-full w-full bg-[#161616]" />;
  const motionURI=preview.kind === "livePhoto" ? preview.pairedVideoUri : preview.type === "video" ? preview.uri : undefined;
  return preview.kind === "livePhoto" && motionURI ? <LivePreview media={preview} motionURI={motionURI} label={`Live Photo ${index+1} motion preview`} /> :
    motionURI ? <video src={motionURI} controls muted loop playsInline preload="metadata" aria-label={`Video ${index+1} motion preview`} className="h-full w-full object-cover" /> :
    <StillPreview src={preview.uri} mime={preview.mimeType} name={name} />;
}

/** One file entry for ordinary media and user-associated Live Photo originals. */
export function BrowserMediaPicker({ selectedMedia, draftIdentity, disabled, beginUpdate, onPendingChange, columns = 2 }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  const pending = useBrowserMediaPickerStore((s) => s.pending);
  const error = useBrowserMediaPickerStore((s) => s.error);
  const { setPending, setError } = useBrowserMediaPickerStore.getState();
  useEffect(() => () => useBrowserMediaPickerStore.getState().reset(), []);
  const changePending = (label: string | null) => {
    onPendingChange(label !== null);
    setPending(label);
  };
  const invalidate = () => { version.current += 1; changePending(null); };
  const expire = (operation: number, notice: string) => setTimeout(() => {
    if (operation !== version.current) return;
    invalidate();
    setError(notice);
  }, MEDIA_CHECK_TIMEOUT_MS);
  const notifyExternalPending = useEffectEvent((value: boolean) => onPendingChange(value));
  useEffect(() => {
    // Synchronize the reader lifecycle with an externally replaced draft.
    version.current += 1;
    notifyExternalPending(false);
    setPending(null);
    return () => { version.current += 1; notifyExternalPending(false); };
  }, [selectedMedia, draftIdentity, disabled]);

  const pick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length || disabled) return;
    invalidate(); setError(null);
    if (selectedMedia.length + files.length > MAX_BROWSER_REVIEW_FILES) {
      setError(`Choose no more than ${MAX_BROWSER_REVIEW_FILES} files for review. Pair or remove items before adding more; each published post can contain ${MAX_BROWSER_POST_MEDIA} items.`);
      return;
    }
    const operation = ++version.current;
    const commit = beginUpdate();
    const original = selectedMedia;
    changePending("Adding media…");
    const deadline = expire(operation, "Couldn’t add those files in time. Your draft is unchanged.");
    try {
      const result = await readBrowserMediaFiles(files, { isCurrent: () => operation === version.current });
      if (operation !== version.current) { releaseUnselectedBrowserMedia(result.assets, original); return; }
      if (result.errors.length) {
        releaseUnselectedBrowserMedia(result.assets, original);
        setError(`These files were not added. Your existing items are unchanged.\n${result.errors.join("\n")}`);
      } else if (result.assets.length) {
        const merged = mergeByAppleContentId(original, result.assets);
        if (commit(merged.media)) {
          // Duplicates of a Live Photo already in the draft, and loose halves it replaced.
          releaseUnselectedBrowserMedia([...result.assets, ...merged.removed], merged.media);
        } else {
          releaseUnselectedBrowserMedia(result.assets, original);
          setError("Your draft changed while these files were checked. Please choose them again.");
        }
      }
    } catch {
      if (operation === version.current) setError("Could not read those files. Your existing items are unchanged; choose the files again to retry.");
    } finally {
      clearTimeout(deadline);
      if (operation === version.current) changePending(null);
    }
  };

  const associate = async (stillId: string, motionId: string) => {
    if (disabled) return;
    invalidate(); setError(null);
    const commit = beginUpdate();
    if (!motionId) {
      const result = separateBrowserMedia(selectedMedia, stillId);
      if (!result.ok) { setError(result.message); return; }
      if (!commit(result.media)) setError("Your draft changed. Please try separating the pair again.");
      // Both originals now belong to separate cards. Neither URL is revoked.
      return;
    }
    const operation = ++version.current;
    changePending("Adding Live Photo motion…");
    const deadline = expire(operation, "Checking that motion timed out. The files remain separate. Choose the motion again to retry.");
    try {
      const result = await associateBrowserMedia(selectedMedia, stillId, motionId);
      if (operation !== version.current) return;
      if (!result.ok) { setError(result.message); return; }
      if (!commit(result.media)) setError("Your selection changed. Choose the matching motion again.");
      // A pair takes ownership of both source URLs; do not revoke either half.
    } catch {
      if (operation === version.current) setError("Could not read that motion. The files remain separate; choose the motion again to retry.");
    } finally {
      clearTimeout(deadline);
      if (operation === version.current) changePending(null);
    }
  };

  const remove = (id: string) => {
    if (disabled) return;
    invalidate(); setError(null);
    const next = selectedMedia.filter(item => item.id !== id);
    if (beginUpdate()(next)) releaseUnselectedBrowserMedia(selectedMedia.filter(item => item.id === id), next);
  };
  const move = (index: number, direction: -1 | 1) => {
    if (disabled) return;
    const target = index + direction;
    if (target < 0 || target >= selectedMedia.length) return;
    invalidate(); setError(null);
    const next = [...selectedMedia];
    const [item] = next.splice(index, 1); next.splice(target, 0, item);
    beginUpdate()(next);
  };
  const clips = selectedMedia.filter(media => media.type === "video" && media.kind === "video");
  // iPadOS reports a Mac user agent; touch points tell them apart.
  const onIOS = typeof navigator !== "undefined" &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
  // Stills that carry Apple's Live Photo ID but arrived without their motion clip.
  const stillsMissingMotion = selectedMedia.filter(media => media.kind === "image" && (media as BrowserPairedMedia).appleContentId);

  return <section className="mt-3" aria-label="Post media">
    <input ref={input} type="file" multiple hidden accept={BROWSER_MEDIA_ACCEPT} aria-label="Choose photos or videos" onChange={e => void pick(e)} />
    <button type="button" onClick={() => input.current?.click()} disabled={disabled || selectedMedia.length >= MAX_BROWSER_REVIEW_FILES}
      aria-describedby="browser-media-help" aria-busy={pending !== null} className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 py-3.5 font-semibold text-white disabled:opacity-40">
      <ImagePlus size={20} />Add Photos or Videos
    </button>
    <p className="mt-2 text-xs text-white/45">{videoLimitsLabel("post-video")} per upload. Larger videos can be prepared on supported browsers. Up to {MAX_BROWSER_POST_MEDIA} items per post.</p>
    <p id="browser-media-help" className="mt-2 text-xs leading-5 text-white/60">
      {onIOS
        ? "On iPhone and iPad, browsers receive only the still of a Live Photo, so it posts as a photo."
        : "To post a Live Photo from a Mac, open Photos and choose File > Export > Export Unmodified Original. Add both files it saves (the photo and the MOV) and they pair automatically. The Photos list in this file picker sends the still without its motion."}
    </p>
    {stillsMissingMotion.length ? <p role="status" className="mt-2 text-sm text-amber-200" data-live-photo-missing-motion>
      {stillsMissingMotion.length === 1 ? `${stillsMissingMotion[0].fileName || "This photo"} is a Live Photo, but` : `${stillsMissingMotion.length} of these photos are Live Photos, but`} {onIOS
        ? "this browser received only the still, so it will post as a photo."
        : "your computer sent only the still, so it will post without motion. To keep the motion, open Photos, choose File > Export > Export Unmodified Original, and add both files it saves."}
    </p> : null}
    {selectedMedia.length > MAX_BROWSER_POST_MEDIA ? <p role="alert" className="mt-2 text-sm text-amber-200">
      {selectedMedia.length} files are in review. Pair matching photo and motion files, or remove items, to reach {MAX_BROWSER_POST_MEDIA} or fewer before sharing.
    </p> : null}
    {error ? <p role="alert" className="mt-3 whitespace-pre-line text-sm text-red-300">{error}</p> : null}
    {selectedMedia.length ? <div className="mt-4 grid gap-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {selectedMedia.map((media, index) => {
        const paired = (media as BrowserPairedMedia).browserPair;
        const name = media.fileName || `photo ${index + 1}`;
        return <div key={media.id} className="min-w-0 overflow-hidden rounded-2xl bg-[#111]" data-browser-media-id={media.id} data-browser-media-kind={media.kind}>
          <div className="relative aspect-[4/5]">
            <MediaPreview media={media} index={index} name={name} />
            <div className="absolute left-2 right-2 top-2 flex items-center justify-between gap-2">
              <button type="button" onClick={() => remove(media.id)} disabled={disabled} aria-label={`Remove ${name}`} className="flex h-7 w-7 items-center justify-center rounded-lg bg-red-500/90 text-white disabled:opacity-30"><Trash2 size={14} /></button>
              {media.kind === "livePhoto" ? <span className="pointer-events-none rounded-md bg-black/70 px-2 py-1 text-[10px] font-semibold">LIVE</span> : null}
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-black/70 text-xs font-semibold">{index + 1}</span>
            </div>
          </div>
          <div className="space-y-2 p-2.5">
            <p className="truncate text-xs text-white/60" title={name}>{name}</p>
            {media.kind === "image" && clips.length > 0 || paired ? <label className="block text-xs text-white/70">Motion
              <select aria-label={`Motion for ${name}`} value={paired?.motion.id ?? ""} disabled={disabled}
                onChange={event => void associate(media.id, event.currentTarget.value)}
                className="mt-1 block w-full rounded-lg border border-white/15 bg-[#1b1b1b] px-2 py-2 text-xs text-white">
                <option value="">{paired ? "None — separate photo and video" : "None — keep as photo"}</option>
                {paired ? <option value={paired.motion.id}>{paired.motion.fileName || "Selected motion"}</option> : clips.map((clip, clipIndex) => <option key={clip.id} value={clip.id}>{clip.fileName || `Video ${clipIndex + 1}`}</option>)}
              </select>
            </label> : null}
            <div className="flex justify-end gap-1.5">
              <button type="button" onClick={() => move(index, -1)} disabled={disabled || index === 0} aria-label={`Move ${name} up`} className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 disabled:opacity-30"><ArrowUp size={14} /></button>
              <button type="button" onClick={() => move(index, 1)} disabled={disabled || index === selectedMedia.length - 1} aria-label={`Move ${name} down`} className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 disabled:opacity-30"><ArrowDown size={14} /></button>
            </div>
          </div>
        </div>;
      })}
    </div> : null}
  </section>;
}
