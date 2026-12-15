import { createStore, type StoreApi } from "zustand/vanilla";

/** Speaker view's held main speaker, the off-page chip, and recent speakers. */
export interface HeldSpeakers {
  main: string | null;
  chip: string | null;
  recent: string[];
}

/** One stage's speech holds (speech-hold.ts decides them; this only keeps them). */
export interface SpeechHoldState {
  held: HeldSpeakers;
  /** Replaces the holds with `next(current)`; returning `current` changes nothing. */
  hold: (next: (current: HeldSpeakers) => HeldSpeakers) => void;
  reset: () => void;
}

const NO_HOLD: HeldSpeakers = { main: null, chip: null, recent: [] };

export function createSpeechHoldStore(): StoreApi<SpeechHoldState> {
  return createStore<SpeechHoldState>()((set) => ({
    held: NO_HOLD,
    hold: (next) => set((s) => ({ held: next(s.held) })),
    reset: () => set({ held: NO_HOLD }),
  }));
}
