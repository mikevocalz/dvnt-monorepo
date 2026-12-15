import { createStore, type StoreApi } from "zustand/vanilla";

/** Whether one event map card is handing off to the maps app for directions. */
export interface EventMapSectionState {
  isOpeningDirections: boolean;
  setIsOpeningDirections: (v: boolean) => void;
}

export function createEventMapSectionStore(): StoreApi<EventMapSectionState> {
  return createStore<EventMapSectionState>()((set) => ({
    isOpeningDirections: false,
    setIsOpeningDirections: (v) => set({ isOpeningDirections: v }),
  }));
}
