import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Whether one native publication field has its publish-time picker open.
 * Create and edit screens each render their own field.
 */
export interface PublicationFieldState {
  pickerOpen: boolean;
  setPickerOpen: (v: boolean) => void;
  togglePickerOpen: () => void;
}

export function createPublicationFieldStore(): StoreApi<PublicationFieldState> {
  return createStore<PublicationFieldState>()((set) => ({
    pickerOpen: false,
    setPickerOpen: (v) => set({ pickerOpen: v }),
    togglePickerOpen: () => set((s) => ({ pickerOpen: !s.pickerOpen })),
  }));
}
