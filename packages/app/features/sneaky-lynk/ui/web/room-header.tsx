"use client";

import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createRoomHeaderStore, type RoomHeaderState } from "../../stores/room-header-store";
import { ArrowLeft, Flag, Hand, MoreHorizontal, Settings2, Share2, Users, Volume2, VolumeX } from "lucide-react";

import type { ConnectionFeedback } from "./room-status";
import { semantic } from "../../../../lib/theme/tokens";

type RoomHeaderProps = {
  title: string;
  connection: ConnectionFeedback;
  audioOnly?: boolean;
  onRetryMedia?: () => void;
  recoveryAction?: ReactNode;
  anonymous?: boolean;
  isHost: boolean;
  participantCount: number;
  raisedHandCount: number;
  timer?: ReactNode;
  event?: { title: string; id: string } | null;
  /** Which header-opened panel is docked beside the stage. Left undefined while
   *  panels are modal, where an open dialog already says so and the header is inert. */
  expandedPanel?: "participants" | "hands" | "devices" | null;
  onBack: () => void;
  onShare: () => void;
  onParticipants: () => void;
  onDevices: () => void;
  onHandQueue: () => void;
  onMuteAll: () => void;
  onUnmuteAll: () => void;
  onReport: () => void;
  onEvent: () => void;
};

const buttonStyle = "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/8 hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";

/** Keep title and controls in one row at every width. Only the title may shrink.
 * The room countdown has its own full-width row so no role can lose it to clipping.
 * Phones keep the roster and room actions in fixed positions. Guests have direct
 * Share access; hosts have the hand queue there and Share in Room actions.
 * Reporting is offered to every role, hosts included. */
export function RoomHeader(props: RoomHeaderProps) {
  const { title, connection, isHost, participantCount, raisedHandCount, timer, event } = props;
  const queueLabel = raisedHandCount ? `Review ${raisedHandCount} raised ${raisedHandCount === 1 ? "hand" : "hands"}` : "Review raised hands";
  const headerStoreRef = useRef<StoreApi<RoomHeaderState> | null>(null);
  if (headerStoreRef.current === null) headerStoreRef.current = createRoomHeaderStore();
  const headerStore = headerStoreRef.current;
  const open = useStore(headerStore, (s) => s.open);
  const placement = useStore(headerStore, (s) => s.placement);
  const { setOpen, toggle, setPlacement } = headerStore.getState();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const statusId = useId();
  const failure = connection.tone === "failed";
  const expanded = (panel: NonNullable<RoomHeaderProps["expandedPanel"]>) =>
    props.expandedPanel === undefined ? undefined : props.expandedPanel === panel;

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = buttonRef.current?.getBoundingClientRect();
      const main = rootRef.current?.closest("main");
      const room = main?.getBoundingClientRect();
      const dock = main?.querySelector("[data-room-controls]")?.getBoundingClientRect();
      if (!anchor || !room) return;
      const topBound = room.top + 8;
      const bottomBound = (dock?.top ?? room.bottom) - 8;
      const menu = menuRef.current;
      if (!menu) return;
      const height = Math.min(menu.scrollHeight + 2 * menu.clientTop, bottomBound - topBound);
      // Fixed positioning escapes the scrolling stage's clip, but stays inside
      // the protected room DOM/stacking context (never in a body/top-layer portal).
      setPlacement({ top: Math.max(topBound, Math.min(anchor.bottom + 8, bottomBound - height)),
        left: Math.max(room.left + 12, anchor.right - 224), maxHeight: Math.max(44, height) });
    };
    place();
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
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
    const wide = window.matchMedia("(min-width: 640px)");
    const onWide = () => { if (wide.matches) setOpen(false); };
    const onScroll = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    const scrollTarget = rootRef.current?.closest("main")?.querySelector("[data-room-content]");
    scrollTarget?.addEventListener("scroll", onScroll);
    wide.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      scrollTarget?.removeEventListener("scroll", onScroll);
      wide.removeEventListener("change", onWide);
    };
  }, [open, raisedHandCount, isHost, setOpen, setPlacement]);

  const select = (action: () => void) => {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
    action();
  };

  return (
    <header data-room-header className="relative z-40 grid shrink-0 grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-1.5 pb-2 sm:gap-2 [@media(max-height:500px)_and_(orientation:landscape)]:pb-1"
      style={{ paddingTop: "calc(var(--lynk-safe-top, env(safe-area-inset-top)) + 8px)", paddingLeft: "max(12px, env(safe-area-inset-left))", paddingRight: "max(12px, env(safe-area-inset-right))" }}>
      {props.recoveryAction ?? <button type="button" onClick={props.onBack} aria-label="Leave Lynk" aria-describedby={failure ? statusId : undefined} title={failure ? connection.detail : "Leave Lynk"} className={buttonStyle}><ArrowLeft size={20} /></button>}
      <div data-room-header-title className="relative flex min-w-0 flex-col items-start gap-0.5">
        <span className="flex w-full min-w-0 items-center gap-1.5">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: failure ? "#fb7185" : connection.tone === "pending" ? "#facc15" : semantic.primary }} />
          <span data-room-title title={title} className="min-w-0 truncate text-[15px] font-semibold">{title}</span>
          {isHost ? <span className="hidden shrink-0 rounded-md bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-blue-200 sm:inline">HOST</span> : null}
        </span>
        <span className="flex w-full min-w-0 items-center gap-1 text-xs text-white/60">
          <span id={statusId} data-room-connection={connection.tone} role="status" aria-live="polite" aria-atomic="true"
            className={`min-w-0 shrink truncate text-[10px] ${failure ? "text-rose-300" : ""}`} title={failure ? connection.detail : connection.label}>
            {props.onRetryMedia ? <><span aria-hidden="true" className="font-semibold text-cyan-200">{props.audioOnly ? "Retry audio" : "Retry media"}</span><span className="sr-only">Media connection unavailable.</span></> : connection.label}{props.anonymous ? " · Anon" : ""}
            {failure ? <span className="sr-only">. {connection.detail}</span> : null}
          </span>
          {isHost ? <span className="shrink-0 text-[9px] font-extrabold text-blue-200 sm:hidden">HOST</span> : null}
          {event ? <button type="button" data-lynk-event={event.id} onClick={props.onEvent} title={`Go to ${event.title}`}
            className="relative z-10 min-w-0 max-w-[32vw] truncate rounded-md bg-violet/25 px-1 py-0.5 text-[10px] font-semibold text-[#D9B8FF] hover:bg-violet/40">{event.title}</button> : null}
        </span>
        {props.onRetryMedia ? <button type="button" onClick={props.onRetryMedia} aria-label={props.audioOnly ? "Retry audio" : "Retry audio and video"} aria-describedby={statusId}
          title={props.audioOnly ? "Retry audio" : "Retry audio and video. If it still fails, try another network."} className="absolute inset-x-0 -inset-y-1 min-h-11 w-full rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200" /> : null}
      </div>
      <div data-room-header-actions className="flex shrink-0 items-center justify-end gap-1 sm:gap-1.5">
        {isHost && <button type="button" onClick={props.onHandQueue}
          aria-label={queueLabel} title={queueLabel} aria-expanded={expanded("hands")}
          className={`${buttonStyle} gap-1 sm:hidden ${raisedHandCount ? "text-gold" : ""}`}><Hand size={17} />{raisedHandCount > 0 && <span className="text-xs font-bold">{raisedHandCount}</span>}</button>}
        <button type="button" onClick={props.onShare} aria-label="Share invite link" title="Share invite link"
          className={isHost ? `${buttonStyle} max-sm:hidden` : buttonStyle}><Share2 size={16} /></button>
        <button type="button" onClick={props.onParticipants} aria-label="Participants" aria-expanded={expanded("participants")} title={`${participantCount} participants`} className={`${buttonStyle} relative`}>
          <Users size={17} /><span aria-hidden="true" className="absolute bottom-0.5 right-1 text-[10px] font-bold">{participantCount}</span>
        </button>
        <>
          <div className="hidden items-center gap-1.5 sm:flex">
            <button type="button" onClick={props.onDevices} aria-label={props.audioOnly ? "Audio settings" : "Audio and camera settings"} aria-expanded={expanded("devices")} title={props.audioOnly ? "Audio settings" : "Audio and camera settings"} className={buttonStyle}><Settings2 size={18} /></button>
            {isHost ? <>
            {raisedHandCount > 0 ? <button type="button" onClick={props.onHandQueue} aria-label={`${raisedHandCount} raised hands`} aria-expanded={expanded("hands")} className={`${buttonStyle} gap-0.5 text-magenta`}><Hand size={14} /><span className="text-xs font-bold">{raisedHandCount}</span></button> : null}
            <button type="button" onClick={props.onMuteAll} aria-label="Mute everyone" title="Mute everyone" className={`${buttonStyle} text-signal`}><VolumeX size={16} /></button>
            <button type="button" onClick={props.onUnmuteAll} aria-label="Let everyone unmute" title="Lift the mute — participants choose when to speak" className={buttonStyle}><Volume2 size={16} /></button>
            </> : null}
            <button type="button" onClick={props.onReport} aria-label="Report this Lynk" title="Report this Lynk" className={buttonStyle}><Flag size={16} /></button>
          </div>
          <div ref={rootRef} className="sm:hidden" onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
          }}>
            <button ref={buttonRef} type="button" aria-label="Room actions" title="Room actions"
              aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle} className={`${buttonStyle} relative`}>
              <MoreHorizontal size={20} />
            </button>
            {open ? <div ref={menuRef} id={menuId} role="group" aria-label="Room actions" style={placement}
              className="fixed z-30 w-56 overflow-y-auto overscroll-contain rounded-xl border border-white/15 bg-[#111522] p-1 shadow-xl">
              <button type="button" onClick={() => select(props.onDevices)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm hover:bg-white/10"><Settings2 size={16} />Audio &amp; camera</button>
              {isHost ? <>
              <button type="button" onClick={() => select(props.onShare)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm hover:bg-white/10"><Share2 size={16} />Share invite link</button>
              <button type="button" onClick={() => select(props.onMuteAll)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm text-[#FB7185] hover:bg-white/10"><VolumeX size={16} />Mute everyone</button>
              <button type="button" onClick={() => select(props.onUnmuteAll)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm hover:bg-white/10"><Volume2 size={16} />Let everyone unmute</button>
              </> : null}
              <button type="button" onClick={() => select(props.onReport)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm hover:bg-white/10"><Flag size={16} />Report this Lynk</button>
            </div> : null}
          </div>
        </>
      </div>
      {timer ? <div data-room-timer-row className="col-span-3 min-w-0 pt-1">{timer}</div> : null}
    </header>
  );
}
