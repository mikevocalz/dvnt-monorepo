import { createStore } from "zustand";

/**
 * Slide position for one native post carousel. Starts at zero even if another
 * post's screen is still mounted underneath; the screen's shared slide store is
 * only for overlays.
 */
export interface PostMediaCarouselState {
  currentSlide: number;
  lightboxOpen: boolean;
  setCurrentSlide: (currentSlide: number) => void;
  setLightboxOpen: (lightboxOpen: boolean) => void;
}

export const createPostMediaCarouselStore = () =>
  createStore<PostMediaCarouselState>()((set) => ({
    currentSlide: 0,
    lightboxOpen: false,
    setCurrentSlide: (currentSlide) => set({ currentSlide }),
    setLightboxOpen: (lightboxOpen) => set({ lightboxOpen }),
  }));
