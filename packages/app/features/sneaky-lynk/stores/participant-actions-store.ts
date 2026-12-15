import { createStore, type StoreApi } from "zustand/vanilla";

/** One panel's moderation requests: members with a request in flight, and the
 *  last failure. Each panel that runs participant actions owns its own. */
export interface ParticipantActionsState {
  pending: Set<string>;
  error: string | null;
  setPending: (pending: Set<string>) => void;
  setError: (error: string | null) => void;
  reset: () => void;
}

export function createParticipantActionsStore(): StoreApi<ParticipantActionsState> {
  return createStore<ParticipantActionsState>()((set) => ({
    pending: new Set(),
    error: null,
    setPending: (pending) => set({ pending }),
    setError: (error) => set({ error }),
    reset: () => set({ pending: new Set(), error: null }),
  }));
}
