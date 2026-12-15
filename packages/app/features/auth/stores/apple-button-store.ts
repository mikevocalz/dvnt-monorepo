import { createStore } from "zustand/vanilla";

export interface AppleButtonState {
  isLoading: boolean;
  setIsLoading: (v: boolean) => void;
}

/** One store per mounted AppleButton, so two buttons never share a spinner. */
export const createAppleButtonStore = () =>
  createStore<AppleButtonState>((set) => ({
    isLoading: false,
    setIsLoading: (v) => set({ isLoading: v }),
  }));
