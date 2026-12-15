import { createStore, type StoreApi } from "zustand/vanilla";

/** Search text and location-request flag for one native city picker sheet. */
export interface CityPickerSheetState {
  searchQuery: string;
  requestingLocation: boolean;
  setSearchQuery: (v: string) => void;
  setRequestingLocation: (v: boolean) => void;
}

export function createCityPickerSheetStore(): StoreApi<CityPickerSheetState> {
  return createStore<CityPickerSheetState>()((set) => ({
    searchQuery: "",
    requestingLocation: false,
    setSearchQuery: (v) => set({ searchQuery: v }),
    setRequestingLocation: (v) => set({ requestingLocation: v }),
  }));
}
