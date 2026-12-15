import { createStore, type StoreApi } from "zustand/vanilla";

/** One ticket's arrival-consent switch: a change in flight. Each row owns its own. */
export interface ArrivalConsentRowState {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  reset: () => void;
}

export function createArrivalConsentRowStore(): StoreApi<ArrivalConsentRowState> {
  return createStore<ArrivalConsentRowState>()((set) => ({
    busy: false,
    setBusy: (busy) => set({ busy }),
    reset: () => set({ busy: false }),
  }));
}
