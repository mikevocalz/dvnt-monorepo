import { createStore } from "zustand/vanilla";

/**
 * Visible slide of one text-post cell in the profile grid. Every cell gets its
 * own store, so swiping one carousel never moves another.
 */
export interface TextCellSlideState {
  currentSlide: number;
  setCurrentSlide: (currentSlide: number) => void;
}

export function createTextCellSlideStore() {
  return createStore<TextCellSlideState>((set) => ({
    currentSlide: 0,
    setCurrentSlide: (currentSlide) => set({ currentSlide }),
  }));
}
