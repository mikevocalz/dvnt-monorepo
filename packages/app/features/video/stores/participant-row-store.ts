import { createStore, type StoreApi } from "zustand/vanilla";

/** One participant row's moderation actions toggle. Every row owns its own. */
export interface ParticipantRowState {
  showActions: boolean;
  setShowActions: (showActions: boolean) => void;
  reset: () => void;
}

export function createParticipantRowStore(): StoreApi<ParticipantRowState> {
  return createStore<ParticipantRowState>()((set) => ({
    showActions: false,
    setShowActions: (showActions) => set({ showActions }),
    reset: () => set({ showActions: false }),
  }));
}
