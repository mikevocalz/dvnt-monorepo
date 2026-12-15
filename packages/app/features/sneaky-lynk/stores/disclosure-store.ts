import { createStore, type StoreApi } from "zustand/vanilla";

/** Whether one menu, popover or picker is open. Each control owns its own. */
export interface DisclosureState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  reset: () => void;
}

export function createDisclosureStore(initialOpen = false): StoreApi<DisclosureState> {
  return createStore<DisclosureState>()((set) => ({
    open: initialOpen,
    setOpen: (open) => set({ open }),
    toggle: () => set((s) => ({ open: !s.open })),
    reset: () => set({ open: initialOpen }),
  }));
}
