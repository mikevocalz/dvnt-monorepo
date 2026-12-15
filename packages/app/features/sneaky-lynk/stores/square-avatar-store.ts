import { createStore, type StoreApi } from "zustand/vanilla";

/** One avatar's last image URL that failed to load (it falls back to initials). */
export interface SquareAvatarState {
  failedUri: string | null;
  setFailedUri: (failedUri: string | null) => void;
  reset: () => void;
}

export function createSquareAvatarStore(): StoreApi<SquareAvatarState> {
  return createStore<SquareAvatarState>()((set) => ({
    failedUri: null,
    setFailedUri: (failedUri) => set({ failedUri }),
    reset: () => set({ failedUri: null }),
  }));
}
