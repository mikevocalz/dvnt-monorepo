import { createStore, type StoreApi } from "zustand/vanilla";

/** Whether one call surface (the control dock, the dev HUD) is shown. Each
 *  surface owns its own. */
export interface VisibilityState {
  visible: boolean;
  setVisible: (visible: boolean) => void;
  reset: () => void;
}

export function createVisibilityStore(initialVisible: boolean): StoreApi<VisibilityState> {
  return createStore<VisibilityState>()((set) => ({
    visible: initialVisible,
    setVisible: (visible) => set({ visible }),
    reset: () => set({ visible: initialVisible }),
  }));
}
