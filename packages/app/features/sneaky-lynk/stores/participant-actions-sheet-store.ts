import { createStore, type StoreApi } from "zustand/vanilla";

/** The native participant actions sheet: requests in flight per actor/target
 *  key, and the last failure with the key it belongs to. */
export interface ParticipantActionsSheetState {
  pending: Set<string>;
  error: { key: string; message: string } | null;
  setPending: (pending: Set<string>) => void;
  setError: (error: { key: string; message: string } | null) => void;
  reset: () => void;
}

export function createParticipantActionsSheetStore(): StoreApi<ParticipantActionsSheetState> {
  return createStore<ParticipantActionsSheetState>()((set) => ({
    pending: new Set(),
    error: null,
    setPending: (pending) => set({ pending }),
    setError: (error) => set({ error }),
    reset: () => set({ pending: new Set(), error: null }),
  }));
}
