import { createStore, type StoreApi } from "zustand/vanilla";

export interface TaggedUser {
  id: number;
  username: string;
  avatar: string;
  x: number;
  y: number;
}

export interface TagSearchResult {
  id: number;
  username: string;
  avatar: string;
}

export interface TagPosition {
  x: number;
  y: number;
}

type Update<T> = T | ((prev: T) => T);

export interface ImageTaggerState {
  tags: TaggedUser[];
  showTags: boolean;
  pendingPosition: TagPosition | null;
  searchQuery: string;
  searchResults: TagSearchResult[];
  isSearching: boolean;
  isSaving: boolean;
  setTags: (tags: Update<TaggedUser[]>) => void;
  toggleShowTags: () => void;
  setPendingPosition: (position: TagPosition | null) => void;
  setSearchQuery: (query: string) => void;
  setSearchResults: (results: TagSearchResult[]) => void;
  setIsSearching: (searching: boolean) => void;
  setIsSaving: (saving: boolean) => void;
}

export function createImageTaggerStore(
  initialTags: TaggedUser[],
): StoreApi<ImageTaggerState> {
  return createStore<ImageTaggerState>((set) => ({
    tags: initialTags,
    showTags: true,
    pendingPosition: null,
    searchQuery: "",
    searchResults: [],
    isSearching: false,
    isSaving: false,
    setTags: (tags) =>
      set((s) => ({ tags: typeof tags === "function" ? tags(s.tags) : tags })),
    toggleShowTags: () => set((s) => ({ showTags: !s.showTags })),
    setPendingPosition: (pendingPosition) => set({ pendingPosition }),
    setSearchQuery: (searchQuery) => set({ searchQuery }),
    setSearchResults: (searchResults) => set({ searchResults }),
    setIsSearching: (isSearching) => set({ isSearching }),
    setIsSaving: (isSaving) => set({ isSaving }),
  }));
}
