import { createStore } from 'zustand';

/**
 * Open/closed state for one mounted menu or popover. Each instance creates its
 * own store, so two menus on a screen never open together.
 */
export interface DisclosureState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

export const createDisclosureStore = (initialOpen = false) =>
  createStore<DisclosureState>()((set) => ({
    open: initialOpen,
    setOpen: (open) => set({ open }),
    toggle: () => set((s) => ({ open: !s.open })),
  }));
