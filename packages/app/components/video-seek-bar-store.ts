import { createStore } from "zustand";

/** Drag state for one seek bar; each video player mounts its own. */
export interface VideoSeekBarState {
  isDragging: boolean;
  /** 0..1 position the bar shows; follows playback unless a drag owns it. */
  localProgress: number;
  setIsDragging: (isDragging: boolean) => void;
  setLocalProgress: (localProgress: number) => void;
}

export const createVideoSeekBarStore = () =>
  createStore<VideoSeekBarState>()((set) => ({
    isDragging: false,
    localProgress: 0,
    setIsDragging: (isDragging) => set({ isDragging }),
    setLocalProgress: (localProgress) => set({ localProgress }),
  }));
