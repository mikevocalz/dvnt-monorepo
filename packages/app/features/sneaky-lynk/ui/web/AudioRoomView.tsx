"use client";

/**
 * Audio Lynk presentation. The room still owns admission, roles and mic
 * intent; Fishjam still owns playback. Tiles never open or play devices.
 */
import { type ReactNode } from "react";
import { AudioLines, Hand, LogOut, MessageCircle, Mic, MicOff, MoreHorizontal, PhoneOff, RotateCcw, Users } from "lucide-react";

import { createGradientFlowAnimation, createGradientFlowKeyframes, createGradientFlowStyles } from "@dvnt/app/components/create-gradient.web";

import { SquareAvatar } from "./room-panels";
import { ReactionsPicker, type Tile } from "./room-stage";
import { audioDock, orderOnStage, peopleCount, type AudioDockInput } from "../audio-room";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#379ED8]";

const STAGE_STYLE = `
${createGradientFlowKeyframes}
@keyframes dvntAudioArrival {
  from { opacity: 0; transform: translateY(5px) scale(.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes dvntAudioVoice {
  0%, 100% { transform: scaleY(.52); }
  50% { transform: scaleY(1); }
}
.lynk-audio-tile { animation: dvntAudioArrival 220ms cubic-bezier(.22,1,.36,1) both; }
.lynk-audio-photo { width: var(--lynk-avatar-size); height: var(--lynk-avatar-size); }
.lynk-audio-photo > :first-child {
  width: 100% !important;
  height: 100% !important;
  font-size: calc(var(--lynk-avatar-size) * .39) !important;
}
.lynk-audio-host-frame {
  ${createGradientFlowStyles}
  animation: ${createGradientFlowAnimation};
  box-shadow: 0 0 17px rgba(138,64,207,.28);
}
.lynk-audio-voice-outline {
  opacity: 0;
  outline: 2px solid #9DEBFF;
  outline-offset: 3px;
  transition: opacity 130ms ease-out;
}
[data-speaking="true"] .lynk-audio-voice-outline { opacity: 1; }
.lynk-audio-meter > span { animation: dvntAudioVoice 680ms ease-in-out infinite; }
.lynk-audio-meter > span:nth-child(2) { animation-delay: -220ms; }
.lynk-audio-meter > span:nth-child(3) { animation-delay: -400ms; }
.lynk-audio-room-stage { container-type: inline-size; }
.lynk-audio-tile[data-audio-role="host"],
.lynk-audio-tile[data-audio-role="co-host"] { --lynk-avatar-size: 70px; width: 92px; }
.lynk-audio-tile[data-audio-role="speaker"] { --lynk-avatar-size: 58px; width: 82px; }
.lynk-audio-tile[data-audio-role="listener"] { --lynk-avatar-size: 44px; width: 63px; }
@container (min-width: 380px) {
  .lynk-audio-tile[data-audio-role="host"],
  .lynk-audio-tile[data-audio-role="co-host"] { --lynk-avatar-size: 82px; width: 104px; }
  .lynk-audio-tile[data-audio-role="speaker"] { --lynk-avatar-size: 68px; width: 92px; }
  .lynk-audio-tile[data-audio-role="listener"] { --lynk-avatar-size: 48px; width: 68px; }
}
@container (min-width: 620px) {
  .lynk-audio-tile[data-audio-role="host"],
  .lynk-audio-tile[data-audio-role="co-host"] { --lynk-avatar-size: 92px; width: 120px; }
  .lynk-audio-tile[data-audio-role="speaker"] { --lynk-avatar-size: 74px; width: 104px; }
  .lynk-audio-tile[data-audio-role="listener"] { --lynk-avatar-size: 52px; width: 76px; }
}
@media (prefers-reduced-motion: reduce) {
  .lynk-audio-tile, .lynk-audio-host-frame, .lynk-audio-meter > span { animation: none; }
  .lynk-audio-voice-outline { transition: none; }
}
@media (forced-colors: active) {
  .lynk-audio-host-frame { outline: 1px solid ButtonText; }
  .lynk-audio-voice-outline { outline-color: Highlight; }
  .lynk-audio-meter > span { background: ButtonText; forced-color-adjust: none; }
}
`;

function SpeakingMeter() {
  return (
    <span data-lynk-audio-meter aria-hidden="true" className="lynk-audio-meter flex h-3 items-center gap-[2px]">
      <span className="h-[7px] w-[2px] rounded-full bg-current" />
      <span className="h-3 w-[2px] rounded-full bg-current" />
      <span className="h-[9px] w-[2px] rounded-full bg-current" />
    </span>
  );
}

function StageProfile({ children, action, busy, name }: {
  children: ReactNode; action?: () => void; busy: boolean; name: string;
}) {
  if (!action) return <>{children}</>;
  return (
    <button type="button" aria-label={`Manage ${name}`} aria-haspopup="dialog" disabled={busy}
      onClick={action} className={`relative flex min-h-11 min-w-11 items-center justify-center rounded-[18px] transition hover:bg-white/10 disabled:opacity-60 ${FOCUS}`}>
      {children}
      <span aria-hidden="true" className="pointer-events-none absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-md border border-[#9DEBFF]/25 bg-[#242c3d] text-[#C3F2FF]">
        <MoreHorizontal size={13} />
      </span>
    </button>
  );
}

function Speaker({ tile, action, busy = false }: { tile: Tile; action?: () => void; busy?: boolean }) {
  const muted = !tile.isMicOn;
  // Ignore lingering activity after mute, stream loss, or a role change.
  const speaking = !muted && !!tile.isSpeaking;
  const role = tile.isHost ? "host" : tile.isCoHost ? "co-host" : "speaker";
  const leadership = role !== "speaker";
  return (
    <li
      data-tile={tile.isLocal ? "local" : tile.key}
      data-audio-role={role}
      data-speaking={speaking ? "true" : "false"}
      className="lynk-audio-tile flex min-w-0 flex-col items-center text-center"
    >
      <StageProfile action={action} busy={busy} name={tile.name}>
      <span
        aria-hidden="true"
        className={`relative isolate rounded-[16px] p-[2px] ${leadership ? "lynk-audio-host-frame" : "bg-white/12"}`}
      >
        <span className="lynk-audio-voice-outline pointer-events-none absolute inset-0 rounded-[16px]" />
        <span className="lynk-audio-photo relative block overflow-hidden rounded-[14px] border-2 border-[#111320] bg-[#111320]">
          <SquareAvatar uri={tile.avatar} name={tile.name} size={92} />
        </span>
        {speaking || muted ? (
          <span className={`absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-[8px] border-2 border-[#111320] ${speaking ? "bg-[#9DEBFF] text-[#06212e]" : "bg-[#292c3c] text-white/90"}`}>
            {speaking ? <SpeakingMeter /> : <MicOff size={13} strokeWidth={2.2} />}
          </span>
        ) : null}
      </span>
      </StageProfile>
      <span title={tile.name} className="mt-2.5 line-clamp-2 w-full min-w-0 text-[13px] font-semibold leading-[1.25] text-white [overflow-wrap:anywhere]">
        {tile.name}
      </span>
      <span className={`mt-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-4 ${leadership ? "bg-[#9DEBFF]/10 text-[#C3F2FF]" : "text-white/70"}`}>
        {role === "host" ? "Host" : role === "co-host" ? "Co-host" : "Speaker"}
        {/* Not a live region: speech updates must not interrupt the room. */}
        <span className="sr-only">{speaking ? ", speaking" : muted ? ", microphone off" : ", microphone on"}</span>
      </span>
    </li>
  );
}

function Listener({ tile, action, busy = false }: { tile: Tile; action?: () => void; busy?: boolean }) {
  return (
    <li data-listener={tile.key} data-audio-role="listener" className="lynk-audio-tile flex min-w-0 flex-col items-center gap-1.5 text-center">
      <StageProfile action={action} busy={busy} name={tile.name}>
      <span aria-hidden="true" className="relative block">
        <span className="lynk-audio-photo block overflow-hidden rounded-xl">
          <SquareAvatar uri={tile.avatar} name={tile.name} size={52} />
        </span>
        {tile.isHandRaised ? (
          <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-md border-2 border-[#111320] bg-[#FF5BFC] text-[#111320]">
            <Hand size={11} />
          </span>
        ) : null}
      </span>
      </StageProfile>
      <span title={tile.name} className="line-clamp-2 w-full text-xs leading-4 text-white/75 [overflow-wrap:anywhere]">
        {tile.name}
        {tile.isHandRaised ? <span className="sr-only">, hand raised</span> : null}
      </span>
    </li>
  );
}

function SectionHeading({ id, icon, label, count }: { id: string; icon: ReactNode; label: string; count: number }) {
  return (
    <h2 id={id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-white">
      <span className="text-[#9DEBFF]">{icon}</span>
      {label}
      <span className="ml-auto shrink-0 rounded-md bg-white/[0.06] px-2 py-0.5 text-xs font-medium tabular-nums text-white/75">
        {peopleCount(count)}
      </span>
    </h2>
  );
}

export function AudioRoomStage({ onStage, listening, onRequestStageRole, pendingRoleChanges }: {
  onStage: readonly Tile[];
  listening: readonly Tile[];
  onRequestStageRole?: (tile: Tile, next: "speaker" | "listener") => void;
  pendingRoleChanges?: ReadonlySet<string>;
}) {
  const ordered = orderOnStage(onStage);
  const hosts = ordered.filter((tile) => tile.isHost || tile.isCoHost);
  const speakers = ordered.filter((tile) => !tile.isHost && !tile.isCoHost);
  return (
    <section aria-label="People in this Lynk" data-audio-room="stage" className="flex-1 pb-6 pt-3 pl-[max(12px,env(safe-area-inset-left))] pr-[max(12px,env(safe-area-inset-right))] sm:pt-5">
      <style>{STAGE_STYLE}</style>
      <div className="lynk-audio-room-stage mx-auto flex w-full max-w-3xl flex-col gap-3">
        <div role="group" aria-labelledby="audio-on-stage" className="rounded-[20px] border border-white/10 bg-[#10121d] px-3 py-3 sm:px-5 sm:py-4">
          <SectionHeading id="audio-on-stage" icon={<AudioLines aria-hidden size={17} />} label="On stage" count={ordered.length} />
          {hosts.length > 0 ? (
            <div role="group" aria-labelledby="audio-hosts" className="mt-3 rounded-xl border border-[#9DEBFF]/10 bg-linear-to-br from-[#292343] via-[#1c1d30] to-[#141d2c] px-1 pb-3 pt-2.5 sm:pb-4">
              <h3 id="audio-hosts" className="text-center text-[10px] font-semibold uppercase tracking-[.16em] text-[#C3F2FF]">
                {hosts.length === 1 ? "Room host" : "Room hosts"}
              </h3>
              <ul className="mt-2.5 flex flex-wrap justify-center gap-x-1 gap-y-3 sm:gap-x-3">
                {hosts.map((tile) => <Speaker key={tile.key} tile={tile} />)}
              </ul>
            </div>
          ) : null}
          <div role="group" aria-labelledby="audio-speakers" className="mt-3">
            <h3 id="audio-speakers" className="text-[11px] font-semibold uppercase tracking-[.12em] text-white/70">Speakers</h3>
            {speakers.length > 0 ? (
              <ul className="mt-2.5 flex flex-wrap justify-center gap-x-1 gap-y-3 sm:gap-x-3">
                {speakers.map((tile) => <Speaker key={tile.key} tile={tile}
                  action={onRequestStageRole && !tile.isLocal ? () => onRequestStageRole(tile, "listener") : undefined}
                  busy={pendingRoleChanges?.has(tile.key)} />)}
              </ul>
            ) : (
              <p className="mt-1 text-xs leading-5 text-white/65">No guest speakers yet.</p>
            )}
          </div>
        </div>

        <div role="group" aria-labelledby="audio-listening" className="rounded-[20px] border border-white/[0.08] bg-white/[0.025] px-3 py-3 sm:px-5 sm:py-4">
          <SectionHeading id="audio-listening" icon={<Users aria-hidden size={17} />} label="Listening" count={listening.length} />
          {listening.length > 0 ? (
            <>
              {onRequestStageRole ? <p className="mt-1.5 text-xs leading-5 text-white/70">Select a listener’s photo to make them a speaker.</p> : null}
              <ul className="mt-3 flex flex-wrap justify-center gap-x-1 gap-y-3 sm:gap-x-2">
                {listening.map((tile) => <Listener key={tile.key} tile={tile}
                  action={onRequestStageRole && !tile.isLocal ? () => onRequestStageRole(tile, "speaker") : undefined}
                  busy={pendingRoleChanges?.has(tile.key)} />)}
              </ul>
            </>
          ) : (
            <p className="mt-2 text-xs leading-5 text-white/65">No listeners yet.</p>
          )}
        </div>
      </div>
    </section>
  );
}

// ── Dock ──────────────────────────────────────────────────────────────────

const SECONDARY = `flex min-h-14 w-12 shrink-0 min-[480px]:w-[4.25rem] flex-col items-center justify-center gap-0.5 rounded-xl border px-2 text-[11px] font-medium transition-colors disabled:opacity-60 ${FOCUS}`;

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
  onRetryAudio,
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
  onRetryAudio?: () => void;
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
  if (primary.kind === "retry") {
    disc = "bg-[#379ED8] text-[#06070d]";
    icon = <RotateCcw size={22} />;
  } else if (primary.kind === "hand") {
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
      <div className="mx-auto flex w-full max-w-md items-stretch justify-center gap-1.5 min-[480px]:gap-2">
        <button
          type="button"
          // The accessible name is the visible text ("Mic on, Tap to mute").
          // No aria-pressed: the status line already says what is true.
          onClick={primary.kind === "mic" ? onToggleMic : primary.kind === "retry" ? onRetryAudio : onToggleHand}
          disabled={isLeaving || (primary.kind === "retry" && !onRetryAudio) ||
            (primary.kind === "mic" && state.audioConnection === "pending" && !state.micRequested)}
          data-audio-primary={primary.kind}
          className={`flex min-h-14 min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] p-1.5 min-[480px]:w-48 min-[480px]:flex-none min-[480px]:gap-3 min-[480px]:py-2 min-[480px]:pl-2 min-[480px]:pr-4 text-left transition-colors hover:bg-white/[0.08] disabled:opacity-60 ${FOCUS}`}
        >
          <span aria-hidden className={`flex size-9 shrink-0 items-center justify-center rounded-full min-[480px]:size-11 ${disc}`}>
            {icon}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className={`line-clamp-2 text-[13px] font-semibold leading-tight min-[480px]:text-[15px] ${statusTone}`}>{primary.status}</span>
            <span className="sr-only min-[420px]:not-sr-only min-[420px]:line-clamp-1 text-xs text-white/60">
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
        <span className="flex w-12 shrink-0 justify-center min-[480px]:w-[4.25rem] [&>div]:w-full [&>div>button]:min-h-14 [&>div>button]:w-full">
          <ReactionsPicker onSend={onReact} overlayOpen={overlayOpen} />
        </span>
        <button
          type="button"
          onClick={onLeave}
          disabled={isLeaving}
          aria-label={isLeaving ? "Leaving Lynk" : state.isHost ? "End this Lynk" : "Leave Lynk"}
          className={`${SECONDARY} ${state.isHost
            ? "border-[#FF6272]/35 bg-[#FF445A]/15 text-[#FFBEC6] hover:bg-[#FF445A]/25"
            : "border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/10"}`}
        >
          {state.isHost ? <PhoneOff aria-hidden size={18} /> : <LogOut aria-hidden size={18} />}
          {isLeaving ? "Leaving" : model.exit.label}
        </button>
      </div>
    </footer>
  );
}
