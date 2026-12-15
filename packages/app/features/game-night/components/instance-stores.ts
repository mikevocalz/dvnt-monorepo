/**
 * Per-instance Zustand stores for Game Night components.
 *
 * Every component here can mount more than once (several hands, timers,
 * reaction docks, labels on a table), so each mount creates its own store
 * through `useInstanceStore` and no two mounts ever share state.
 */

import { useRef } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { KlipyItem } from "../../stickers/api/klipy";
import type { Leaderboard } from "../rooms-api";

/** Creates the store once for the lifetime of the calling component. */
export function useInstanceStore<S>(create: () => StoreApi<S>): StoreApi<S> {
  const ref = useRef<StoreApi<S> | null>(null);
  if (ref.current === null) ref.current = create();
  return ref.current;
}

type Updater<T> = T | ((prev: T) => T);
const apply = <T>(next: Updater<T>, prev: T): T =>
  typeof next === "function" ? (next as (p: T) => T)(prev) : next;

// ── boolean flag (send failed, renderer failed, enhanced renderer ready) ────

export interface FlagState {
  value: boolean;
  setValue: (value: boolean) => void;
}

export function createFlagStore(initial = false) {
  return createStore<FlagState>((set) => ({
    value: initial,
    setValue: (value) => set({ value }),
  }));
}

// ── 1s re-render tick for the round countdown ───────────────────────────────

export interface TickState {
  tick: number;
  bump: () => void;
}

export function createTickStore() {
  return createStore<TickState>((set) => ({
    tick: 0,
    bump: () => set((s) => ({ tick: s.tick + 1 })),
  }));
}

// ── ordered card selection ──────────────────────────────────────────────────

/** Toggle a card; multi-pick prompts keep the tap order and cap at `pick`. */
export function toggleCardSelection(
  prev: string[],
  cardId: string,
  pick: number,
): string[] {
  if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
  if (prev.length >= pick) return prev;
  return [...prev, cardId];
}

export interface CardSelectionState {
  selected: string[];
  toggle: (cardId: string, pick: number) => void;
  clear: () => void;
}

export function createCardSelectionStore() {
  return createStore<CardSelectionState>((set) => ({
    selected: [],
    toggle: (cardId, pick) =>
      set((s) => ({ selected: toggleCardSelection(s.selected, cardId, pick) })),
    clear: () => set({ selected: [] }),
  }));
}

// ── leaderboard fetch result ────────────────────────────────────────────────

export interface LeaderboardViewState {
  board: Leaderboard | null;
  error: string | null;
  setBoard: (board: Leaderboard) => void;
  setError: (error: string) => void;
}

export function createLeaderboardStore() {
  return createStore<LeaderboardViewState>((set) => ({
    board: null,
    error: null,
    setBoard: (board) => set({ board }),
    setError: (error) => set({ error }),
  }));
}

// ── KLIPY gif picker ────────────────────────────────────────────────────────

export interface KlipyPickerState {
  query: string;
  items: KlipyItem[];
  loading: boolean;
  isFallback: boolean;
  setQuery: (query: string) => void;
  setLoading: (loading: boolean) => void;
  setResults: (items: KlipyItem[], isFallback: boolean) => void;
}

export function createKlipyPickerStore() {
  return createStore<KlipyPickerState>((set) => ({
    query: "",
    items: [],
    loading: true,
    isFallback: false,
    setQuery: (query) => set({ query }),
    setLoading: (loading) => set({ loading }),
    setResults: (items, isFallback) =>
      set({ items, isFallback, loading: false }),
  }));
}

// ── floating room reactions ─────────────────────────────────────────────────

export interface ReactionOverlayState<E extends { id: string }> {
  events: E[];
  push: (event: E) => void;
  remove: (id: string) => void;
}

export function createReactionOverlayStore<E extends { id: string }>(
  maxVisible: number,
) {
  return createStore<ReactionOverlayState<E>>((set) => ({
    events: [],
    push: (event) =>
      set((s) => ({ events: [...s.events, event].slice(-maxVisible) })),
    remove: (id) =>
      set((s) => ({ events: s.events.filter((item) => item.id !== id) })),
  }));
}

// ── room chat panel ─────────────────────────────────────────────────────────

export interface RoomChatState<Row> {
  open: boolean;
  /** oldest -> newest */
  rows: Row[];
  hasMore: boolean;
  loadingOlder: boolean;
  input: string;
  showGifs: boolean;
  sendPending: boolean;
  setOpen: (open: boolean) => void;
  setRows: (next: Updater<Row[]>) => void;
  setHasMore: (hasMore: boolean) => void;
  setLoadingOlder: (loadingOlder: boolean) => void;
  setInput: (input: string) => void;
  setShowGifs: (next: Updater<boolean>) => void;
  setSendPending: (sendPending: boolean) => void;
}

export function createRoomChatStore<Row>() {
  return createStore<RoomChatState<Row>>((set) => ({
    open: false,
    rows: [],
    hasMore: false,
    loadingOlder: false,
    input: "",
    showGifs: false,
    sendPending: false,
    setOpen: (open) => set({ open }),
    setRows: (next) => set((s) => ({ rows: apply(next, s.rows) })),
    setHasMore: (hasMore) => set({ hasMore }),
    setLoadingOlder: (loadingOlder) => set({ loadingOlder }),
    setInput: (input) => set({ input }),
    setShowGifs: (next) => set((s) => ({ showGifs: apply(next, s.showGifs) })),
    setSendPending: (sendPending) => set({ sendPending }),
  }));
}
