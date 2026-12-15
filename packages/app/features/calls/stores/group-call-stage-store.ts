import { createStore, type StoreApi } from "zustand/vanilla";

export interface SpeakerChip {
  page: number;
  text: string;
}

/** The native group call stage: which page of people is shown, and the
 *  delayed "someone on another page is speaking" chip. */
export interface GroupCallStageState {
  page: number;
  speakerChip: SpeakerChip | null;
  setPage: (page: number) => void;
  setSpeakerChip: (speakerChip: SpeakerChip | null) => void;
  reset: () => void;
}

export function createGroupCallStageStore(): StoreApi<GroupCallStageState> {
  return createStore<GroupCallStageState>()((set) => ({
    page: 0,
    speakerChip: null,
    setPage: (page) => set({ page }),
    setSpeakerChip: (speakerChip) => set({ speakerChip }),
    reset: () => set({ page: 0, speakerChip: null }),
  }));
}
