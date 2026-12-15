import { create } from "zustand";
import type { TaggedUser } from "../ui/story-tag-picker";

interface StoryTagPickerState {
  query: string;
  results: TaggedUser[];
  isSearching: boolean;
  setQuery: (v: string) => void;
  setResults: (v: TaggedUser[]) => void;
  setIsSearching: (v: boolean) => void;
  reset: () => void;
}

const initialStoryTagPickerState = {
  query: "",
  results: [] as TaggedUser[],
  isSearching: false,
};

export const useStoryTagPickerStore = create<StoryTagPickerState>((set) => ({
  ...initialStoryTagPickerState,
  setQuery: (v) => set({ query: v }),
  setResults: (v) => set({ results: v }),
  setIsSearching: (v) => set({ isSearching: v }),
  reset: () => set(initialStoryTagPickerState),
}));
