import { createStore, type StoreApi } from "zustand/vanilla";
import type { RefundResult } from "@dvnt/app/lib/api/privileged";

/** Reason draft, send flag and result for one native bulk-refund confirm modal. */
export interface RefundConfirmModalState {
  reason: string;
  sending: boolean;
  result: RefundResult | null;
  setReason: (v: string) => void;
  setSending: (v: boolean) => void;
  setResult: (v: RefundResult | null) => void;
  reset: () => void;
}

export function createRefundConfirmModalStore(): StoreApi<RefundConfirmModalState> {
  return createStore<RefundConfirmModalState>()((set) => ({
    reason: "",
    sending: false,
    result: null,
    setReason: (v) => set({ reason: v }),
    setSending: (v) => set({ sending: v }),
    setResult: (v) => set({ result: v }),
    reset: () => set({ reason: "", sending: false, result: null }),
  }));
}
