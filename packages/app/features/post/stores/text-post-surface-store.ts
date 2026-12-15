import { createStore, type StoreApi } from "zustand/vanilla";

export interface TextPostSurfaceState {
  width: number;
  setWidth: (width: number) => void;
}

export function createTextPostSurfaceStore(): StoreApi<TextPostSurfaceState> {
  return createStore<TextPostSurfaceState>((set) => ({
    width: 0,
    setWidth: (width) => set({ width }),
  }));
}
