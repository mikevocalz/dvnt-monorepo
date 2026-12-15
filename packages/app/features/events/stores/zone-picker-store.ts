import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Search text for one time-zone picker (native `EventZonePicker`, web
 * `EventZonePickerWeb`). Create and edit screens each render their own picker,
 * so every picker gets its own store.
 */
export interface ZonePickerState {
  query: string;
  setQuery: (v: string) => void;
}

export function createZonePickerStore(): StoreApi<ZonePickerState> {
  return createStore<ZonePickerState>()((set) => ({
    query: "",
    setQuery: (v) => set({ query: v }),
  }));
}
