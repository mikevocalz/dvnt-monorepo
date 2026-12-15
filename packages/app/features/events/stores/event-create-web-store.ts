import { create } from "zustand";

export interface RecoveredRoomLimit {
  roomId: string;
  limit: number;
}

/**
 * Screen-local UI state for the web Create Event screen. The draft itself
 * lives in the persisted create-event store; these flags belong to one visit
 * of the screen and are reset when it unmounts.
 */
interface EventCreateWebState {
  attempted: boolean;
  recoveredRoomLimit: RecoveredRoomLimit | null;
  busy: boolean;
  showAdvanced: boolean;

  setAttempted: (v: boolean) => void;
  setRecoveredRoomLimit: (v: RecoveredRoomLimit | null) => void;
  setBusy: (v: boolean) => void;
  toggleShowAdvanced: () => void;
  reset: () => void;
}

const initial = {
  attempted: false,
  recoveredRoomLimit: null,
  busy: false,
  showAdvanced: false,
};

export const useEventCreateWebStore = create<EventCreateWebState>((set) => ({
  ...initial,
  setAttempted: (v) => set({ attempted: v }),
  setRecoveredRoomLimit: (v) => set({ recoveredRoomLimit: v }),
  setBusy: (v) => set({ busy: v }),
  toggleShowAdvanced: () => set((s) => ({ showAdvanced: !s.showAdvanced })),
  reset: () => set(initial),
}));
