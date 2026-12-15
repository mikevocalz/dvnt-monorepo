import { createStore } from "zustand";

/** Boot-check state for the splash screen while it is mounted. */
export interface SplashScreenState {
  bootTimedOut: boolean;
  isRetrying: boolean;
  apiStatus: string;
  /** Flipped after the first frame so the Animated view is not in frame 1's commit. */
  reanimatedReady: boolean;
  setBootTimedOut: (bootTimedOut: boolean) => void;
  setIsRetrying: (isRetrying: boolean) => void;
  setApiStatus: (apiStatus: string) => void;
  setReanimatedReady: (reanimatedReady: boolean) => void;
}

export const createSplashScreenStore = () =>
  createStore<SplashScreenState>()((set) => ({
    bootTimedOut: false,
    isRetrying: false,
    apiStatus: "checking...",
    reanimatedReady: false,
    setBootTimedOut: (bootTimedOut) => set({ bootTimedOut }),
    setIsRetrying: (isRetrying) => set({ isRetrying }),
    setApiStatus: (apiStatus) => set({ apiStatus }),
    setReanimatedReady: (reanimatedReady) => set({ reanimatedReady }),
  }));
