import { create } from "zustand";

/**
 * The post whose likers the root likes sheet is showing. Only
 * `LikesSheetProvider` reads it, so opening the sheet re-renders the provider
 * and nothing that calls `useLikesSheet()`.
 */
interface LikesSheetState {
  activePostId: string | null;
  setActivePostId: (activePostId: string | null) => void;
  reset: () => void;
}

export const useLikesSheetStore = create<LikesSheetState>((set) => ({
  activePostId: null,
  setActivePostId: (activePostId) => set({ activePostId }),
  reset: () => set({ activePostId: null }),
}));
