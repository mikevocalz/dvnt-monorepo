"use client";

/** Live-rooms list state. Zustand, per the repo's state rule. */

import { create } from "zustand";
import type { WatchableRoom } from "./rooms-api";

/** "empty" is not a status — an empty lobby is a successful read of zero rooms. */
export type ListStatus = "loading" | "ready" | "error";

/** Screen-local fields, discarded when the list screen unmounts. */
interface RoomsListScreenFields {
  /** Web: handle search box. */
  query: string;
  /** Web: "Start a table" in flight / its error. */
  startPending: boolean;
  startError: string | null;
  /** Native: pull-to-refresh spinner and the last load error. */
  refreshing: boolean;
  error: string | null;
}

interface RoomsListState extends RoomsListScreenFields {
  rooms: WatchableRoom[];
  status: ListStatus;
  setRooms: (rooms: WatchableRoom[]) => void;
  setStatus: (next: ListStatus | ((prev: ListStatus) => ListStatus)) => void;
  setQuery: (query: string) => void;
  setStartPending: (startPending: boolean) => void;
  setStartError: (startError: string | null) => void;
  setRefreshing: (refreshing: boolean) => void;
  setError: (error: string | null) => void;
  /** Clears the screen-local fields; the web keeps `rooms`/`status` as a cache. */
  resetScreen: () => void;
  /** Clears everything, including the rooms list. */
  reset: () => void;
}

const SCREEN_INITIAL: RoomsListScreenFields = {
  query: "",
  startPending: false,
  startError: null,
  refreshing: false,
  error: null,
};

export const useRoomsListStore = create<RoomsListState>((set) => ({
  rooms: [],
  status: "loading",
  ...SCREEN_INITIAL,
  setRooms: (rooms) => set({ rooms }),
  setStatus: (next) =>
    set((s) => ({ status: typeof next === "function" ? next(s.status) : next })),
  setQuery: (query) => set({ query }),
  setStartPending: (startPending) => set({ startPending }),
  setStartError: (startError) => set({ startError }),
  setRefreshing: (refreshing) => set({ refreshing }),
  setError: (error) => set({ error }),
  resetScreen: () => set(SCREEN_INITIAL),
  reset: () => set({ rooms: [], status: "loading", ...SCREEN_INITIAL }),
}));
