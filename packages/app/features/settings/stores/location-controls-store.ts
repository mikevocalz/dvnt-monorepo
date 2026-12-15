import { createStore } from "zustand/vanilla";

export interface LocationControlsState {
  confirm: boolean;
  setConfirm: (v: boolean) => void;
  reset: () => void;
}

/** One store per mounted LocationControls (privacy screens and the member map can each mount one). */
export function createLocationControlsStore() {
  return createStore<LocationControlsState>((set) => ({
    confirm: false,
    setConfirm: (v) => set({ confirm: v }),
    reset: () => set({ confirm: false }),
  }));
}
