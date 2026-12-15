import { createStore } from 'zustand';

/**
 * Index bookkeeping for one mounted web StoryViewer.
 * `activeIndex` is what the player reports as showing, `requestedIndex` is what
 * we ask it to seek to, and `previousIndex` is the last `currentIndex` prop seen.
 */
export interface StoryViewerState {
  activeIndex: number;
  previousIndex: number;
  requestedIndex: number;
  videoLoading: boolean;
  setActiveIndex: (activeIndex: number) => void;
  setVideoLoading: (videoLoading: boolean) => void;
  /** Accept a new `currentIndex` prop; only seek when it differs from what is showing. */
  syncCurrentIndex: (currentIndex: number) => void;
}

/**
 * The seek the player should receive for this render. A new prop that differs
 * from what is showing seeks at once; the player's own index echoed back as a
 * prop does not, since the library treats that as a seek and pauses.
 */
export function requestedIndexFor(
  state: Pick<StoryViewerState, 'activeIndex' | 'previousIndex' | 'requestedIndex'>,
  currentIndex: number,
): number {
  return currentIndex !== state.previousIndex && currentIndex !== state.activeIndex
    ? currentIndex
    : state.requestedIndex;
}

export const createStoryViewerStore = (currentIndex: number, videoLoading: boolean) =>
  createStore<StoryViewerState>()((set) => ({
    activeIndex: currentIndex,
    previousIndex: currentIndex,
    requestedIndex: currentIndex,
    videoLoading,
    setActiveIndex: (activeIndex) => set({ activeIndex }),
    setVideoLoading: (next) => set({ videoLoading: next }),
    syncCurrentIndex: (index) =>
      set((s) =>
        index === s.previousIndex
          ? s
          : { previousIndex: index, requestedIndex: requestedIndexFor(s, index) },
      ),
  }));
