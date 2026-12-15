import { createStore } from "zustand/vanilla";
import type { RoomYDocEntry } from "./room-ydoc";

export interface RoomYDocViewState {
  entry: RoomYDocEntry | null;
  /**
   * Bumped when the doc's state map changes or the entry's sync status moves.
   * The entry is mutated in place, so this counter is what re-renders readers.
   */
  version: number;
  setEntry: (entry: RoomYDocEntry | null) => void;
  bump: () => void;
}

/** One store per `useRoomYDoc` call; the Y.Doc itself is shared via the registry. */
export function createRoomYDocStore() {
  return createStore<RoomYDocViewState>((set) => ({
    entry: null,
    version: 0,
    setEntry: (entry) => set({ entry }),
    bump: () => set((s) => ({ version: s.version + 1 })),
  }));
}
