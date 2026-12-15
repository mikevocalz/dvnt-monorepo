import { createStore, type StoreApi } from "zustand/vanilla";

/** The entry scope a `useRoomEntryScope` call has initialised. */
export interface RoomEntryScopeState {
  initializedScope: string | null;
  setInitializedScope: (scope: string | null) => void;
  reset: () => void;
}

export function createRoomEntryScopeStore(): StoreApi<RoomEntryScopeState> {
  return createStore<RoomEntryScopeState>()((set) => ({
    initializedScope: null,
    setInitializedScope: (initializedScope) => set({ initializedScope }),
    reset: () => set({ initializedScope: null }),
  }));
}
