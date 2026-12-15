import { create } from "zustand";

/**
 * Measurements for the web home feed masonry: the scroller's real width and
 * the natural height of each event card, keyed by
 * `feedEventCardMeasurementKey(id, width)` so a reflow at a new width
 * re-measures. Reset when the feed unmounts.
 */
interface HomeFeedLayoutState {
  measuredW: number;
  eventHeights: Record<string, number>;
  setMeasuredW: (measuredW: number) => void;
  /** Ignores sub-pixel jitter so a resize does not churn the masonry. */
  recordEventHeight: (key: string, height: number) => void;
  reset: () => void;
}

export const useHomeFeedLayoutStore = create<HomeFeedLayoutState>((set) => ({
  measuredW: 0,
  eventHeights: {},
  setMeasuredW: (measuredW) => set({ measuredW }),
  recordEventHeight: (key, height) =>
    set((s) =>
      Math.abs((s.eventHeights[key] ?? 0) - height) < 0.5
        ? s
        : { eventHeights: { ...s.eventHeights, [key]: height } },
    ),
  reset: () => set({ measuredW: 0, eventHeights: {} }),
}));
