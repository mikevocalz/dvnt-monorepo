import { createStore } from "zustand";

/** Request state for one TranslateButton; every post and comment row has its own. */
export interface TranslateButtonState {
  isLoading: boolean;
  hasError: boolean;
  setIsLoading: (isLoading: boolean) => void;
  setHasError: (hasError: boolean) => void;
}

export const createTranslateButtonStore = () =>
  createStore<TranslateButtonState>()((set) => ({
    isLoading: false,
    hasError: false,
    setIsLoading: (isLoading) => set({ isLoading }),
    setHasError: (hasError) => set({ hasError }),
  }));
