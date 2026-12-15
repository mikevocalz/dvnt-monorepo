import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Busy flag for one pending-transfer card on the web My Tickets screen. Each
 * card owns its own store so accepting one transfer never disables another.
 */
export interface PendingTransferCardState {
  isActing: boolean;
  setIsActing: (v: boolean) => void;
}

export function createPendingTransferCardStore(): StoreApi<PendingTransferCardState> {
  return createStore<PendingTransferCardState>()((set) => ({
    isActing: false,
    setIsActing: (v) => set({ isActing: v }),
  }));
}
