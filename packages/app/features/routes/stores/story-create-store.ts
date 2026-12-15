import { createScopedStore, fieldSetter, type Setter } from "./scoped-store.ts";

/**
 * Video preview playback on the story create screen (`story/create`). Each
 * `StoryVideoPreview` creates its own instance.
 */
export interface StoryCreateState {
  isPlaying: boolean;
  setIsPlaying: Setter<boolean>;
}

export const storyCreateStore = createScopedStore<StoryCreateState>(
  (set) => ({
    isPlaying: false,
    setIsPlaying: fieldSetter(set, "isPlaying"),
  }),
  "storyCreateStore",
);
