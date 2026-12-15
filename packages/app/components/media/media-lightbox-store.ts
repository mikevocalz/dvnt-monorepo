import { createStore } from "zustand";

/**
 * Viewer state for one MediaLightbox provider. Every post carousel in a feed
 * wraps its slides in its own provider, so each creates its own store.
 */
export interface MediaLightboxState {
  isOpen: boolean;
  /** Page the open viewer shows. */
  openIndex: number;
  /** Page the viewer opened on; its first scroll offset. */
  initialIndex: number;
  openAt: (index: number) => void;
  setOpenIndex: (openIndex: number) => void;
  setClosed: () => void;
}

export const createMediaLightboxStore = () =>
  createStore<MediaLightboxState>()((set) => ({
    isOpen: false,
    openIndex: 0,
    initialIndex: 0,
    openAt: (index) => set({ isOpen: true, openIndex: index, initialIndex: index }),
    setOpenIndex: (openIndex) => set({ openIndex }),
    setClosed: () => set({ isOpen: false }),
  }));
