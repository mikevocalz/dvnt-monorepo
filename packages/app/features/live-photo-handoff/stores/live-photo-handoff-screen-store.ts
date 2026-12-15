import { create } from "zustand";

interface LivePhotoHandoffScreenState {
  /** Server handoff state ('pending', 'ready', ...) or a local one: 'loading', 'invalid', 'error'. */
  handoffState: string;
  message: string;
  busy: boolean;
  setHandoffState: (value: string) => void;
  setMessage: (value: string) => void;
  setBusy: (value: boolean) => void;
  reset: () => void;
}

export const initialLivePhotoHandoffScreenState = {
  handoffState: "loading",
  message: "Checking your browser draft…",
  busy: false,
};

export const useLivePhotoHandoffScreenStore = create<LivePhotoHandoffScreenState>((set) => ({
  ...initialLivePhotoHandoffScreenState,
  setHandoffState: (handoffState) => set({ handoffState }),
  setMessage: (message) => set({ message }),
  setBusy: (busy) => set({ busy }),
  reset: () => set(initialLivePhotoHandoffScreenState),
}));
