import { create } from "zustand";

/**
 * Event the open web events map should pan to. Kept apart from the remembered
 * `selectedMapEventId` in the events screen store: a prior selection must not
 * override automatic own-area centering when the map opens, so this starts
 * empty on every open and is reset when the map unmounts.
 */
interface EventsMapFocusState {
  focusedEventId: string | null;
  setFocusedEventId: (v: string | null) => void;
  reset: () => void;
}

export const useEventsMapFocusStore = create<EventsMapFocusState>((set) => ({
  focusedEventId: null,
  setFocusedEventId: (v) => set({ focusedEventId: v }),
  reset: () => set({ focusedEventId: null }),
}));
