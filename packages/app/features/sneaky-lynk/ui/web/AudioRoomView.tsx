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
 * `OnStageTile` mounts that canvas with the same memoized callback ref as
 * `StageTile`, laid out at the avatar's size, so the subscription is identical
 * whichever view is on screen. Nobody publishes video in an audio-only Lynk,
 * so the canvas stays transparent over the avatar.
 *
 * HARD CONVENTIONS (room.web.tsx): raw semantic HTML + Tailwind, avatars are
 * rounded squares, copy from docs/04-glossary.md (oneroom brief).
 */

import { useCallback, useMemo, useRef } from "react";
import { Hand, LogOut, MessageCircle, Mic, MicOff, PhoneOff, Volume2 } from "lucide-react";

import { ReactionBar, type Tile } from "./room-stage";
import { audioDock, callOnce, orderOnStage, peopleCount, type AudioDockInput } from "../audio-room";

const ACCENT = "#3FDCFF";
const ROSE = "#FC253A";
const GOLD = "#F5C518";

/** Section label. Uppercase comes from the style, never the string. */
function SectionHeading({ id, label, count }: { id: string; label: string; count: number }) {
  return (
    <h2 id={id} className="mb-3 flex items-baseline gap-x-2 text-xs font-semibold uppercase tracking-wider text-white/55">
      <span className="whitespace-nowrap">{label}</span>
      <span className="whitespace-nowrap font-medium normal-case tracking-normal text-white/65">{peopleCount(count)}</span>
    </h2>
  );
}

/**
 * SquareAvatar sizes itself with inline pixels; this one fills its box, so
 * the grid can shrink it on a narrow phone. Decorative: the name is printed
 * next to it.
 */
function BoxAvatar({ uri, name }: { uri?: string; name: string }) {
  return uri ? (
    <img src={uri} alt="" className="size-full rounded-2xl object-cover" />
  ) : (
    <span className="flex size-full items-center justify-center rounded-2xl bg-white/10 font-semibold text-white [font-size:clamp(1rem,40cqw,2rem)]">
      {(name?.[0] ?? "?").toUpperCase()}
    </span>
  );
}

function roleLabel(tile: Tile): string | null {
  return tile.isHost ? "Host" : tile.isCoHost ? "Co-host" : null;
}

function OnStageTile({ tile }: { tile: Tile }) {
  const { canvasPath, attachCanvas } = tile;
  // Same stable ref as StageTile: the MoQ backend for this publisher is
  // created once and closed only when the tile really goes away.
  const canvasRef = useCallback(
    (el: HTMLCanvasElement | null) => {
      if (canvasPath && attachCanvas) attachCanvas(canvasPath, el);
    },
    [canvasPath, attachCanvas],
  );
  const role = roleLabel(tile);
  // Remote mic state is not known on web (room.web.tsx, remoteTiles), so the
  // muted badge is shown only for your own tile, where it is real.
  const showMuted = tile.isLocal && !tile.isMicOn;
  // Read with the name, never announced: a live region here would speak on
  // every change of speaker.
  const status = [tile.isSpeaking ? "speaking" : null, showMuted ? "microphone off" : null]
    .filter(Boolean)
    .join(", ");

  return (
    <li
      data-tile={tile.isLocal ? "local" : tile.key}
      data-speaking={tile.isSpeaking ? "true" : "false"}
      className="flex min-w-0 flex-col items-center gap-2 text-center"
    >
      <div
        aria-hidden
        className={`relative size-16 rounded-2xl outline outline-2 outline-offset-[3px] [container-type:inline-size] motion-safe:transition-[outline-color] motion-safe:duration-200 sm:size-20 ${
          tile.isSpeaking ? "outline-[#3FDCFF] forced-colors:outline-[Highlight]" : "outline-transparent"
        }`}
      >
        <BoxAvatar uri={tile.avatar} name={tile.name} />
        {canvasPath ? (
          <canvas
            ref={canvasRef}
            draggable={false}
            onContextMenu={(event) => event.preventDefault()}
            className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl"
          />
        ) : null}
        {/* Corner badge: a shape as well as the ring, so speaking does not
            rely on colour alone. Absolute, so it never moves the layout. */}
        {tile.isSpeaking || showMuted ? (
          <span className="absolute -bottom-1.5 -right-1.5 flex h-7 w-7 items-center justify-center rounded-lg border-2 border-[#06070d] bg-[#151722]">
            {tile.isSpeaking ? (
              <Volume2 size={14} color={ACCENT} />
            ) : (
              <MicOff size={14} className="text-white/85" />
            )}
          </span>
        ) : null}
      </div>
      <p className="w-full min-w-0">
        <span title={tile.name} className="line-clamp-2 break-words text-sm font-medium leading-tight text-white">
          {tile.name}
        </span>
        {/* The role line is always present, so a tile without a role keeps
            the same height as its neighbours. */}
        <span className="block min-h-[1rem] text-xs text-white/55">
          {role ?? ""}
          {status ? <span className="sr-only">{`, ${status}`}</span> : null}
        </span>
      </p>
    </li>
  );
}

function ListeningTile({ tile, handRaised }: { tile: Tile; handRaised: boolean }) {
  return (
    <li data-listener={tile.key} className="flex min-w-0 flex-col items-center gap-1.5 text-center">
      <span aria-hidden className="relative size-12 [container-type:inline-size]">
        <BoxAvatar uri={tile.avatar} name={tile.name} />
        {/* Your own raised hand, in the roster as well as the dock. */}
        {handRaised ? (
          <span className="absolute -bottom-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-lg border-2 border-[#06070d] bg-[#151722]">
            <Hand size={12} color={ACCENT} />
          </span>
        ) : null}
      </span>
      <span title={tile.name} className="w-full truncate text-xs text-white/65">
        {tile.name}
        {handRaised ? <span className="sr-only">, hand raised</span> : null}
      </span>
    </li>
  );
}

/**
 * The people in the Lynk, in two sections when roles say so: on stage (can
 * speak) and listening. One scrolling region; the dock stays put below it.
 */
export function AudioRoomStage({
  onStage,
  listening,
  localHandRaised,
}: {
  onStage: readonly Tile[];
  listening: readonly Tile[];
  localHandRaised: boolean;
}) {
  const ordered = useMemo(() => orderOnStage(onStage), [onStage]);
  return (
    <section
      aria-label="People in this Lynk"
      data-audio-room="stage"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-6 pt-2 md:px-8"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 md:pt-10">
        <div role="group" aria-labelledby="audio-on-stage">
          <SectionHeading id="audio-on-stage" label="On stage" count={ordered.length} />
          <ul className="grid grid-cols-4 gap-x-2 gap-y-5 sm:gap-x-3 md:grid-cols-5">
            {ordered.map((tile) => (
              <OnStageTile key={tile.key} tile={tile} />
            ))}
          </ul>
        </div>

        {listening.length > 0 ? (
          <div role="group" aria-labelledby="audio-listening">
            <SectionHeading id="audio-listening" label="Listening" count={listening.length} />
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-x-2 gap-y-4">
              {listening.map((tile) => (
                <ListeningTile key={tile.key} tile={tile} handRaised={tile.isLocal && localHandRaised} />
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}

// White on #FC253A measures 3.84:1, under AA for 15px text. The near-black
// ground colour on the same red measures above 5:1, so the red stays.
const DANGER = { backgroundColor: ROSE, borderColor: ROSE, color: "#06070d" } as const;

const DOCK_BUTTON =
  "inline-flex min-h-12 whitespace-nowrap border items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3FDCFF]";

/**
 * The action dock. The left slot is the one control that changes with role:
 * the microphone for people who can speak, the hand for people listening.
 * Leave and End for everyone are the only red controls.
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
  const primaryTone =
    primary.kind === "hand" && primary.pressed
      ? "border-[#3FDCFF]/60 bg-[#3FDCFF]/15 text-[#3FDCFF]"
      : "border-transparent bg-white/12 hover:bg-white/20";

  return (
    <footer
      data-audio-room="dock"
      className="relative z-10 border-t border-white/8 bg-[#06070d] px-4 pt-3"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3">
        <ReactionBar onSend={onReact} />
        <div className="flex w-full flex-wrap gap-2">
          <button
            type="button"
            // No aria-pressed: the label already says what a tap does now
            // ("Mute", "Lower hand"), and "Mute, pressed" would read as muted.
            onClick={primary.kind === "mic" ? onToggleMic : onToggleHand}
            className={`${DOCK_BUTTON} ${primaryTone} basis-full sm:basis-0 sm:flex-[2]`}
          >
            {primary.kind === "mic" ? (
              primary.pressed ? (
                <Mic size={20} />
              ) : (
                // Held muted is a state to understand, not an error: gold,
                // same as the legacy control.
                <MicOff size={20} color={primary.locked ? GOLD : undefined} />
              )
            ) : (
              <Hand size={20} />
            )}
            {primary.label}
          </button>

          <button
            type="button"
            aria-pressed={isChatOpen}
            onClick={onToggleChat}
            className={`${DOCK_BUTTON} flex-none ${isChatOpen ? "border-white/40 bg-white/20" : "border-transparent bg-white/12 hover:bg-white/20"}`}
          >
            <MessageCircle size={20} />
            Chat
          </button>

          <button
            type="button"
            onClick={() => (model.exit.confirm ? dialogRef.current?.showModal() : exitOnce())}
            className={`${DOCK_BUTTON} flex-1`}
            style={DANGER}
          >
            {model.exit.confirm ? <PhoneOff size={20} /> : <LogOut size={20} />}
            {model.exit.label}
          </button>
        </div>
      </div>

      {/* Native <dialog>: showModal() traps focus, Esc closes it, and the
          browser returns focus to the button that opened it. */}
      {model.exit.confirm ? (
        <dialog
          ref={dialogRef}
          aria-labelledby="audio-end-title"
          className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-white/10 bg-[#11131c] p-6 text-white backdrop:bg-black/70"
        >
          <h2 id="audio-end-title" className="text-lg font-semibold">
            End this Lynk?
          </h2>
          <p className="mt-2 text-sm text-white/70">This ends the Lynk for everyone in it.</p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => dialogRef.current?.close()}
              className={`${DOCK_BUTTON} border-transparent bg-white/12 hover:bg-white/20`}
            >
              Keep going
            </button>
            <button
              type="button"
              onClick={() => {
                dialogRef.current?.close();
                exitOnce();
              }}
              className={DOCK_BUTTON}
              style={DANGER}
            >
              End for everyone
            </button>
          </div>
        </dialog>
      ) : null}
    </footer>
  );
}
