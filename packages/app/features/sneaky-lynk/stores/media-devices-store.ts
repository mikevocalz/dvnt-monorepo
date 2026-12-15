import { createStore, type StoreApi } from "zustand/vanilla";

/** One `useMediaDevices` call's browser device inventory. */
export interface MediaDevicesState {
  devices: MediaDeviceInfo[];
  error: string | null;
  /** Bumped by `refresh` to enumerate again. */
  revision: number;
  setDevices: (devices: MediaDeviceInfo[]) => void;
  setError: (error: string | null) => void;
  bumpRevision: () => void;
  reset: () => void;
}

const initialMediaDevicesState = { devices: [] as MediaDeviceInfo[], error: null as string | null, revision: 0 };

export function createMediaDevicesStore(): StoreApi<MediaDevicesState> {
  return createStore<MediaDevicesState>()((set) => ({
    ...initialMediaDevicesState,
    setDevices: (devices) => set({ devices }),
    setError: (error) => set({ error }),
    bumpRevision: () => set((s) => ({ revision: s.revision + 1 })),
    reset: () => set(initialMediaDevicesState),
  }));
}
