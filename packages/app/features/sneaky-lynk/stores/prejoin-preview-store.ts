import { createStore, type StoreApi } from "zustand/vanilla";

export interface PreviewPlayback {
  stream: MediaStream;
  state: "playing" | "blocked";
}

/** The pre-join camera preview: whether the current stream is actually playing. */
export interface PrejoinPreviewState {
  playback: PreviewPlayback | null;
  setPlayback: (playback: PreviewPlayback | null) => void;
  /** Forgets the playback result if it belongs to `stream` (a new attach starts unknown). */
  clearPlaybackFor: (stream: MediaStream) => void;
  reset: () => void;
}

export function createPrejoinPreviewStore(): StoreApi<PrejoinPreviewState> {
  return createStore<PrejoinPreviewState>()((set) => ({
    playback: null,
    setPlayback: (playback) => set({ playback }),
    clearPlaybackFor: (stream) => set((s) => ({ playback: s.playback?.stream === stream ? null : s.playback })),
    reset: () => set({ playback: null }),
  }));
}
