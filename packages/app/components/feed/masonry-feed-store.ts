import { createStore } from "zustand";

/** Layout and warm-up state for one mounted masonry feed. */
export interface MasonryFeedState {
  /** Width the feed region measured on layout; null until the first layout. */
  containerWidth: number | null;
  /** Bumped after scroll/layout settles so visible cells re-measure. */
  viewportRevision: number;
  firstPageMediaPrefetched: boolean;
  setContainerWidth: (containerWidth: number) => void;
  bumpViewportRevision: () => void;
  setFirstPageMediaPrefetched: (firstPageMediaPrefetched: boolean) => void;
}

export const createMasonryFeedStore = () =>
  createStore<MasonryFeedState>()((set) => ({
    containerWidth: null,
    viewportRevision: 0,
    firstPageMediaPrefetched: false,
    setContainerWidth: (containerWidth) =>
      set((s) => (s.containerWidth === containerWidth ? s : { containerWidth })),
    bumpViewportRevision: () => set((s) => ({ viewportRevision: s.viewportRevision + 1 })),
    setFirstPageMediaPrefetched: (firstPageMediaPrefetched) => set({ firstPageMediaPrefetched }),
  }));
