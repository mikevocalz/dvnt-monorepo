import { createStore } from "zustand/vanilla";

/**
 * Whether one search tile's cover image failed to load. Each tile owns a
 * store, so a broken cover on one post never hides another post's cover.
 */
export interface PostTileCoverState {
  coverFailed: boolean;
  markCoverFailed: () => void;
}

export function createPostTileCoverStore() {
  return createStore<PostTileCoverState>((set) => ({
    coverFailed: false,
    markCoverFailed: () => set({ coverFailed: true }),
  }));
}
