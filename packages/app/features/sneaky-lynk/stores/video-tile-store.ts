import { createStore, type StoreApi } from "zustand/vanilla";

/** One <video> tile: whether the browser refused to start playback. */
export interface VideoTileState {
  playbackBlocked: boolean;
  setPlaybackBlocked: (playbackBlocked: boolean) => void;
  reset: () => void;
}

export function createVideoTileStore(): StoreApi<VideoTileState> {
  return createStore<VideoTileState>()((set) => ({
    playbackBlocked: false,
    setPlaybackBlocked: (playbackBlocked) => set({ playbackBlocked }),
    reset: () => set({ playbackBlocked: false }),
  }));
}
