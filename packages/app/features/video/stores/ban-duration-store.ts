import { createStore, type StoreApi } from "zustand/vanilla";

/** The ban confirmation's chosen duration in minutes; `undefined` is permanent. */
export interface BanDurationState {
  duration: number | undefined;
  setDuration: (duration: number | undefined) => void;
  reset: () => void;
}

export function createBanDurationStore(): StoreApi<BanDurationState> {
  return createStore<BanDurationState>()((set) => ({
    duration: undefined,
    setDuration: (duration) => set({ duration }),
    reset: () => set({ duration: undefined }),
  }));
}
