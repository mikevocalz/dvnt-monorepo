import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Search box on the manage close friends screen (`(protected)/close-friends`). */
export interface CloseFriendsState {
  searchQuery: string;
  debouncedQuery: string;
  setSearchQuery: Setter<string>;
  setDebouncedQuery: Setter<string>;
}

export const closeFriendsStore = createScopedStore<CloseFriendsState>(
  (set) => ({
    searchQuery: "",
    debouncedQuery: "",
    setSearchQuery: fieldSetter(set, "searchQuery"),
    setDebouncedQuery: fieldSetter(set, "debouncedQuery"),
  }),
  "closeFriendsStore",
);
