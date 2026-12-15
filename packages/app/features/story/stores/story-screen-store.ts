import { create } from "zustand";

export type HeroVideoStatus = "loading" | "playing" | "blocked" | "error";

interface StoryScreenState {
  heroVideoStatus: HeroVideoStatus;
  activeChapter: number;
  setHeroVideoStatus: (v: HeroVideoStatus) => void;
  setActiveChapter: (v: number) => void;
  reset: () => void;
}

const initialStoryScreenState = {
  heroVideoStatus: "loading" as HeroVideoStatus,
  activeChapter: 0,
};

export const useStoryScreenStore = create<StoryScreenState>((set) => ({
  ...initialStoryScreenState,
  setHeroVideoStatus: (v) => set({ heroVideoStatus: v }),
  setActiveChapter: (v) => set({ activeChapter: v }),
  reset: () => set(initialStoryScreenState),
}));
