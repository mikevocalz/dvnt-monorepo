import { createStore } from "zustand/vanilla";

/**
 * Whether this overlay's reaction engine is built and its rAF loop may run.
 * One store per mounted overlay: two rooms' overlays each own their engine.
 */
export interface OverlayReadyState {
  ready: boolean;
  setReady: (ready: boolean) => void;
}

export function createOverlayReadyStore() {
  return createStore<OverlayReadyState>((set) => ({
    ready: false,
    setReady: (ready) => set({ ready }),
  }));
}
