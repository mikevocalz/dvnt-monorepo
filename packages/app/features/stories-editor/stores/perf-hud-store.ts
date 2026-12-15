import { create } from "zustand";

interface PerfHUDState {
  fps: number;
  setFps: (v: number) => void;
  reset: () => void;
}

const initialPerfHUDState = { fps: 0 };

export const usePerfHUDStore = create<PerfHUDState>((set) => ({
  ...initialPerfHUDState,
  setFps: (v) => set({ fps: v }),
  reset: () => set(initialPerfHUDState),
}));
