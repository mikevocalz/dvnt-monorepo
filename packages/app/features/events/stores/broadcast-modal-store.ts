import { createStore, type StoreApi } from "zustand/vanilla";
import type { BroadcastAudience } from "@dvnt/app/lib/api/privileged";

/** Draft message, audience and send flag for one native broadcast modal. */
export interface BroadcastModalState {
  message: string;
  audience: BroadcastAudience;
  sending: boolean;
  setMessage: (v: string) => void;
  setAudience: (v: BroadcastAudience) => void;
  setSending: (v: boolean) => void;
  reset: () => void;
}

export function createBroadcastModalStore(): StoreApi<BroadcastModalState> {
  return createStore<BroadcastModalState>()((set) => ({
    message: "",
    audience: "all",
    sending: false,
    setMessage: (v) => set({ message: v }),
    setAudience: (v) => set({ audience: v }),
    setSending: (v) => set({ sending: v }),
    reset: () => set({ message: "", audience: "all", sending: false }),
  }));
}
