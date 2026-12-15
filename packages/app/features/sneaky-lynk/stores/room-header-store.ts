import { createStore, type StoreApi } from "zustand/vanilla";

export interface RoomHeaderMenuPlacement {
  top: number;
  left: number;
  maxHeight: number;
}

/** The web room header's compact actions menu: open, and where it sits. */
export interface RoomHeaderState {
  open: boolean;
  placement: RoomHeaderMenuPlacement;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  setPlacement: (placement: RoomHeaderMenuPlacement) => void;
  reset: () => void;
}

const initialRoomHeaderState = () => ({ open: false, placement: { top: 0, left: 0, maxHeight: 240 } });

export function createRoomHeaderStore(): StoreApi<RoomHeaderState> {
  return createStore<RoomHeaderState>()((set) => ({
    ...initialRoomHeaderState(),
    setOpen: (open) => set({ open }),
    toggle: () => set((s) => ({ open: !s.open })),
    setPlacement: (placement) => set({ placement }),
    reset: () => set(initialRoomHeaderState()),
  }));
}
