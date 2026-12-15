import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Debounced search term for one `UserPicker`. Staff, promoter and team dialogs
 * each render their own picker, so every picker gets its own store.
 */
export interface UserPickerState {
  debounced: string;
  setDebounced: (v: string) => void;
}

export function createUserPickerStore(initialQuery: string): StoreApi<UserPickerState> {
  return createStore<UserPickerState>()((set) => ({
    debounced: initialQuery,
    setDebounced: (v) => set({ debounced: v }),
  }));
}
