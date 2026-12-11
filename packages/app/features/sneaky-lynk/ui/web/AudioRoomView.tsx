"use client";

/**
 * Sneaky Lynk, audio-only preview (web). Presentation only.
 *
 * Renders below `RoomInner`, which keeps the MoQ connection, the publish and
 * subscribe hooks, chat, presence and teardown. Everything here arrives as
 * props, and every action is a handler `RoomInner` already had.
 *
 * One thing is load-bearing: a remote publisher's AUDIO starts when their
 * `<canvas>` is attached through `attachCanvas` (see `Tile` in room-stage.tsx).
 * `Speaker` mounts that canvas with the same memoized callback ref as
 * `StageTile`, laid over the photo, so the subscription is identical whichever
 * view is on screen. Nobody publishes video in an audio-only Lynk, so the
 * canvas stays transparent over the photo.
 *
 * Layout follows the brief's anchors (oneroom-brief/audio-preview-assets/
 * DIRECTION.md): Irwan Aditama's room screen for the hierarchy (bigger people
 * on stage, a denser audience, the speak action docked bottom left) and X
 * Spaces for the interaction (role under every name, request state in the
 * same slot, Leave always in reach). DVNT tokens: rounded-square photos, Space
 * Grotesk display, mono for counts, the Deviant Gradient on the one primary
 * action only. Copy follows docs/04-glossary.md.
 */

import { useCallback, useMemo, useRef, type ReactNode } from "react";
import {
  ArrowLeft,
  AudioLines,
  Check,
  Crown,
  Hand,
  LogOut,
  MessageCircle,
  Mic,
  MicOff,
  PhoneOff,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";

import { ReactionBar, type Tile } from "./room-stage";
import { audioDock, callOnce, orderOnStage, peopleCount, type AudioDockInput } from "../audio-room";

/** docs/dvnt-design-system.md §1 */
const GRADIENT = "linear-gradient(100deg, #3FDCFF 0%, #8A40CF 52%, #FF5BFC 100%)";
const INK = "#06070d";
const DISPLAY = { fontFamily: "SpaceGrotesk-Bold, 'Space Grotesk', system-ui, sans-serif" } as const;
const DISPLAY_SEMI = { fontFamily: "SpaceGrotesk-SemiBold, 'Space Grotesk', system-ui, sans-serif" } as const;
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3FDCFF]";

/** Bordered so the shape survives Windows High Contrast. */
const ICON_BUTTON = `flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 font-mono text-xs text-white hover:bg-white/[0.08] ${FOCUS}`;

/** A photo that fills its box, or the first letter on violet when there is
 *  none (anonymous guests). Decorative: the name is printed next to it. */
function Face({ uri, name, radius }: { uri?: string; name: string; radius: string }) {
  return uri ? (
    <img src={uri} alt="" draggable={false} className={`block size-full object-cover ${radius}`} />
  ) : (
    <span
      style={DISPLAY}
      className={`flex size-full items-center justify-center bg-[#8A40CF]/25 text-[#D9B8FF] [font-size:clamp(0.9rem,38cqw,2.25rem)] ${radius}`}
    >
      {(name?.[0] ?? "?").toUpperCase()}
    </span>
  );
}

const AUDIO_END_DIALOG_ID = "audio-lynk-end-dialog";

/** Opens the End for everyone confirmation the dock renders for a host. */
export function openAudioEndConfirm(): void {
  const el = document.getElementById(AUDIO_END_DIALOG_ID);
  if (el instanceof HTMLDialogElement && !el.open) el.showModal();
}

// ── Header ──────────────────────────────────────────────────────────────────

export function AudioRoomHeader({
  title,
  connecting,
  isHost,
  onStageCount,
  listeningCount,
  timer,
  event,
  raisedHandCount,
  onBack,
  onOpenPeople,
  onOpenHands,
  onMuteAll,
  onUnmuteAll,
}: {
  title: string;
  connecting: boolean;
  isHost: boolean;
  onStageCount: number;
  listeningCount: number;
  /** The existing RoomTimer, already wired by RoomInner. */
  timer: ReactNode;
  event: { title: string; onOpen: () => void } | null;
  raisedHandCount: number;
  onBack: () => void;
  onOpenPeople: () => void;
  onOpenHands: () => void;
  onMuteAll: () => void;
  onUnmuteAll: () => void;
}) {
  const total = onStageCount + listeningCount;
  return (
    <header
      data-audio-room="header"
      className="relative z-10 px-4"
      style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
    >
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2">
        <button type="button" onClick={onBack} aria-label="Back" className={ICON_BUTTON}>
          <ArrowLeft size={18} />
        </button>
        <span className="flex items-center gap-1.5">
          {timer}
          <button type="button" onClick={onOpenPeople} aria-label={`People, ${total}`} className={ICON_BUTTON}>
            <Users size={15} />
            {total}
          </button>
          {isHost ? (
            <>
              <button type="button" onClick={onMuteAll} aria-label="Mute everyone" title="Mute everyone" className={`${ICON_BUTTON} text-[#FF6B7A]`}>
                <VolumeX size={16} />
              </button>
              <button type="button" onClick={onUnmuteAll} aria-label="Let everyone unmute" title="Let everyone unmute" className={ICON_BUTTON}>
                <Volume2 size={16} />
              </button>
            </>
          ) : null}
        </span>
      </div>

      <div className="mx-auto mt-4 w-full max-w-3xl">
        {/* Fixed height: joining and reconnecting swap the pill, not the row. */}
        <p className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] uppercase tracking-[0.12em] text-white/60">
          {connecting ? (
            <span className="rounded-md border border-[#F5C518]/50 px-2 py-1 text-[#F5C518]">Connecting</span>
          ) : (
            <span className="flex items-center gap-1.5 rounded-md bg-[#FC253A] px-2 py-1 font-semibold text-[#06070d]">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#06070d]" />
              Live
            </span>
          )}
          <span>Audio only</span>
          {event ? (
            <button
              type="button"
              onClick={event.onOpen}
              title={`Go to ${event.title}`}
              className={`max-w-[50vw] truncate normal-case tracking-normal text-[#D9B8FF] underline decoration-[#8A40CF]/60 underline-offset-4 hover:text-white ${FOCUS}`}
            >
              {event.title}
            </button>
          ) : null}
        </p>
        <h1
          style={DISPLAY}
          className="mt-3 line-clamp-3 break-words text-[clamp(1.5rem,6.8vw,2.25rem)] leading-[1.06] tracking-[-0.02em] text-white"
        >
          {title}
        </h1>
      </div>

      {/* Host only, and only while someone is waiting: the queue comes to the
          host instead of hiding behind a count in the corner (Discord Stage). */}
      {isHost && raisedHandCount > 0 ? (
        <div className="mx-auto mt-4 flex w-full max-w-3xl items-center gap-3 rounded-xl border border-[#FF5BFC]/35 bg-[#FF5BFC]/[0.08] py-2 pl-3 pr-2">
          <Hand aria-hidden size={18} className="shrink-0 text-[#FF5BFC]" />
          <p className="min-w-0 flex-1 text-sm text-white">
            {raisedHandCount === 1 ? "1 raised hand" : `${raisedHandCount} raised hands`}
          </p>
          <button
            type="button"
            onClick={onOpenHands}
            className="min-h-10 rounded-lg bg-[#FF5BFC] px-4 text-sm font-semibold text-[#06070d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Review
          </button>
        </div>
      ) : null}
    </header>
  );
}

// ── On stage and listening ─────────────────────────────────────────────────

function Speaker({ tile }: { tile: Tile }) {
  const { canvasPath, attachCanvas } = tile;
  // Same stable ref as StageTile: the MoQ backend for this publisher is
  // created once and closed only when the tile really goes away.
  const canvasRef = useCallback(
    (el: HTMLCanvasElement | null) => {
      if (canvasPath && attachCanvas) attachCanvas(canvasPath, el);
    },
    [canvasPath, attachCanvas],
  );
  const speaking = !!tile.isSpeaking;
  // Remote mic state is not known on web (room.web.tsx, remoteTiles), so the
  // mic icon is drawn only on your own tile, where it is real.
  const showMic = tile.isLocal;
  const role = tile.isHost ? "Host" : tile.isCoHost ? "Co-host" : "Speaker";

  return (
    <li
      data-tile={tile.isLocal ? "local" : tile.key}
      data-speaking={speaking ? "true" : "false"}
      className="flex w-[6.5rem] flex-col items-center text-center sm:w-[7.5rem]"
    >
      {/* Speaking: a 2px cyan outline, nothing that pulses or moves the
          layout. The outline sits outside the photo, so size never changes. */}
      <span
        className={`relative block size-[5.5rem] rounded-[20px] outline outline-2 outline-offset-[3px] [container-type:inline-size] motion-safe:transition-[outline-color] motion-safe:duration-200 sm:size-[6.25rem] ${
          speaking ? "outline-[#3FDCFF] forced-colors:outline-[Highlight]" : "outline-transparent"
        }`}
      >
        <Face uri={tile.avatar} name={tile.name} radius="rounded-[20px]" />
        {canvasPath ? (
          <canvas
            ref={canvasRef}
            draggable={false}
            onContextMenu={(event) => event.preventDefault()}
            className="pointer-events-none absolute inset-0 h-full w-full rounded-[20px]"
          />
        ) : null}
      </span>
      <span className="mt-2.5 flex w-full min-w-0 items-center justify-center gap-1">
        {tile.isHost ? <Crown aria-hidden size={13} className="shrink-0 text-[#F5C518]" /> : null}
        <span style={DISPLAY_SEMI} title={tile.name} className="truncate text-[15px] leading-tight text-white">
          {tile.name}
        </span>
        {showMic ? (
          tile.isMicOn ? (
            <Mic aria-hidden size={13} className="shrink-0 text-[#3FDCFF]" />
          ) : (
            <MicOff aria-hidden size={13} className="shrink-0 text-[#FF6B7A]" />
          )
        ) : null}
      </span>
      <span className="mt-0.5 flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.08em] text-white/55">
        {speaking ? <AudioLines aria-hidden size={12} className="text-[#3FDCFF]" /> : null}
        {role}
        {/* Read with the name, never announced: a live region here would talk
            over the Lynk on every change of speaker. */}
        <span className="sr-only">
          {speaking ? ", speaking" : ""}
          {showMic && !tile.isMicOn ? ", microphone off" : ""}
        </span>
      </span>
    </li>
  );
}

function Listener({ tile, handRaised }: { tile: Tile; handRaised: boolean }) {
  return (
    <li data-listener={tile.key} className="flex w-[4.25rem] flex-col items-center gap-1.5 text-center sm:w-[4.75rem]">
      <span aria-hidden className="relative block size-14 [container-type:inline-size] sm:size-[3.75rem]">
        <Face uri={tile.avatar} name={tile.name} radius="rounded-[14px]" />
        {handRaised ? (
          <span className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-lg border-2 border-[#06070d] bg-[#F5C518] text-[#06070d]">
            <Hand size={12} />
          </span>
        ) : null}
      </span>
      <span title={tile.name} className="w-full truncate text-xs text-white/70">
        {tile.name}
        {handRaised ? <span className="sr-only">, hand raised</span> : null}
      </span>
    </li>
  );
}

function SectionHeading({ id, icon, label, count }: { id: string; icon: ReactNode; label: string; count: number }) {
  return (
    <h2 id={id} className="mb-4 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-white/60">
      {icon}
      <span className="whitespace-nowrap">{label}</span>
      <span className="whitespace-nowrap normal-case tracking-normal text-white/60">{peopleCount(count)}</span>
    </h2>
  );
}

export function AudioRoomStage({
  onStage,
  listening,
  raisedHandIds,
}: {
  onStage: readonly Tile[];
  listening: readonly Tile[];
  /** User ids with a raised hand, from the roster RoomInner already syncs.
   *  The local tile's key is "local"; pass "local" for your own hand. */
  raisedHandIds: ReadonlySet<string>;
}) {
  const ordered = useMemo(() => orderOnStage(onStage), [onStage]);
  return (
    <section
      aria-label="People in this Lynk"
      data-audio-room="stage"
      className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-6"
    >
      <div className="mx-auto w-full max-w-3xl">
        <div role="group" aria-labelledby="audio-on-stage">
          <SectionHeading id="audio-on-stage" icon={<AudioLines aria-hidden size={13} />} label="On stage" count={ordered.length} />
          {/* Fixed tile widths in a centred wrap: a partial last row stays
              centred and nothing stretches, at 1, 2, 3 or 12 people. */}
          <ul className="flex flex-wrap justify-center gap-x-3 gap-y-6 sm:justify-start sm:gap-x-5">
            {ordered.map((tile) => (
              <Speaker key={tile.key} tile={tile} />
            ))}
          </ul>
        </div>

        {listening.length > 0 ? (
          <div role="group" aria-labelledby="audio-listening" className="mt-9 border-t border-white/8 pt-6">
            <SectionHeading id="audio-listening" icon={<Users aria-hidden size={13} />} label="Listening" count={listening.length} />
            <ul className="flex flex-wrap justify-center gap-x-2 gap-y-4 sm:justify-start sm:gap-x-3">
              {listening.map((tile) => (
                <Listener key={tile.key} tile={tile} handRaised={raisedHandIds.has(tile.key)} />
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}

// ── Dock ──────────────────────────────────────────────────────────────────

const PRIMARY =
  `inline-flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-5 text-[15px] font-semibold transition-colors ${FOCUS}`;
const SECONDARY =
  `flex min-h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-xl border px-2 text-[11px] font-medium transition-colors ${FOCUS}`;

/**
 * Irwan's dock: the speak action is the wide control on the left; secondary
 * actions sit to its right as icons with their name under them. The left slot
 * changes with role (X Spaces): the microphone for people on stage, the hand
 * for people listening. Leave is the only red control; End for everyone asks
 * first.
 */
export function AudioRoomDock({
  state,
  isChatOpen,
  onToggleMic,
  onToggleHand,
  onToggleChat,
  onExit,
  onReact,
}: {
  state: AudioDockInput;
  isChatOpen: boolean;
  onToggleMic: () => void;
  onToggleHand: () => void;
  onToggleChat: () => void;
  onExit: () => void;
  onReact: (emoji: string) => void;
}) {
  const model = audioDock(state);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  // Leave and End each reach `leave()` once, however many taps land while it
  // awaits the server. `onExit` is rebuilt every render, so read it from a ref.
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const exitOnce = useMemo(() => callOnce(() => exitRef.current()), []);

  const primary = model.primary;
  let primaryClass: string;
  let primaryStyle: React.CSSProperties | undefined;
  let primaryIcon: ReactNode;
  let primaryText = primary.label;
  if (primary.kind === "hand") {
    if (primary.pressed) {
      // X Spaces' "Request sent": the pending state lives in the same slot,
      // and a second tap lowers it.
      primaryClass = "border-[#F5C518]/55 bg-[#F5C518]/10 text-[#F5C518]";
      primaryIcon = <Check size={18} />;
      primaryText = "Hand raised";
    } else {
      primaryClass = "border-transparent text-[#06070d]";
      primaryStyle = { background: GRADIENT };
      primaryIcon = <Hand size={18} />;
    }
  } else if (primary.pressed) {
    primaryClass = "border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.12]";
    primaryIcon = <Mic size={18} />;
  } else if (primary.locked) {
    primaryClass = "border-[#F5C518]/50 bg-[#F5C518]/10 text-[#F5C518]";
    primaryIcon = <MicOff size={18} />;
  } else {
    // Mic off is neutral, not an alarm: a quiet surface with a clear label.
    primaryClass = "border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.12]";
    primaryIcon = <MicOff size={18} />;
  }

  return (
    <footer
      data-audio-room="dock"
      className="relative z-10 border-t border-white/8 bg-[#06070d] px-4 pt-3"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
        <div className="flex justify-center">
          <ReactionBar onSend={onReact} />
        </div>
        <div className="flex items-stretch gap-2">
          <button
            type="button"
            // No aria-pressed: the label says what is true now ("Mute",
            // "Hand raised"), and "Mute, pressed" would read as muted.
            aria-label={primary.kind === "hand" && primary.pressed ? "Hand raised. Lower hand" : undefined}
            onClick={primary.kind === "mic" ? onToggleMic : onToggleHand}
            className={`${PRIMARY} ${primaryClass}`}
            style={primaryStyle}
          >
            {primaryIcon}
            {primaryText}
          </button>
          <button
            type="button"
            aria-pressed={isChatOpen}
            onClick={onToggleChat}
            className={`${SECONDARY} ${isChatOpen ? "border-white/40 bg-white/[0.14] text-white" : "border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/[0.1]"}`}
          >
            <MessageCircle aria-hidden size={18} />
            Chat
          </button>
          <button
            type="button"
            onClick={() => (model.exit.confirm ? dialogRef.current?.showModal() : exitOnce())}
            aria-label={model.exit.confirm ? "End for everyone" : "Leave"}
            className={`${SECONDARY} border-[#FC253A]/55 bg-transparent text-[#FF6B7A] hover:bg-[#FC253A]/10`}
          >
            {model.exit.confirm ? <PhoneOff aria-hidden size={18} /> : <LogOut aria-hidden size={18} />}
            {model.exit.confirm ? "End" : "Leave"}
          </button>
        </div>
      </div>

      {/* Native <dialog>: showModal() traps focus, Esc closes it, and the
          browser returns focus to the button that opened it. */}
      {model.exit.confirm ? (
        <dialog
          ref={dialogRef}
          id={AUDIO_END_DIALOG_ID}
          aria-labelledby="audio-end-title"
          aria-describedby="audio-end-body"
          className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-white/10 bg-[#11131c] p-6 text-white backdrop:bg-black/75"
        >
          <h2 id="audio-end-title" style={DISPLAY} className="text-xl">
            End this Lynk?
          </h2>
          <p id="audio-end-body" className="mt-2 text-sm text-white/70">
            This ends the Lynk for everyone in it.
          </p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => dialogRef.current?.close()}
              className={`${PRIMARY} flex-none border-white/10 bg-white/[0.06] text-white`}
            >
              Keep going
            </button>
            <button
              type="button"
              onClick={() => {
                dialogRef.current?.close();
                exitOnce();
              }}
              className={`${PRIMARY} flex-none border-transparent bg-[#FC253A]`}
              style={{ color: INK }}
            >
              End for everyone
            </button>
          </div>
        </dialog>
      ) : null}
    </footer>
  );
}
