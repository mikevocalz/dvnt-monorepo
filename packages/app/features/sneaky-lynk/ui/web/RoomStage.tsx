"use client";

import { useCallback, useEffect, useId, useMemo, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createSpeechHoldStore, type SpeechHoldState } from "../../stores/speech-hold-store";
import { createMeasuredSizeStore, type MeasuredSizeState, type Size } from "../../stores/measured-size-store";
import { createDisclosureStore, type DisclosureState } from "../../stores/disclosure-store";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Pin, PinOff, Users } from "lucide-react";
import { PIN_LIMIT, VIEW_LABELS, type LayoutOutput, type SimulcastLayer, type TileRadius, type TileRole, type ViewName } from "../room-layout";
import { buildStageModel, layerRequests, pageText, videoIds, type StageModel } from "../room-stage-model";
import { EMPTY_SPEECH, nextChipSpeaker, nextMainSpeaker, recentSpeakerIds, recordSpeech, type SpeechState } from "../speech-hold";
import { useRoomUIStore } from "../../stores/room-ui-store";
import { useRoomViewStore, useViewPrefs } from "../../stores/room-view-store";
import { STAGE_TOKEN_VARS, StageTile, TILE_CONTROL_REVEAL, type Tile } from "./room-stage";
import { tileLabel } from "./tile-label";
import { speakingIds, tilesToPeople } from "./stage-wiring";

const VIEW_ORDER: readonly ViewName[] = ["stage", "speaker", "grid"];
/** Height of the row above the tiles that holds the view control and the speaker chip. */
const TOP_BAR = 52;
const RADIUS_CLASS: Readonly<Record<TileRadius, string>> = { md: "rounded-lg", lg: "rounded-xl", xl: "rounded-2xl" };
/** A horizontal touch drag this long turns the page. */
const SWIPE_PX = 60;
/** Re-check the speech holds this often while anyone is speaking or recently spoke. */
const SPEECH_TICK_MS = 250;

type Rect = { x: number; y: number; width: number; height: number };
type Placed = { box: CSSProperties; radius: TileRadius; role: TileRole; onPage: true; floating: boolean } | { onPage: false };

/**
 * Speaker view's main tile and the off-page chip, from the speaking flags on
 * the tiles, run through the 1.5 s in / 1 s out holds in speech-hold.ts.
 */
function useSpeechHold(tiles: readonly Tile[], selfKey: string) {
  const speaking = speakingIds(tiles, selfKey).join("\n");
  const presentKey = tiles.map((tile) => tile.key).join("\n");
  const fallback = tiles.find((tile) => tile.isHost && tile.key !== selfKey)?.key ?? null;
  const speech = useRef<SpeechState>(EMPTY_SPEECH);
  const holdStoreRef = useRef<StoreApi<SpeechHoldState> | null>(null);
  if (holdStoreRef.current === null) holdStoreRef.current = createSpeechHoldStore();
  const holdStore = holdStoreRef.current;
  const held = useStore(holdStore, (s) => s.held);

  const evaluate = useCallback((ids: string[]) => {
    const now = Date.now();
    speech.current = recordSpeech(speech.current, ids, now);
    const present = presentKey ? presentKey.split("\n") : [];
    holdStore.getState().hold((previous) => {
      const main = nextMainSpeaker(previous.main, speech.current, now, { present, fallback, selfId: selfKey });
      const chip = nextChipSpeaker(previous.chip, speech.current, now, { present, selfId: selfKey });
      const recent = recentSpeakerIds(speech.current);
      return main === previous.main && chip === previous.chip && recent.join("\n") === previous.recent.join("\n")
        ? previous : { main, chip, recent };
    });
  }, [presentKey, fallback, selfKey, holdStore]);

  useEffect(() => {
    const ids = speaking ? speaking.split("\n") : [];
    evaluate(ids);
    // The holds depend on elapsed time, so keep checking while anything is open or recent.
    const timer = setInterval(() => {
      if (Object.keys(speech.current.open).length === 0 && speech.current.closed.length === 0) return;
      evaluate(ids);
    }, SPEECH_TICK_MS);
    return () => clearInterval(timer);
  }, [speaking, evaluate]);
  return held;
}

function boxStyle(box: Rect, top: number): CSSProperties {
  return { position: "absolute", left: box.x, top: box.y + top, width: box.width, height: box.height };
}

function stripRect(layout: LayoutOutput, x: number): Rect | null {
  const strip = layout.filmstrip;
  if (!strip) return null;
  // The strip does not scroll here: people past its right edge stay off screen.
  if (x + strip.tile.width > strip.box.width + 0.5) return null;
  return { x: strip.box.x + x, y: strip.box.y, width: strip.tile.width, height: strip.tile.height };
}

/** Where each person's media card goes on this page. People not drawn stay mounted but hidden. */
function placements(layout: LayoutOutput, top: number): Map<string, Placed> {
  const out = new Map<string, Placed>();
  for (const tile of layout.tiles) {
    out.set(tile.id, { box: boxStyle(tile, top), radius: tile.radius, role: tile.role, onPage: true, floating: tile.role === "self-float" });
  }
  for (const item of layout.filmstrip?.items ?? []) {
    if (item.kind !== "person" || item.showsAvatar || out.has(item.id)) continue;
    const rect = stripRect(layout, item.x);
    if (rect) out.set(item.id, { box: boxStyle(rect, top), radius: "md", role: "guest", onPage: true, floating: false });
  }
  return out;
}

/**
 * The web Sneaky Lynk stage, laid out by the shared layout module
 * (room-layout.ts through room-stage-model.ts). Every media card is a sibling
 * under one keyed parent: changing page, view, pins or size only moves or
 * hides cards and never remounts a video element. Remote audio plays from the
 * conference's own <audio> elements, so hiding a card never silences anyone.
 */
export function RoomStage({ tiles, selfUserId, videoPanelKey, onVideoPanelChange, onReceivePlan, onSeeEveryone, isEvent = false, hostDefault = null }: {
  tiles: Tile[];
  /** A Sneaky Lynk event room: opens in the Hosts view unless the person chose another. */
  isEvent?: boolean;
  /** The host's "Use this view for everyone" choice, if any. */
  hostDefault?: ViewName | null;
  /** Signed-in user id. View choices are remembered per user. */
  selfUserId?: string | null;
  videoPanelKey?: string | null;
  onVideoPanelChange?: (key: string | null) => void;
  /** Simulcast layer wanted per remote tile key. Tiles outside the decode list get "low". */
  onReceivePlan?: (requests: Array<{ id: string; layer: SimulcastLayer }>) => void;
  /** The Speaker filmstrip's last tile opens People. */
  onSeeEveryone?: () => void;
}) {
  const sizeStoreRef = useRef<StoreApi<MeasuredSizeState<Size>> | null>(null);
  if (sizeStoreRef.current === null) sizeStoreRef.current = createMeasuredSizeStore<Size>({ width: 0, height: 0 });
  const sizeStore = sizeStoreRef.current;
  const measured = useStore(sizeStore, (s) => s.size);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const prefsUser = selfUserId || "anonymous";
  const prefs = useViewPrefs(prefsUser);
  const page = useRoomViewStore((state) => state.page);
  const pins = useRoomViewStore((state) => state.pins);
  const setPage = useRoomViewStore((state) => state.setPage);
  const setView = useRoomViewStore((state) => state.setView);
  const togglePin = useRoomViewStore((state) => state.togglePin);
  const tileControlsKey = useRoomUIStore((state) => state.tileControlsKey);
  const setTileControlsKey = useRoomUIStore((state) => state.setTileControlsKey);
  const selfKey = tiles.find((tile) => tile.isLocal)?.key ?? "local";
  const group = tiles.length > 2;
  const topBar = group ? TOP_BAR : 0;
  const held = useSpeechHold(tiles, selfKey);
  const previous = useRef<StageModel | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const box = root.getBoundingClientRect();
      const width = Math.round(box.width);
      const height = Math.round(box.height);
      sizeStore.getState().measure(width, height);
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [sizeStore]);

  const people = useMemo(() => tilesToPeople(tiles), [tiles]);
  const model = useMemo(() => buildStageModel({
    stage: { width: measured.width, height: Math.max(0, measured.height - topBar) },
    people,
    selfId: selfKey,
    prefs,
    hostDefault,
    isEvent,
    page,
    pins,
    spotlight: [],
    platform: "web",
    mainSpeakerId: held.main,
    chipSpeakerId: held.chip,
    recentSpeakers: held.recent,
    // The last committed model, so speech alone never reorders tiles.
    previousOrder: previous.current?.order ?? null,
    previousView: previous.current?.view ?? null,
  }), [measured.width, measured.height, topBar, people, selfKey, prefs, hostDefault, isEvent, page, pins, held]);
  useEffect(() => { previous.current = model; }, [model]);
  const { layout, view } = model;
  const pages = layout.pages;
  const currentPage = pages?.current ?? 0;
  const pageCount = pages?.count ?? 1;
  const placed = useMemo(() => placements(layout, topBar), [layout, topBar]);
  const decodeSet = useMemo(() => videoIds(layout, selfKey), [layout, selfKey]);
  const byKey = useMemo(() => new Map(tiles.map((tile) => [tile.key, tile])), [tiles]);

  // Keep the stored page equal to the page on screen after people leave.
  useEffect(() => { if (pages && pages.current !== page) setPage(pages.current); }, [pages, page, setPage]);

  const remoteKeys = tiles.filter((tile) => !tile.isLocal).map((tile) => tile.key);
  const planKey = layerRequests(layout, remoteKeys).map(({ id, layer }) => `${id}=${layer}`).join("\n");
  useEffect(() => {
    if (!onReceivePlan) return;
    onReceivePlan(planKey ? planKey.split("\n").map((line) => {
      const at = line.lastIndexOf("=");
      return { id: line.slice(0, at), layer: line.slice(at + 1) as SimulcastLayer };
    }) : []);
  }, [planKey, onReceivePlan]);

  const goToPage = (next: number) => {
    const target = Math.max(0, Math.min(pageCount - 1, next));
    // The focused card may be about to go inert, so keep focus on the stage.
    const active = document.activeElement?.closest<HTMLElement>("[data-stage-card]");
    if (active && stageRef.current?.contains(active)) stageRef.current.focus({ preventScroll: true });
    setPage(target);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !pages) return;
    if (event.key === "ArrowRight" || event.key === "PageDown") { event.preventDefault(); goToPage(currentPage + 1); }
    if (event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); goToPage(currentPage - 1); }
    if (event.key === "Home") { event.preventDefault(); goToPage(0); }
    if (event.key === "End") { event.preventDefault(); goToPage(pageCount - 1); }
  };
  const swipeFrom = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  const offPage = layout.offPageSpeaker;
  const chip = offPage ? byKey.get(offPage.id) : undefined;
  const goToSpeaker = () => {
    if (!offPage) return;
    goToPage(offPage.page);
    requestAnimationFrame(() => {
      stageRef.current?.querySelector<HTMLElement>(`[data-stage-card="${CSS.escape(offPage.id)}"]`)?.focus({ preventScroll: true });
    });
  };

  return (
    <div ref={rootRef} data-room-stage className="relative flex min-h-0 w-full flex-1 flex-col">
      <p id={helpId} className="sr-only">
        Pins and video framing only change your view. Audio continues from people on other pages.
        {pages ? " Use the left and right arrow keys to change pages. Home goes to the first page and End to the last." : ""}
      </p>
      {group ? (
        <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-end" style={{ height: TOP_BAR - 8 }}>
          {chip && offPage ? (
            <button
              type="button"
              onClick={goToSpeaker}
              aria-label={`${chip.name} is speaking. Go to page ${offPage.page + 1}`}
              className="absolute left-1/2 flex h-11 max-w-[55%] -translate-x-1/2 items-center gap-2 rounded-full bg-[rgba(8,10,18,0.72)] px-3 text-xs font-semibold text-white backdrop-blur focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]"
            >
              <span aria-hidden="true" className="h-6 w-6 shrink-0 overflow-hidden rounded-full bg-white/10 ring-2 ring-[#379ED8]">
                {chip.avatar ? <img src={chip.avatar} alt="" className="h-full w-full object-cover" /> : null}
              </span>
              <span className="truncate">{chip.name} is speaking</span>
            </button>
          ) : null}
          <ViewMenu view={view} onChoose={(next) => setView(prefsUser, next)} />
        </div>
      ) : null}
      <div
        ref={stageRef}
        data-stage-mode={layout.mode}
        data-stage-view={view}
        data-stage-count={tiles.length}
        data-stage-page={currentPage}
        data-stage-pages={pageCount}
        tabIndex={group ? 0 : undefined}
        role={group ? "region" : undefined}
        aria-label={group ? `Stage, ${VIEW_LABELS[view]} view` : undefined}
        aria-describedby={group ? helpId : undefined}
        aria-keyshortcuts={pages ? "ArrowLeft ArrowRight PageUp PageDown Home End" : undefined}
        onKeyDown={onKeyDown}
        // Leave vertical pan and pinch zoom to the browser. On a paged stage,
        // claiming horizontal drags prevents mobile browsers from cancelling
        // the pointer before the app can turn the page.
        style={pages ? { ...STAGE_TOKEN_VARS, touchAction: "pan-y pinch-zoom" } : STAGE_TOKEN_VARS}
        onPointerDown={(event) => {
          if (!pages || !event.isPrimary || event.pointerType === "mouse") return;
          if (event.target instanceof Element && event.target.closest("button, a, input, textarea, select")) return;
          swipeFrom.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerCancel={(event) => {
          if (swipeFrom.current?.pointerId === event.pointerId) swipeFrom.current = null;
        }}
        onPointerUp={(event) => {
          const from = swipeFrom.current;
          if (!from || from.pointerId !== event.pointerId) return;
          swipeFrom.current = null;
          if (!pages) return;
          const dx = event.clientX - from.x;
          const dy = event.clientY - from.y;
          if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
            goToPage(currentPage + (dx < 0 ? 1 : -1));
          }
        }}
        className="relative min-h-0 flex-1 rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]"
      >
        {tiles.map((tile) => {
          const spot = placed.get(tile.key) ?? { onPage: false as const };
          const pinned = pins.includes(tile.key);
          const decoded = decodeSet.has(tile.key);
          // Decode budget: a card outside the decode list draws its avatar.
          // Its audio is a separate <audio> element in the conference.
          const shown: Tile = decoded || !tile.videoStream ? tile : { ...tile, videoStream: null };
          const floating = spot.onPage && spot.floating;
          const controlsOpen = tileControlsKey === tile.key || videoPanelKey === tile.key;
          const guestThumbnail = layout.mode === "stage" && spot.onPage && spot.role === "guest";
          const compactPin = pinned && guestThumbnail && videoPanelKey !== tile.key;
          const toggleControls = (compact: boolean) => {
            if (compact && onVideoPanelChange) onVideoPanelChange(videoPanelKey === tile.key ? null : tile.key);
            else setTileControlsKey(tileControlsKey === tile.key ? null : tile.key);
          };
          return (
            <div
              key={tile.key}
              role="group"
              tabIndex={spot.onPage ? -1 : undefined}
              aria-label={tileLabel(tile)}
              data-stage-card={tile.key}
              data-on-page={spot.onPage ? "true" : "false"}
              data-video={decoded ? "decoded" : "avatar"}
              data-pinned={pinned ? "true" : undefined}
              inert={spot.onPage ? undefined : true}
              aria-hidden={spot.onPage ? undefined : true}
              className={`${floating ? "overflow-visible" : "overflow-hidden"} bg-[#0b0d14] ${spot.onPage ? RADIUS_CLASS[spot.radius] : ""}`}
              style={spot.onPage ? { ...spot.box, zIndex: spot.floating ? 5 : undefined } : { display: "none" }}
            >
              {floating && shown.isCameraOn && shown.videoStream ? (
                <button
                  type="button"
                  data-floating-video-controls
                  aria-label={`Video controls for ${shown.name}`}
                  aria-expanded={controlsOpen}
                  aria-haspopup="dialog"
                  onClick={() => toggleControls(true)}
                  className="absolute right-full top-0 mr-1 flex size-11 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]"
                >
                  <span className="flex size-8 items-center justify-center rounded-lg border border-white/15 bg-[#06070D]/90 text-white">
                    <Ellipsis size={16} aria-hidden="true" />
                  </span>
                </button>
              ) : null}
              <StageTile
                tile={shown}
                panelOpen={videoPanelKey === tile.key}
                controlsOpen={controlsOpen}
                controlsOutside={floating}
                guestThumbnail={guestThumbnail}
                onToggleControls={toggleControls}
                actions={group && !tile.isLocal ? (
                  <button
                    type="button"
                    aria-label={pinned ? `Unpin ${tile.name}` : `Pin ${tile.name}`}
                    aria-pressed={pinned}
                    aria-describedby={helpId}
                    title={pinned ? "Unpin" : "Pin · only for you"}
                    onClick={() => {
                      togglePin(tile.key, PIN_LIMIT.web);
                      // Pinning from the docked controls panel closes it and
                      // gives keyboard focus back to the stage, not the body.
                      if (videoPanelKey) {
                        onVideoPanelChange?.(null);
                        requestAnimationFrame(() => stageRef.current?.focus({ preventScroll: true }));
                      }
                    }}
                    className={`flex h-11 min-w-11 max-w-full items-center justify-center gap-1.5 rounded-lg text-[11px] font-semibold transition-[opacity,background-color] motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--lynk-accent) ${compactPin ? "w-11 text-(--lynk-accent)" : pinned ? "border border-(--lynk-accent)/50 bg-(--lynk-ink)/90 px-2.5 text-(--lynk-accent)" : `border border-white/15 bg-(--lynk-ink)/80 text-white hover:bg-(--lynk-ink) ${TILE_CONTROL_REVEAL}`}`}
                  >
                    {compactPin ? (
                      <span className="flex size-6 items-center justify-center rounded-md border border-(--lynk-accent)/50 bg-(--lynk-ink)/90">
                        <Pin size={13} aria-hidden="true" />
                      </span>
                    ) : pinned ? <PinOff size={14} className="shrink-0" aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
                    {pinned ? <span className={compactPin ? "sr-only" : "truncate"}>Pinned for you</span> : null}
                  </button>
                ) : undefined}
              />
            </div>
          );
        })}
        {layout.filmstrip?.items.map((item) => {
          const rect = stripRect(layout, item.x);
          if (!rect) return null;
          const style = boxStyle(rect, topBar);
          if (item.kind === "see-everyone") {
            return (
              <button key="see-everyone" type="button" onClick={onSeeEveryone ?? (() => setView(prefsUser, "grid"))} style={style}
                className="flex flex-col items-center justify-center gap-1 rounded-lg border border-white/10 bg-[#0b0d14] text-xs font-semibold text-white hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">
                <Users size={18} aria-hidden="true" />
                See everyone
              </button>
            );
          }
          if (!item.showsAvatar) return null;
          // The main person keeps their strip slot, showing their avatar.
          const person = byKey.get(item.id);
          return (
            <div key={`strip:${item.id}`} aria-hidden="true" style={style}
              className="flex items-center justify-center overflow-hidden rounded-lg border border-white/8 bg-[#0b0d14]">
              {person?.avatar
                ? <img src={person.avatar} alt="" className="h-10 w-10 rounded-lg object-cover" />
                : <span className="text-sm font-semibold text-white/70">{person?.name.slice(0, 1).toUpperCase()}</span>}
            </div>
          );
        })}
        {pages && layout.pageBand ? (
          <div data-stage-page-band className="absolute flex items-center justify-between" style={boxStyle(layout.pageBand, topBar)}>
            <button type="button" aria-label="Previous page" disabled={currentPage === 0} onClick={() => goToPage(currentPage - 1)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8]">
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <span aria-live="polite" aria-atomic="true" className="min-w-0 truncate text-center text-xs tabular-nums text-white/70">
              {pageText(pages, layout.mode)}
            </span>
            <button type="button" aria-label="Next page" disabled={currentPage >= pageCount - 1} onClick={() => goToPage(currentPage + 1)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8]">
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** "View: Grid" button and its menu of the three views. */
function ViewMenu({ view, onChoose }: { view: ViewName; onChoose: (view: ViewName) => void }) {
  const menuStoreRef = useRef<StoreApi<DisclosureState> | null>(null);
  if (menuStoreRef.current === null) menuStoreRef.current = createDisclosureStore();
  const open = useStore(menuStoreRef.current, (s) => s.open);
  const { setOpen, toggle } = menuStoreRef.current.getState();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const label = `View: ${VIEW_LABELS[view]}`;

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open, setOpen]);

  const close = () => { setOpen(false); buttonRef.current?.focus(); };
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") { event.preventDefault(); close(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
    else if (event.key === "Home") { event.preventDefault(); items[0]?.focus(); }
    else if (event.key === "End") { event.preventDefault(); items[items.length - 1]?.focus(); }
    else if (event.key === "Tab") setOpen(false);
  };

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={toggle}
        className="flex h-11 items-center gap-1 rounded-lg px-3 text-xs font-semibold text-white/85 hover:bg-white/8 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8]"
      >
        {label}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div ref={menuRef} id={menuId} role="menu" aria-label="View" onKeyDown={onMenuKey}
          className="absolute right-0 top-12 z-30 min-w-40 rounded-xl border border-white/10 bg-[#0b0d14] p-1 shadow-xl">
          {VIEW_ORDER.map((name) => (
            <button
              key={name}
              type="button"
              role="menuitemradio"
              aria-checked={name === view}
              tabIndex={-1}
              onClick={() => { onChoose(name); close(); }}
              className="flex h-11 w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-sm text-white hover:bg-white/8 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8]"
            >
              {VIEW_LABELS[name]}
              {name === view ? <Check size={16} aria-hidden="true" className="text-[#379ED8]" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
