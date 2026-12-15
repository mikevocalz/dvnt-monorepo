import { createScopedStore, fieldSetter, type Setter } from "./scoped-store.ts";

/** Search box and pull-to-refresh flag on the followers and following screens (`(protected)/profile/followers`, `(protected)/profile/following`); each screen mounts its own instance. */
export interface FollowListState {
  searchQuery: string;
  isRefreshing: boolean;
  setSearchQuery: Setter<string>;
  setIsRefreshing: Setter<boolean>;
}

export const followListStore = createScopedStore<FollowListState>(
  (set) => ({
    searchQuery: "",
    isRefreshing: false,
    setSearchQuery: fieldSetter(set, "searchQuery"),
    setIsRefreshing: fieldSetter(set, "isRefreshing"),
  }),
  "followListStore",
);
