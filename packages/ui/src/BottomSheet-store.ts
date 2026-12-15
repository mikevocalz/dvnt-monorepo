import { createStore } from 'zustand';

export interface BottomSheetState {
  currentIndex: number;
  containerHeight: number;
  setCurrentIndex: (currentIndex: number) => void;
  setContainerHeight: (containerHeight: number) => void;
}

/** One store per mounted web BottomSheet; stacked sheets keep their own index. */
export const createBottomSheetStore = (index: number, containerHeight: number) =>
  createStore<BottomSheetState>()((set) => ({
    currentIndex: index,
    containerHeight,
    setCurrentIndex: (currentIndex) => set({ currentIndex }),
    setContainerHeight: (containerHeight) => set({ containerHeight }),
  }));
