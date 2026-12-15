/**
 * Scroll + unread state for the game-night table chat sheet.
 *
 * The BottomSheet unmounts its children while closed, so the message list
 * element only exists while the sheet is open. Any scroll-to-bottom that runs
 * while closed (initial page load, live inserts) hits a null ref, and the
 * reopened list would start at scrollTop 0, the oldest message. On every open
 * this hook scrolls the freshly mounted list to the newest message before
 * paint and resets atBottom, the new-message pill and the unread count.
 *
 * Messages that arrive while the sheet is closed count as unread (except the
 * viewer's own) so the floating Chat button can show a badge.
 */
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Pixels from the bottom that still count as "at the newest message". */
const AT_BOTTOM_SLOP_PX = 40;

export interface ChatSheetScrollState {
  showNewPill: boolean;
  unread: number;
  setShowNewPill: (showNewPill: boolean) => void;
  addUnread: () => void;
  /** Sheet opened or jumped to newest: nothing is unread or below the fold. */
  markSeen: () => void;
}

/** One store per hook call; two chat sheets never share unread counts. */
export function createChatSheetScrollStore() {
  return createStore<ChatSheetScrollState>((set) => ({
    showNewPill: false,
    unread: 0,
    setShowNewPill: (showNewPill) => set({ showNewPill }),
    addUnread: () => set((s) => ({ unread: s.unread + 1 })),
    markSeen: () => set({ showNewPill: false, unread: 0 }),
  }));
}

export function useChatSheetScroll(open: boolean) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const atBottom = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  const storeRef = useRef<StoreApi<ChatSheetScrollState> | null>(null);
  if (storeRef.current === null) storeRef.current = createChatSheetScrollStore();
  const store = storeRef.current;
  const showNewPill = useStore(store, (s) => s.showNewPill);
  const unread = useStore(store, (s) => s.unread);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  // Runs after the sheet's children (and listRef) are committed, before paint.
  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    atBottom.current = true;
    store.getState().markSeen();
    scrollToBottom();
  }, [open, scrollToBottom, store]);

  const onScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    atBottom.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_SLOP_PX;
    if (atBottom.current) store.getState().setShowNewPill(false);
  }, [store]);

  /**
   * Call once per live message, after it has been added to the rows.
   * `listed` is false for rows the list does not show (reactions).
   */
  const noteIncoming = useCallback(
    (msg: { fromMe: boolean; listed: boolean }) => {
      if (!msg.listed) return;
      if (!openRef.current) {
        if (!msg.fromMe) store.getState().addUnread();
        return;
      }
      if (atBottom.current) requestAnimationFrame(scrollToBottom);
      else store.getState().setShowNewPill(true);
    },
    [scrollToBottom, store],
  );

  const jumpToNewest = useCallback(() => {
    scrollToBottom();
    atBottom.current = true;
    store.getState().setShowNewPill(false);
  }, [scrollToBottom, store]);

  return {
    listRef,
    onScroll,
    scrollToBottom,
    showNewPill,
    unread,
    noteIncoming,
    jumpToNewest,
  };
}
