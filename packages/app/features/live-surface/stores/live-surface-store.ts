import { createStore, type StoreApi } from "zustand/vanilla";
import type { LiveSurfacePayload } from "../types";

/** One `useLiveSurface` call: the last payload and whether a fetch is running. */
export interface LiveSurfaceState {
  payload: LiveSurfacePayload | null;
  isLoading: boolean;
  isLiveActivityEnabled: boolean;
  setPayload: (payload: LiveSurfacePayload | null) => void;
  setIsLoading: (isLoading: boolean) => void;
  setIsLiveActivityEnabled: (isLiveActivityEnabled: boolean) => void;
  reset: () => void;
}

const initialLiveSurfaceState = () => ({ payload: null as LiveSurfacePayload | null, isLoading: false, isLiveActivityEnabled: false });

export function createLiveSurfaceStore(): StoreApi<LiveSurfaceState> {
  return createStore<LiveSurfaceState>()((set) => ({
    ...initialLiveSurfaceState(),
    setPayload: (payload) => set({ payload }),
    setIsLoading: (isLoading) => set({ isLoading }),
    setIsLiveActivityEnabled: (isLiveActivityEnabled) => set({ isLiveActivityEnabled }),
    reset: () => set(initialLiveSurfaceState()),
  }));
}
