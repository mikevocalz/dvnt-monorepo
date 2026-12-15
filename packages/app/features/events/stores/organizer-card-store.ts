import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Host picker and optimistic follow flag for one organizer card (native and
 * web). Event screens can stack, so every card owns its own store.
 */
export interface OrganizerCardState {
  pickerOpen: boolean;
  following: boolean;
  setPickerOpen: (v: boolean) => void;
  togglePickerOpen: () => void;
  setFollowing: (v: boolean) => void;
}

export function createOrganizerCardStore(): StoreApi<OrganizerCardState> {
  return createStore<OrganizerCardState>()((set) => ({
    pickerOpen: false,
    following: false,
    setPickerOpen: (v) => set({ pickerOpen: v }),
    togglePickerOpen: () => set((s) => ({ pickerOpen: !s.pickerOpen })),
    setFollowing: (v) => set({ following: v }),
  }));
}
