import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomReaction } from "../hooks/useRoomReactions";

/** The reactions one `useRoomReactions` call is currently showing. */
export interface RoomReactionsState {
  reactions: RoomReaction[];
  /** Appends `reaction`, keeping at most `cap` on screen (oldest dropped). */
  enqueue: (reaction: RoomReaction, cap: number) => void;
  remove: (id: string) => void;
  reset: () => void;
}

export function createRoomReactionsStore(): StoreApi<RoomReactionsState> {
  return createStore<RoomReactionsState>()((set) => ({
    reactions: [],
    enqueue: (reaction, cap) => set((s) => ({ reactions: [...s.reactions.slice(-(cap - 1)), reaction] })),
    remove: (id) => set((s) => ({ reactions: s.reactions.filter((reaction) => reaction.id !== id) })),
    reset: () => set({ reactions: [] }),
  }));
}
