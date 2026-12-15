import { createStore, type StoreApi } from "zustand/vanilla";

/** What one `useFullRoomRetry` call shows on the full-room surface. */
export interface FullRoomRetryState {
  enabled: boolean;
  retrying: boolean;
  secondsUntilRetry: number;
  cooldownSeconds: number;
  setEnabled: (enabled: boolean) => void;
  setRetrying: (retrying: boolean) => void;
  setSecondsUntilRetry: (secondsUntilRetry: number) => void;
  setCooldownSeconds: (cooldownSeconds: number) => void;
  reset: () => void;
}

const initialFullRoomRetryState = { enabled: false, retrying: false, secondsUntilRetry: 0, cooldownSeconds: 0 };

export function createFullRoomRetryStore(): StoreApi<FullRoomRetryState> {
  return createStore<FullRoomRetryState>()((set) => ({
    ...initialFullRoomRetryState,
    setEnabled: (enabled) => set({ enabled }),
    setRetrying: (retrying) => set({ retrying }),
    setSecondsUntilRetry: (secondsUntilRetry) => set({ secondsUntilRetry }),
    setCooldownSeconds: (cooldownSeconds) => set({ cooldownSeconds }),
    reset: () => set(initialFullRoomRetryState),
  }));
}
