import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Open/success flags for one `useMapSharingPrompt` caller. The hook runs in
 * several surfaces at once (map consent on web and native, the settings
 * location controls), so each caller gets its own store.
 */
export interface MapSharingPromptState {
  open: boolean;
  success: boolean;
  setOpen: (v: boolean) => void;
  setSuccess: (v: boolean) => void;
}

export function createMapSharingPromptStore(): StoreApi<MapSharingPromptState> {
  return createStore<MapSharingPromptState>()((set) => ({
    open: false,
    success: false,
    setOpen: (v) => set({ open: v }),
    setSuccess: (v) => set({ success: v }),
  }));
}
