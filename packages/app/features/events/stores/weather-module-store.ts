import { createStore, type StoreApi } from "zustand/vanilla";

/** Which forecast day one weather module has expanded; tapping it again collapses it. */
export interface WeatherModuleState {
  expandedIndex: number | null;
  toggleExpanded: (index: number) => void;
}

export function createWeatherModuleStore(): StoreApi<WeatherModuleState> {
  return createStore<WeatherModuleState>()((set) => ({
    expandedIndex: null,
    toggleExpanded: (index) => set((s) => ({ expandedIndex: s.expandedIndex === index ? null : index })),
  }));
}
