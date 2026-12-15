import { create } from "zustand";
import type { stickerPacks } from "@dvnt/app/lib/constants/sticker-packs";

export type StickerSheetCategoryKey =
  | "dvnt"
  | "ballroom"
  | keyof typeof stickerPacks
  | "all";

interface StickerSheetContentState {
  activeCategory: StickerSheetCategoryKey;
  searchQuery: string;
  setActiveCategory: (v: StickerSheetCategoryKey) => void;
  setSearchQuery: (v: string) => void;
  reset: () => void;
}

const initialStickerSheetContentState = {
  activeCategory: "dvnt" as StickerSheetCategoryKey,
  searchQuery: "",
};

export const useStickerSheetContentStore = create<StickerSheetContentState>(
  (set) => ({
    ...initialStickerSheetContentState,
    setActiveCategory: (v) => set({ activeCategory: v }),
    setSearchQuery: (v) => set({ searchQuery: v }),
    reset: () => set(initialStickerSheetContentState),
  }),
);
