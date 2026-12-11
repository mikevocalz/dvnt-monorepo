"use client";

/**
 * Sneaky Lynk, audio-only preview (web). Presentation only.
 *
 * Renders inside `RoomInner`, below the Fishjam conference that owns the
 * session. Remote audio plays from the conference's own <audio> elements
 * (lib/lynk/FishjamConference.web.tsx), never from a tile, so this view can
 * replace the stage without touching who is heard. Every action is a handler
 * `RoomInner` already had: toggleMic, toggleHand, the chat panel, and
 * requestLeave, which already asks a host before ending the Lynk.
 *
 * Layout follows the brief's anchors: Irwan Aditama's room screen for the
 * hierarchy (bigger people on stage, a denser audience, the speak control
 * docked wide on the left) and X Spaces for the interaction (role under every
 * name, the request state in the same slot, Leave always in reach). Colours
 * are the Sneaky Lynk web room's own (room.web.tsx, room-panels.tsx): #379ED8
 * accent, #090b15 dock, signal red to leave, magenta for raised hands, gold
 * for a host-held mute. Copy follows docs/04-glossary.md.
 */

import { useMemo, type ReactNode } from "react";
import { AudioLines, Hand, LogOut, MessageCircle, Mic, MicOff, PhoneOff, Users } from "lucide-react";

import { SquareAvatar } from "./room-panels";
import { ReactionsPicker, type Tile } from "./room-stage";
import { audioDock, orderOnStage, peopleCount, type AudioDockInput } from "../audio-room";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#379ED8]";

// ── On stage and listening ─────────────────────────────────────────────────

function Speaker({ tile }: { tile: Tile }) {
  const speaking = !!tile.isSpeaking;
  const role = tile.isHost ? "Host" : tile.isCoHost ? "Co-host" : "Speaker";
  const muted = !tile.isMicOn;
  return (
    <li
      data-tile={tile.isLocal ? "local" : tile.key}
      data-speaking={speaking ? "true" : "false"}
      className="flex w-[6.5rem] flex-col items-center text-center sm:w-[7.5rem]"
    >
      {/* Speaking: a 2px outline outside the photo, so nothing pulses and the
          layout never moves when the speaker changes. */}
      <span
        className={`relative block rounded-xl outline outline-2 outline-offset-[3px] motion-safe:transition-[outline-color] motion-safe:duration-200 ${
          speaking ? "outline-[#379ED8] forced-colors:outline-[Highlight]" : "outline-transparent"
        }`}
      >
        <span className="block sm:hidden">
          <SquareAvatar uri={tile.avatar} name={tile.name} size={88} />
        </span>
        <span className="hidden sm:block">
          <SquareAvatar uri={tile.avatar} name={tile.name} size={100} />
        </span>
      </span>
      <span className="mt-2.5 flex w-full min-w-0 items-center justify-center gap-1">
        <span title={tile.name} className="truncate text-[15px] font-semibold leading-tight text-white">
          {tile.name}
        </span>
        {muted ? <MicOff aria-hidden size={13} className="shrink-0 text-white/60" /> : null}
      </span>
      <span className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/60">
        {speaking ? <AudioLines aria-hidden size={12} className="text-[#379ED8]" /> : null}
        {role}
        {/* Read with the name, never announced: a live region here would talk
            over the Lynk on every change of speaker. */}
        <span className="sr-only">
          {speaking ? ", speaking" : ""}
          {muted ? ", microphone off" : ""}
        </span>
      </span>
    </li>
  );
}

function Listener({ tile }: { tile: Tile }) {
  const handRaised = !!tile.isHandRaised;
  return (
    <li data-listener={tile.key} className="flex w-[4.25rem] flex-col items-center gap-1.5 text-center sm:w-[4.75rem]">
      <span aria-hidden className="relative block">
        <SquareAvatar uri={tile.avatar} name={tile.name} size={56} />
        {handRaised ? (
          <span className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-lg border-2 border-[#06070d] bg-[#FF5BFC] text-[#06070d]">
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
    <h2 id={id} className="mb-4 flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/60">
      {icon}
      <span className="whitespace-nowrap">{label}</span>
      <span className="whitespace-nowrap font-normal normal-case tracking-normal text-white/60">{peopleCount(count)}</span>
    </h2>
  );
}

/**
 * The people in the Lynk: on stage (can speak) and listening. Fixed tile
 * widths in a centred wrap, so 1, 2, 3 or a partial last row stay balanced
 * and nothing stretches.
 */
export function AudioRoomStage({
  onStage,
  listening,
}: {
  onStage: readonly Tile[];
  listening: readonly Tile[];
}) {
  const ordered = useMemo(() => orderOnStage(onStage), [onStage]);
  return (
    <section aria-label="People in this Lynk" data-audio-room="stage" className="flex-1 px-4 pb-8 pt-6">
      <div className="mx-auto w-full max-w-3xl">
        <div role="group" aria-labelledby="audio-on-stage">
          <SectionHeading id="audio-on-stage" icon={<AudioLines aria-hidden size={13} />} label="On stage" count={ordered.length} />
          <ul className="flex flex-wrap justify-center gap-x-3 gap-y-6 sm:gap-x-6">
            {ordered.map((tile) => (
              <Speaker key={tile.key} tile={tile} />
            ))}
          </ul>
        </div>

        {listening.length > 0 ? (
          <div role="group" aria-labelledby="audio-listening" className="mt-9 border-t border-white/8 pt-6">
            <SectionHeading id="audio-listening" icon={<Users aria-hidden size={13} />} label="Listening" count={listening.length} />
            <ul className="flex flex-wrap justify-center gap-x-2 gap-y-4 sm:gap-x-3">
              {listening.map((tile) => (
                <Listener key={tile.key} tile={tile} />
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}

// ── Dock ──────────────────────────────────────────────────────────────────

const SECONDARY = `flex min-h-14 min-w-14 flex-1 min-[400px]:flex-none flex-col items-center justify-center gap-0.5 rounded-xl border px-2 text-[11px] font-medium transition-colors disabled:opacity-60 ${FOCUS}`;

/**
 * The left control shows state first, then what a tap does ("Mic on / Tap to
 * mute"), so a word is never mistaken for a state when it is a command. It is
 * the microphone for people on stage and the hand for people listening.
 */
export function AudioRoomDock({
  state,
  isChatOpen,
  isLeaving,
  overlayOpen,
  onToggleMic,
  onToggleHand,
  onToggleChat,
  onLeave,
  onReact,
}: {
  state: AudioDockInput;
  isChatOpen: boolean;
  isLeaving: boolean;
  overlayOpen: boolean;
  onToggleMic: () => void;
  onToggleHand: () => void;
  onToggleChat: () => void;
  /** RoomInner's requestLeave: a host gets its End this Lynk? dialog. */
  onLeave: () => void;
  onReact: (emoji: string) => void;
}) {
  const model = audioDock(state);
  const primary = model.primary;

  let disc: string;
  let icon: ReactNode;
  let statusTone = "text-white";
  if (primary.kind === "hand") {
    disc = primary.pressed ? "bg-[#FF5BFC] text-[#06070d]" : "bg-[#379ED8] text-[#06070d]";
    statusTone = primary.pressed ? "text-[#FF5BFC]" : "text-white";
    icon = <Hand size={22} />;
  } else if (primary.locked) {
    disc = "bg-[#F5C518]/15 text-[#F5C518] ring-1 ring-[#F5C518]/50";
    statusTone = "text-[#F5C518]";
    icon = <MicOff size={22} />;
  } else if (primary.pressed) {
    disc = "bg-[#379ED8] text-[#06070d]";
    statusTone = "text-[#379ED8]";
    icon = <Mic size={22} />;
  } else {
    disc = "bg-white/10 text-white ring-1 ring-white/20";
    icon = <MicOff size={22} />;
  }

  return (
    <footer
      data-room-controls
      data-audio-room="dock"
      className="relative z-30 shrink-0 border-t border-white/8 bg-[#090b15]/95 pt-2"
      style={{
        paddingBottom: "calc(var(--lynk-safe-bottom, env(safe-area-inset-bottom)) + 8px)",
        paddingLeft: "max(12px, env(safe-area-inset-left))",
        paddingRight: "max(12px, env(safe-area-inset-right))",
      }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-stretch gap-2 min-[400px]:flex-nowrap">
        <button
          type="button"
          // The accessible name is the visible text ("Mic on, Tap to mute").
          // No aria-pressed: the status line already says what is true.
          onClick={primary.kind === "mic" ? onToggleMic : onToggleHand}
          disabled={isLeaving}
          data-audio-primary={primary.kind}
          className={`flex min-h-14 min-w-0 basis-full items-center gap-3 min-[400px]:flex-1 min-[400px]:basis-0 rounded-xl border border-white/10 bg-white/[0.04] py-2 pl-2 pr-4 text-left transition-colors hover:bg-white/[0.08] disabled:opacity-60 ${FOCUS}`}
        >
          <span aria-hidden className={`flex size-11 shrink-0 items-center justify-center rounded-full ${disc}`}>
            {icon}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className={`truncate text-[15px] font-semibold leading-tight ${statusTone}`}>{primary.status}</span>
            <span className="truncate text-xs text-white/60">
              <span className="sr-only">, </span>
              {primary.hint}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-pressed={isChatOpen}
          onClick={onToggleChat}
          className={`${SECONDARY} ${isChatOpen ? "border-[#379ED8]/60 bg-[#379ED8]/15 text-white" : "border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/[0.1]"}`}
        >
          <MessageCircle aria-hidden size={18} />
          Chat
        </button>
        <span className="flex flex-1 justify-center min-[400px]:flex-none">
          <ReactionsPicker onSend={onReact} overlayOpen={overlayOpen} />
        </span>
        <button
          type="button"
          onClick={onLeave}
          disabled={isLeaving}
          aria-label={isLeaving ? "Leaving Lynk" : state.isHost ? "End this Lynk" : "Leave Lynk"}
          className={`${SECONDARY} border-[#FC253A] bg-[#FC253A] text-[#06070d] hover:opacity-90`}
        >
          {state.isHost ? <PhoneOff aria-hidden size={18} /> : <LogOut aria-hidden size={18} />}
          {isLeaving ? "Leaving" : model.exit.label}
        </button>
      </div>
    </footer>
  );
}
