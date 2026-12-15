import { createStore, type StoreApi } from "zustand/vanilla";

/** The native connection notice: a rejoin in flight, and a slow first connect. */
export interface RoomConnectionNoticeState {
  retrying: boolean;
  takingLonger: boolean;
  setRetrying: (retrying: boolean) => void;
  setTakingLonger: (takingLonger: boolean) => void;
  reset: () => void;
}

export function createRoomConnectionNoticeStore(): StoreApi<RoomConnectionNoticeState> {
  return createStore<RoomConnectionNoticeState>()((set) => ({
    retrying: false,
    takingLonger: false,
    setRetrying: (retrying) => set({ retrying }),
    setTakingLonger: (takingLonger) => set({ takingLonger }),
    reset: () => set({ retrying: false, takingLonger: false }),
  }));
}
