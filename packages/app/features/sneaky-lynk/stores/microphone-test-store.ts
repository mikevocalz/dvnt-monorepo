import { createStore, type StoreApi } from "zustand/vanilla";

export interface MicrophoneTestResult {
  state: "off" | "requesting" | "ready" | "error";
  level: number;
  message: string | null;
  stream: MediaStream | null;
}

/** One `useMicrophoneTest` call: whether a test was asked for, and what it shows. */
export interface MicrophoneTestState {
  requested: boolean;
  result: MicrophoneTestResult;
  setRequested: (requested: boolean) => void;
  setResult: (result: MicrophoneTestResult) => void;
  /** Derives the next result from the current one (meter ticks, track events). */
  updateResult: (update: (current: MicrophoneTestResult) => MicrophoneTestResult) => void;
  reset: () => void;
}

const offResult: MicrophoneTestResult = { state: "off", level: 0, message: null, stream: null };

export function createMicrophoneTestStore(): StoreApi<MicrophoneTestState> {
  return createStore<MicrophoneTestState>()((set) => ({
    requested: false,
    result: offResult,
    setRequested: (requested) => set({ requested }),
    setResult: (result) => set({ result }),
    updateResult: (update) => set((s) => ({ result: update(s.result) })),
    reset: () => set({ requested: false, result: offResult }),
  }));
}
