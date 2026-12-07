"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Pin, PinOff } from "lucide-react";
import { stageMode } from "../stage-grid";
import { clampGalleryPage, guestGalleryPosition, roomGalleryLayout } from "../guest-gallery-layout";
import { useRoomUIStore } from "../../stores/room-ui-store";
import { StageTile, TILE_CONTROL_REVEAL, type Tile } from "./room-stage";
import { tileLabel } from "./tile-label";

/**
 * Host/focus above a swipeable, paginated guest gallery. All media cards remain
 * siblings under one keyed parent: paging, pinning, joining, and resizing only
 * change their positions, never detach a canvas (which also owns its audio).
 */
export function RoomStage({ tiles, videoPanelKey, onVideoPanelChange }: {
  tiles: Tile[];
  videoPanelKey?: string | null;
  onVideoPanelChange?: (key: string | null) => void;
}) {
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [measured, setMeasured] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const revealFocusRef = useRef(false);
  const helpId = useId();
  const tileControlsKey = useRoomUIStore((state) => state.tileControlsKey);
  const setTileControlsKey = useRoomUIStore((state) => state.setTileControlsKey);
  const group = tiles.length > 2;
  const focusedKey = tiles.some((tile) => tile.key === pinnedKey)
    ? pinnedKey
    : (tiles.find((tile) => tile.isHost) ?? tiles[0])?.key;
  const guests = tiles.filter((tile) => tile.key !== focusedKey);
  const layout = roomGalleryLayout(measured.width, measured.height, guests.length);
  const currentPage = clampGalleryPage(page, layout.pageCount);
  const paged = layout.pageCount > 1;
  const visibleStart = currentPage * layout.pageSize + 1;
  const visibleEnd = Math.min(guests.length, (currentPage + 1) * layout.pageSize);
  const pageRef = useRef(currentPage);
  pageRef.current = currentPage;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const box = root.getBoundingClientRect();
      const width = Math.round(box.width);
      const height = Math.round(box.height);
      setMeasured((previous) => previous.width === width && previous.height === height
        ? previous : { width, height });
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  useEffect(() => {
    if (pinnedKey && !tiles.some((tile) => tile.key === pinnedKey)) {
      revealFocusRef.current = true;
      setPinnedKey(null);
      setPage(0);
    }
  }, [tiles, pinnedKey]);

  useEffect(() => {
    if (!revealFocusRef.current) return;
    revealFocusRef.current = false;
    scrollRef.current?.querySelector<HTMLElement>('[data-focused="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [focusedKey, pinnedKey]);

  // Clamp when the last page empties and realign page boundaries after resize.
  useEffect(() => {
    const alignedPage = clampGalleryPage(pageRef.current, layout.pageCount);
    setPage(alignedPage);
    if (scrollRef.current) scrollRef.current.scrollLeft = alignedPage * layout.width;
    // Tracking a partial swipe must not reset scrollLeft mid-gesture. Only
    // changed geometry or a departed page needs imperative realignment.
  }, [layout.width, layout.pageSize, layout.pageCount]);

  useEffect(() => {
    const activeCard = document.activeElement?.closest<HTMLElement>("[data-guest-page]");
    if (activeCard && scrollRef.current?.contains(activeCard) && Number(activeCard.dataset.guestPage) !== currentPage) {
      scrollRef.current.focus({ preventScroll: true });
    }
  }, [currentPage, layout.pageSize, focusedKey]);

  const goToPage = (next: number) => {
    const target = clampGalleryPage(next, layout.pageCount);
    // A swipe or reset can make the active card inert. Keep keyboard focus
    // on the gallery instead of silently abandoning it on an offscreen tile.
    const activeCard = document.activeElement?.closest<HTMLElement>("[data-guest-page]");
    if (activeCard && scrollRef.current?.contains(activeCard) && Number(activeCard.dataset.guestPage) !== target) {
      scrollRef.current.focus({ preventScroll: true });
    }
    setPage(target);
    if (scrollRef.current) scrollRef.current.scrollLeft = target * layout.width;
  };
  const focus = (key: string | null) => {
    if (videoPanelKey) {
      onVideoPanelChange?.(null);
      requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
    }
    setTileControlsKey(null);
    goToPage(0);
    if (key === pinnedKey) {
      scrollRef.current?.querySelector<HTMLElement>('[data-focused="true"]')
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      return;
    }
    revealFocusRef.current = true;
    setPinnedKey(key);
    // Reset focus removes its own footer button, and unpinning can move the
    // old focused card off-page. Keep a useful keyboard landing point.
    if (key === null) scrollRef.current?.focus({ preventScroll: true });
  };

  return (
    <div ref={rootRef} data-room-stage className="flex min-h-0 w-full flex-1 flex-col items-center">
      <p id={helpId} className="sr-only">
        Focus and video framing only change your view. Audio continues from participants on other pages.
        {layout.pageCount > 1 ? " Swipe or use the left and right arrow keys to change guest pages. Home goes to the first page and End to the last." : ""}
      </p>
      <div
        ref={scrollRef}
        data-stage-scroll
        data-stage-page={currentPage}
        data-stage-pages={layout.pageCount}
        tabIndex={group ? 0 : undefined}
        role={group ? "region" : undefined}
        aria-label={group ? (paged ? "Guest gallery. Swipe horizontally or use arrow keys for more pages." : "Guest gallery") : undefined}
        aria-describedby={group ? helpId : undefined}
        aria-keyshortcuts={group && paged ? "ArrowLeft ArrowRight PageUp PageDown Home End" : undefined}
        onScroll={(event) => {
          if (layout.width > 0) {
            const next = clampGalleryPage(Math.round(event.currentTarget.scrollLeft / layout.width), layout.pageCount);
            const activeCard = document.activeElement?.closest<HTMLElement>("[data-guest-page]");
            if (activeCard && event.currentTarget.contains(activeCard) && Number(activeCard.dataset.guestPage) !== next) {
              event.currentTarget.focus({ preventScroll: true });
            }
            setPage(next);
          }
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "ArrowRight" || event.key === "PageDown") { event.preventDefault(); goToPage(currentPage + 1); }
          if (event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); goToPage(currentPage - 1); }
          if (event.key === "Home") { event.preventDefault(); goToPage(0); }
          if (event.key === "End") { event.preventDefault(); goToPage(layout.pageCount - 1); }
        }}
        className="min-h-0 shrink-0 overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-2xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]"
        style={{ width: layout.width, height: layout.contentHeight, scrollSnapType: "x mandatory" }}
      >
        <div
          data-stage-mode={stageMode(tiles.length)}
          data-stage-count={tiles.length}
          className="relative"
          style={{ width: layout.width * layout.pageCount, height: layout.contentHeight }}
        >
          {Array.from({ length: layout.pageCount }, (_, index) => (
            <div key={`gallery-page:${index}`} aria-hidden="true" className="pointer-events-none absolute top-0" style={{ left: index * layout.width, width: layout.width, height: 1, scrollSnapAlign: "start" }} />
          ))}
          {tiles.map((tile) => {
            const focused = tile.key === focusedKey;
            const pinned = tile.key === pinnedKey;
            const position = focused ? { page: 0, left: 0, top: 0 }
              : guestGalleryPosition(guests.findIndex((guest) => guest.key === tile.key), layout);
            const style: CSSProperties = focused ? {
              position: "sticky", left: (layout.width - layout.host.width) / 2,
              marginLeft: (layout.width - layout.host.width) / 2, top: 0, zIndex: 10,
              width: layout.host.width, height: layout.host.height,
            } : {
              position: "absolute", left: position.left, top: layout.guestTop + position.top,
              width: layout.tileWidth, height: layout.tileHeight,
            };
            return (
              <div
                key={tile.key}
                role="group"
                aria-label={tileLabel(tile)}
                data-stage-card={tile.key}
                data-focused={focused ? "true" : "false"}
                data-guest-page={focused ? undefined : position.page}
                inert={!focused && position.page !== currentPage ? true : undefined}
                aria-hidden={!focused && position.page !== currentPage ? true : undefined}
                className="overflow-hidden rounded-2xl bg-[#0b0d14]"
                style={style}
              >
                <StageTile
                  tile={tile}
                  panelOpen={videoPanelKey === tile.key}
                  controlsOpen={tileControlsKey === tile.key || videoPanelKey === tile.key}
                  onToggleControls={compact => {
                    if (compact && onVideoPanelChange) onVideoPanelChange(videoPanelKey === tile.key ? null : tile.key);
                    else setTileControlsKey(tileControlsKey === tile.key ? null : tile.key);
                  }}
                  actions={group ? (
                    <button
                      type="button"
                      aria-label={pinned ? `Unpin ${tile.name}` : `Focus ${tile.name}`}
                      aria-pressed={pinned}
                      aria-describedby={helpId}
                      title={pinned ? "Unpin and return to host view" : "Keep this person in focus · only for you"}
                      onClick={() => focus(pinned ? null : tile.key)}
                      // A pin is a standing choice, so its label stays on the
                      // picture; the offer to pin waits with the other controls.
                      className={`flex h-11 min-w-11 max-w-full items-center justify-center gap-1.5 rounded-lg border text-[11px] font-semibold transition-[opacity,background-color] motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8] ${pinned ? "border-[#379ED8]/50 bg-[#06070D]/90 px-2.5 text-[#379ED8]" : `border-white/15 bg-[#06070D]/80 text-white hover:bg-[#06070D] ${TILE_CONTROL_REVEAL}`}`}
                    >
                      {pinned ? <PinOff size={14} className="shrink-0" aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
                      {pinned ? <span className="truncate">Pinned for you</span> : null}
                    </button>
                  ) : undefined}
                />
              </div>
            );
          })}
        </div>
      </div>
      {group ? (
        <div className={`flex shrink-0 items-center gap-1 text-xs text-white/70 ${paged ? "justify-between" : "justify-center"}`} style={{ width: layout.width, height: layout.footerHeight }}>
          {paged ? <button type="button" aria-label="Previous guest page" disabled={currentPage === 0} onClick={() => goToPage(currentPage - 1)} className="flex h-11 min-w-11 items-center justify-center rounded-lg hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8]"><ChevronLeft size={18} aria-hidden="true" /></button> : null}
          <span className="min-w-0 text-center leading-4">
            <span aria-live="polite" aria-atomic="true" className="block font-mono text-[11px] text-white/80">
              <span className="sr-only">Guests {visibleStart} to {visibleEnd} of {guests.length}. </span>
              {guests.length} guests{paged ? ` · ${currentPage + 1}/${layout.pageCount}` : ""}
            </span>
            {paged ? <span aria-hidden="true" className="block text-[10px] text-white/50">Swipe or use ← →</span> : null}
          </span>
          {pinnedKey ? <button type="button" onClick={() => focus(null)} className="min-h-11 shrink-0 rounded-lg px-2 text-[11px] text-[#379ED8] hover:bg-white/8 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8]">Reset focus</button> : null}
          {paged ? <button type="button" aria-label="Next guest page" disabled={currentPage >= layout.pageCount - 1} onClick={() => goToPage(currentPage + 1)} className="flex h-11 min-w-11 items-center justify-center rounded-lg hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#379ED8]"><ChevronRight size={18} aria-hidden="true" /></button> : null}
        </div>
      ) : null}
    </div>
  );
}
