"use client";

/**
 * Sneaky Lynk room — WEB media tiles and controls.
 *
 * The second half of the room.web.tsx extraction (see room-panels.tsx for the
 * side panels). Same rationale: pure presentation, prop-driven, closing over
 * nothing in the screen, so it moves without a seam.
 *
 * Web-only and deliberately not in the four-file shape — the native room draws
 * these with Viro/RN primitives and a WebRTC RTCView, which is a different
 * renderer rather than the same component forked.
 *
 * HARD CONVENTIONS: raw semantic HTML + Tailwind className only, no
 * <View>/<Text>. Video fills by default with optional viewer fit; room controls and avatars
 * use rounded squares.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Crown, Ellipsis, Hand, Mic, MicOff, RotateCw, Scan, Smile, Zap } from "lucide-react";

import { createPortal } from "react-dom";
import { SidePanel, SquareAvatar } from "./room-panels";
import { useRoomUIStore } from "../../stores/room-ui-store";
import { useShowsWholePicture, useVideoFitStore } from "../../stores/video-fit-store";
import { PLANS } from "@dvnt/app/lib/subscription/plans";

/** DVNT tokens — docs/dvnt-design-system.md §1. */
const PURPLE = "#8A40CF";


type RegisterCapturePreview = (track: MediaStreamTrack, preview: HTMLVideoElement) => () => void;

export type Tile = {
  key: string;
  name: string;
  avatar?: string;
  isLocal: boolean;
  isHost: boolean;
  isCoHost: boolean;
  /** Local tile only — the camera capture, bound to a `<video>`. */
  videoStream: MediaStream | null;
  registerCapturePreview?: RegisterCapturePreview;
  /**
   * Remote tile only — MoQ decodes into a `<canvas>`, so a remote participant
   * has no MediaStream to bind. Mounting the canvas is also what starts their
   * AUDIO, so it is always rendered, never conditional on knowing whether their
   * camera is on (web MoQ discovery announces a path, not a track list). An
   * untouched canvas is transparent, so the avatar behind it shows through
   * until frames arrive.
   *
   * The PATH and the attach function are passed separately, not a pre-bound
   * ref: `attachCanvas(path, null)` closes the subscription, so a ref whose
   * identity changed every render would tear the stream down and rebuild it on
   * every keystroke in the chat. `StageTile` memoizes them into one stable ref.
   */
  canvasPath?: string;
  attachCanvas?: (path: string, el: HTMLCanvasElement | null) => void;
  isCameraOn: boolean;
  isMicOn: boolean;
  /** Their ROLE can publish (host / co-host / speaker), so they get a stage
   *  tile rather than an avatar in the audience row. */
  isPublisher?: boolean;
  /** Currently the active speaker — the tile gets a ring, the way WhatsApp and
   *  Discord mark who is talking. Without it a silent grid gives no clue where
   *  to look. */
  isSpeaking?: boolean;
  /** Remote tile only — the roster's raised-hand flag for this member. */
  isHandRaised?: boolean;
};

/**
 * Tile controls stay out of the picture until asked for. A pointer cannot
 * click what it is not hovering, so hover devices only fade them. A touch
 * screen has no hover, so there they also ignore taps until revealed —
 * otherwise a tap on bare video would press a button nobody can see.
 */
export const TILE_CONTROL_REVEAL =
  "opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 group-data-[controls=open]/tile:opacity-100 [@media(hover:none)]:pointer-events-none [@media(hover:none)]:group-focus-within/tile:pointer-events-auto [@media(hover:none)]:group-data-[controls=open]/tile:pointer-events-auto";

export const REACTION_EMOJIS = ["❤️", "🔥", "👏", "😮", "😂", "🙌"];

export function VideoTile({
  stream,
  muted,
  mirror,
  registerCapturePreview,
  className,
}: {
  stream: MediaStream | null | undefined;
  muted: boolean;
  mirror?: boolean;
  registerCapturePreview?: RegisterCapturePreview;
  className: string;
}) {
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const retryPlayback = useRef<(() => void) | null>(null);
  const attach = useCallback(
    (el: HTMLVideoElement | null) => {
      if (!el) return;
      if (!stream) {
        el.srcObject = null;
        return;
      }
      // Set these before srcObject: capture can be live while the browser
      // hasn't started painting this presentation. Do not create another
      // video or restart the camera just to recover a local preview.
      el.defaultMuted = muted;
      el.muted = muted;
      el.playsInline = true;
      if (el.srcObject !== stream) el.srcObject = stream;
      const track = registerCapturePreview ? stream.getVideoTracks()[0] : undefined;
      const unregister = track ? registerCapturePreview?.(track, el) : undefined;
      let disposed = false;
      let pending = false;
      const clearBlocked = () => { if (!disposed) setPlaybackBlocked(false); };
      const start = () => {
        if (disposed || pending || el.srcObject !== stream || !el.paused) return;
        pending = true;
        void el.play().then(clearBlocked, () => {
          if (!disposed && el.srcObject === stream) setPlaybackBlocked(true);
        }).finally(() => { pending = false; });
      };
      const resumeVisible = () => { if (!el.ownerDocument.hidden) start(); };
      retryPlayback.current = start;
      clearBlocked();
      el.addEventListener("loadeddata", start);
      el.addEventListener("playing", clearBlocked);
      el.ownerDocument.addEventListener("visibilitychange", resumeVisible);
      start();
      return () => {
        disposed = true;
        if (retryPlayback.current === start) retryPlayback.current = null;
        el.removeEventListener("loadeddata", start);
        el.removeEventListener("playing", clearBlocked);
        el.ownerDocument.removeEventListener("visibilitychange", resumeVisible);
        unregister?.();
        if (el.srcObject === stream) el.srcObject = null;
      };
    },
    [stream, muted, registerCapturePreview],
  );
  return (
    <>
      <video
        ref={attach}
        autoPlay
        playsInline
        muted={muted}
        disablePictureInPicture
        controlsList="nodownload noplaybackrate noremoteplayback"
        draggable={false}
        onContextMenu={(event) => event.preventDefault()}
        onDragStart={(event) => event.preventDefault()}
        className={className}
        style={mirror ? { transform: "scaleX(-1)" } : undefined}
      />
      {playbackBlocked ? (
        <div className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center p-2 pb-8">
          <button type="button" aria-label="Show my video" onClick={() => retryPlayback.current?.()} className="pointer-events-auto min-h-11 rounded-lg bg-[#06070D]/90 px-3 py-2 text-center text-xs font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">
            Show my video
          </button>
        </div>
      ) : null}
    </>
  );
}

const DOCK_KEY = "flex h-12 w-11 min-[360px]:w-12 sm:w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] leading-3 font-semibold transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#379ED8] [&>svg]:size-[19px]";

export function ControlButton({
  onClick,
  active,
  off,
  danger,
  disabled,
  label,
  caption,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  /** The microphone or camera this button controls is off. */
  off?: boolean;
  danger?: boolean;
  disabled?: boolean;
  label: string;
  caption: string;
  children: React.ReactNode;
}) {
  const bg = danger
    ? "bg-[#B91D35] hover:bg-[#A51B30]"
    : off
      ? "bg-white/8 text-white/75 hover:bg-white/15"
      : active
        ? "bg-[#379ED8]/20 text-white ring-1 ring-inset ring-[#379ED8]/45 hover:bg-[#379ED8]/25"
        : "bg-white/10 hover:bg-white/20";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label.toLowerCase().includes(caption.toLowerCase()) ? label : `${caption}. ${label}`}
      // Toggle state was colour-only; expose it so a screen reader can tell a
      // muted mic from a live one. `danger` (Leave) is an action, not a toggle,
      // so it stays unpressed.
      aria-pressed={danger ? undefined : !!active}
      title={label}
      className={`${DOCK_KEY} ${bg}`}
    >
      {children}
      <span aria-hidden="true">{caption}</span>
    </button>
  );
}

/**
 * Floating reaction burst.
 *
 * Single renderer, deliberately. A WebGPU overlay used to draw these with the
 * DOM path suppressed whenever the GPU reported available — so any failure to
 * initialise the canvas made reactions silently invisible, which is how they
 * came to "not work". Six emoji drifting up the screen do not need a GPU, and a
 * path that can vanish is worse than one that is slightly less clever.
 *
 * Spread across the full stage rather than a 160px box: reactions used to stack
 * inside `h-40 w-40` centred at the bottom, so more than two overlapped into an
 * unreadable pile. Position and timing are derived from the reaction id, so
 * every emoji takes its own path and re-renders do not make them jump.
 *
 * Honours prefers-reduced-motion by holding them still and fading — the
 * information is "someone reacted", and that survives without the travel.
 */
export function FloatingReactions({
  reactions,
}: {
  reactions: { id: string; emoji: string }[];
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-24 top-0 z-30 overflow-hidden"
    >
      {reactions.map((r) => {
        // Deterministic per-id jitter: stable across renders, varied between
        // reactions. A shared path would read as one animation, not many people.
        let h = 0;
        for (let i = 0; i < r.id.length; i += 1) h = (h * 31 + r.id.charCodeAt(i)) | 0;
        const spread = Math.abs(h) % 100;
        const drift = ((Math.abs(h >> 3) % 60) - 30) / 10;
        const duration = 2.2 + ((Math.abs(h >> 7) % 12) / 10);
        const scale = 0.9 + ((Math.abs(h >> 11) % 5) / 10);
        return (
          <span
            key={r.id}
            className="lynk-reaction absolute bottom-0 select-none text-4xl motion-reduce:animate-none"
            style={{
              left: `${6 + spread * 0.88}%`,
              animationDuration: `${duration}s`,
              ["--lynk-drift" as string]: `${drift}rem`,
              ["--lynk-scale" as string]: String(scale),
            }}
          >
            {r.emoji}
          </span>
        );
      })}
    </div>
  );
}

export function ReactionBar({ onSend }: { onSend: (emoji: string) => void }) {
  return (
    <div className="flex max-w-full flex-wrap items-center justify-center gap-1 rounded-lg bg-white/8 px-1">
      {REACTION_EMOJIS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          onClick={() => onSend(emoji)}
          aria-label={`React ${emoji}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-lg transition-transform hover:scale-110 motion-reduce:transform-none motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}

/** One reactions control at every size. The picker overlays the stage only
 * while open, so portrait phones do not lose a permanent row of video space. */
export function ReactionsPicker({ onSend, overlayOpen = false }: { onSend: (emoji: string) => void; overlayOpen?: boolean }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const paletteId = useId();
  useEffect(() => { if (overlayOpen) setOpen(false); }, [overlayOpen]);
  useEffect(() => {
    if (!open) return;
    paletteRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={rootRef} className="shrink-0" onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
    }}>
      <button
        type="button"
        ref={buttonRef}
        aria-label="Reactions"
        aria-expanded={open}
        aria-controls={open ? paletteId : undefined}
        title="Reactions"
        onClick={() => setOpen((value) => !value)}
        className={`${DOCK_KEY} ${open ? "bg-[#379ED8]/20" : "bg-white/10 hover:bg-white/20"}`}
      ><Smile aria-hidden="true" /><span aria-hidden="true">React</span></button>
      {open ? (
        <div ref={paletteRef} id={paletteId} role="group" aria-label="Choose a reaction" className="absolute bottom-[calc(100%+8px)] left-1/2 w-max max-w-[calc(100%-16px)] -translate-x-1/2 rounded-xl border border-white/15 bg-[#090b15] p-1">
          <ReactionBar onSend={(emoji) => { onSend(emoji); setOpen(false); buttonRef.current?.focus({ preventScroll: true }); }} />
        </div>
      ) : null}
    </div>
  );
}

export function TimeUpDialog({
  open,
  onUpgrade,
  onLeave,
}: {
  open: boolean;
  onUpgrade: () => void;
  onLeave: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = dialogRef.current;
    panel?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    const keepFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const buttons = panel?.querySelectorAll<HTMLButtonElement>("button");
      const first = buttons?.[0];
      const last = buttons?.[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first?.focus();
      }
    };
    panel?.addEventListener("keydown", keepFocus);
    return () => {
      panel?.removeEventListener("keydown", keepFocus);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Session time limit" className="absolute inset-0 z-[60] flex items-center justify-center bg-black/90 px-3" style={{ paddingBottom: "calc(var(--lynk-safe-bottom, env(safe-area-inset-bottom)) + 12px)", paddingTop: "calc(var(--lynk-safe-top, env(safe-area-inset-top)) + 12px)" }}>
      <div className="max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-3xl bg-[#0b0d14] px-6 pb-8 pt-7">
        <span
          className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl"
          style={{ backgroundColor: `${PURPLE}20` }}
        >
          <Crown size={26} color={PURPLE} aria-hidden="true" />
        </span>
        <h2 className="text-center text-xl font-bold text-white">Time&apos;s up</h2>
        <p className="mt-2 text-center text-sm text-white/60">
          This Lynk reached the free plan&apos;s{" "}
          {PLANS.free.entitlements.sessionMinutes}-minute limit. Upgrade to
          host bigger, longer Lynks.
        </p>
        <button
          type="button"
          onClick={onUpgrade}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg py-3.5 font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#379ED8]"
          style={{ backgroundColor: PURPLE }}
        >
          <Zap size={16} aria-hidden="true" /> Upgrade plan
        </button>
        <button
          type="button"
          onClick={onLeave}
          className="mt-3 w-full rounded-lg bg-white/8 py-3.5 font-semibold text-white/80 hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#379ED8]"
        >
          Leave Lynk
        </button>
      </div>
    </div>
  );
}

/**
 * One person on the stage.
 *
 * No `large` prop any more. It existed so the host could be drawn at
 * `aspect-video` while everyone else got a small `aspect-square` — which
 * cropped 16:9 camera output to a box AND said, at a glance, that the guests
 * mattered less. Every tile now fills its grid cell; the grid owns the shape,
 * the speaking ring owns the emphasis.
 */
export function StageTile({
  tile,
  actions,
  controlsOpen = false,
  panelOpen = false,
  onToggleControls,
}: {
  tile: Tile;
  /** Controls the stage owns (pinning), shown in the same overlay. */
  actions?: React.ReactNode;
  /** A touch viewer opened this tile's controls. */
  controlsOpen?: boolean;
  panelOpen?: boolean;
  onToggleControls?: (compact: boolean) => void;
}) {
  const { canvasPath, attachCanvas } = tile;
  const tileRef = useRef<HTMLDivElement | null>(null);
  // MoQ exposes no camera orientation metadata to the web watcher. A blanket
  // transform would break upright cameras, so correction is per remote tile.
  const [rotation, setRotation] = useState(0);
  // "Show whole picture" (03-system section 3): contain instead of cover for
  // this person, in this viewer's room only, kept for the rest of the Lynk.
  // Presentation only: neither this choice nor rotation can recreate the
  // MoQ canvas ref or change capture, subscriptions, or another person's view.
  // The snapshot is set at room lookup, before the stage shows. Should a tile
  // render earlier, its choice is scoped to "" and does not carry into the room.
  const roomId = useRoomUIStore((state) => state.roomSnapshot?.id ?? "");
  const fitVideo = useShowsWholePicture(roomId, tile.key);
  const toggleWholePicture = useVideoFitStore((state) => state.toggle);
  const [tileSize, setTileSize] = useState({ width: 0, height: 0 });
  const hasVideo = tile.isCameraOn && (!!canvasPath || !!tile.videoStream);
  const canRotate = !!canvasPath && !tile.isLocal && tile.isCameraOn;
  const hasControls = hasVideo || canRotate || !!actions;
  const avatarSize = tileSize.height > 0 ? Math.max(24, Math.min(88, Math.round(tileSize.height * 0.42))) : 64;

  useEffect(() => setRotation(0), [canvasPath]);

  useEffect(() => {
    const el = tileRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      setTileSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Rotate the cover box with the camera: exchange dimensions on quarter turns
  // so portrait feeds fill the tile without stretching or side gutters.
  const sideways = rotation % 180 !== 0;
  const canvasStyle = {
    left: "50%",
    top: "50%",
    width: sideways ? (tileSize.height || "100%") : "100%",
    height: sideways ? (tileSize.width || "100%") : "100%",
    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
    objectFit: fitVideo ? "contain" as const : "cover" as const,
    // Keep the player mounted for audio/recovery, but never show a stale frame.
    opacity: tile.isCameraOn ? 1 : 0,
  };
  // Stable across re-renders, so the MoQ backend is created once per publisher
  // and closed only when the tile really goes away.
  const canvasRef = useCallback(
    (el: HTMLCanvasElement | null) => {
      if (canvasPath && attachCanvas) attachCanvas(canvasPath, el);
    },
    [canvasPath, attachCanvas],
  );

  // A short guest tile has room for one touch target. Show its actions at
  // room level so opening controls never changes the gallery or the player.
  const room = tileRef.current?.closest<HTMLElement>("main[data-room-phase]");
  // Each control needs 44px, with 4px gaps. The overlay reserves 44px
  // beside the controls for the status badge and sits inside a 1px border.
  const controlsPerRow = Math.max(1, Math.floor((tileSize.width - 46 + 4) / 48));
  const controlCount = 1 + Number(!!actions) + Number(hasVideo) + Number(canRotate);
  const rowsNeeded = Math.ceil(controlCount / controlsPerRow);
  const compactControls = panelOpen || (!!onToggleControls && !!room && tileSize.height > 0 &&
    tileSize.height < 6 + rowsNeeded * 48 - 4);
  const videoActions = (
    <>
        {actions}
        {hasVideo ? (
          <button
            type="button"
            aria-label={`Show ${tile.name}'s whole picture`}
            aria-pressed={fitVideo}
            title="Show whole picture · only changes your view"
            onClick={() => toggleWholePicture(roomId, tile.key)}
            className={`flex h-11 w-11 items-center justify-center rounded-lg border transition-[opacity,background-color] motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8] ${TILE_CONTROL_REVEAL} ${fitVideo ? "border-[#379ED8]/50 bg-[#06070D]/90 text-[#379ED8]" : "border-white/15 bg-[#06070D]/80 text-white hover:bg-[#06070D]"}`}
          >
            <Scan size={16} aria-hidden="true" />
          </button>
        ) : null}
        {canRotate ? (
          <button
            type="button"
            aria-label={`Rotate ${tile.name}'s video clockwise`}
            title="Video sideways? Rotate 90°"
            onClick={() => setRotation((angle) => (angle + 90) % 360)}
            className={`flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 bg-[#06070D]/80 text-white transition-[opacity,background-color] motion-reduce:transition-none hover:bg-[#06070D] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8] ${TILE_CONTROL_REVEAL}`}
          >
            <RotateCw size={16} aria-hidden="true" />
          </button>
        ) : null}
    </>
  );
  return (
    <div
      // Speaking has a text/icon counterpart as well as the ring. Avoid a
      // live region here: rapid voice activity would interrupt room navigation.
      data-speaking={tile.isSpeaking ? "true" : "false"}
      data-tile={tile.isLocal ? "local" : tile.key}
      data-remote-video={canvasPath ? (tile.isCameraOn ? "decoded" : "waiting") : undefined}
      data-video-rotation={rotation}
      data-video-fit={fitVideo ? "contain" : "cover"}
      data-controls={controlsOpen ? "open" : "closed"}
      ref={tileRef}
      // Speaking is a RING, not a background or a glow: it reads at thumbnail
      // size, survives on top of video, and costs no contrast against the tile.
      // Cyan rather than signal — someone talking is not an alert.
      className={`group/tile relative h-full min-h-0 w-full overflow-hidden rounded-2xl border bg-[#0b0d14] text-white transition-[box-shadow,border-color] duration-200 motion-reduce:transition-none ${
        tile.isSpeaking
          ? "border-[#379ED8]/70 shadow-[0_0_0_2px_rgba(55,158,216,0.45)]"
          : "border-white/8"
      }`}
    >
      {/* Avatar is the FLOOR of the tile, not an alternative to it: the canvas
          above it is hidden until MoQ has available video, so a camera-off
          participant reads as their avatar while their audio still plays. */}
      <div className="absolute inset-0 flex items-center justify-center pb-6" aria-hidden="true">
        <SquareAvatar uri={tile.avatar} name={tile.name} size={avatarSize} />
      </div>
      {canvasPath ? (
        <canvas
          ref={canvasRef}
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          className="absolute bg-[#0b0d14]"
          style={canvasStyle}
        />
      ) : tile.isCameraOn && tile.videoStream ? (
        <VideoTile
          stream={tile.videoStream}
          muted={tile.isLocal}
          mirror={tile.isLocal}
          registerCapturePreview={tile.isLocal ? tile.registerCapturePreview : undefined}
          className={`absolute inset-0 h-full w-full ${fitVideo ? "bg-black object-contain" : "bg-[#0b0d14] object-cover"}`}
        />
      ) : null}
      {/* Reversed so the touch affordance holds the corner and comes first for
          keyboard and screen-reader users; the width cap keeps wrapped controls
          clear of the status badge in the opposite corner. */}
      <div className="absolute right-1 top-1 z-10 flex max-w-[calc(100%-2.75rem)] flex-row-reverse flex-wrap gap-1">
        {hasControls && onToggleControls ? (
          <button
            type="button"
            aria-label={`Video controls for ${tile.name}`}
            aria-expanded={controlsOpen}
            aria-haspopup={compactControls && room && room.clientWidth < 1024 ? "dialog" : undefined}
            onClick={(event) => {
              // Focus alone keeps the controls shown; closing has to drop it.
              if (controlsOpen) event.currentTarget.blur();
              onToggleControls(compactControls);
            }}
            className={`flex h-11 w-11 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8] ${compactControls ? "" : "[@media(hover:hover)]:hidden"}`}
          >
            <span className={`flex h-8 w-8 items-center justify-center rounded-lg border ${controlsOpen ? "border-[#379ED8]/50 bg-[#06070D]/90 text-[#379ED8]" : "border-white/15 bg-[#06070D]/80 text-white"}`}>
              <Ellipsis size={16} aria-hidden="true" />
            </span>
          </button>
        ) : null}
        {compactControls ? null : videoActions}
      </div>
      {compactControls && controlsOpen && room && onToggleControls ? createPortal(
        <SidePanel open title={`Video controls for ${tile.name}`} onClose={() => onToggleControls(true)}>
          <div data-controls="open" className="group/tile flex flex-wrap gap-2 overflow-y-auto p-4">
            {videoActions}
          </div>
        </SidePanel>, room,
      ) : null}
      <div className="pointer-events-none absolute left-2 top-2 flex gap-1">
        {/* Only our own capture reports a verified mic state. Remote isMicOn is
            publisher discovery, not evidence that their microphone is muted,
            and a host mute is delivered only to the member it locks. */}
        {tile.isLocal && !tile.isMicOn ? (
          <span
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-[#06070D]/90"
            role="img"
            aria-label={`${tile.name} is muted`}
          >
            <MicOff size={14} aria-hidden="true" />
          </span>
        ) : null}
        {!tile.isLocal && tile.isHandRaised ? (
          <span
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#FF5BFC]/50 bg-[#06070D]/90 text-[#FF5BFC]"
            role="img"
            aria-label={`${tile.name} raised their hand`}
          >
            <Hand size={14} aria-hidden="true" />
          </span>
        ) : null}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#02030A] via-[#02030A]/85 to-transparent px-2 pb-2 pt-6">
        <div className="flex min-w-0 items-center gap-1.5">
          {tile.isSpeaking ? <span role="img" aria-label={`${tile.name} is speaking`} className="shrink-0 text-[#379ED8]"><Mic size={13} aria-hidden="true" /></span> : null}
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-4" title={tile.name}>{tile.name}</span>
          {tile.isLocal && tile.name !== "You" ? <span className="shrink-0 text-[11px] text-white/70">You</span> : null}
          {tile.isHost || tile.isCoHost ? (
            // Role as a chip, not a suffix on the name: it stops the role being
            // truncated away first on a narrow tile.
            <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/90">
              {tile.isHost ? "Host" : "Co-host"}
            </span>
          ) : null}
        </div>
        {!tile.isCameraOn ? <span className="mt-0.5 block text-[11px] leading-3 text-white/60">{tile.isLocal ? "Camera off" : "No video"}</span> : null}
      </div>
    </div>
  );
}

