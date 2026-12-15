import { createStore, type StoreApi } from "zustand/vanilla";

/** Seconds left before a call with nobody else on it ends itself; null when not counting. */
export interface AloneCountdownState {
  aloneSecondsLeft: number | null;
  setAloneSecondsLeft: (aloneSecondsLeft: number | null) => void;
  reset: () => void;
}

export function createAloneCountdownStore(): StoreApi<AloneCountdownState> {
  return createStore<AloneCountdownState>()((set) => ({
    aloneSecondsLeft: null,
    setAloneSecondsLeft: (aloneSecondsLeft) => set({ aloneSecondsLeft }),
    reset: () => set({ aloneSecondsLeft: null }),
  }));
}
