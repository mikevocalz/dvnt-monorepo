import { createScopedStore, fieldSetter, type Setter } from "../../../lib/stores/scoped-store";

/** Video poster visibility on the story viewer screen (`story/[id]`). */
export interface StoryViewerRouteState {
  showVideoPoster: boolean;
  setShowVideoPoster: Setter<boolean>;
}

export const storyViewerRouteStore = createScopedStore<StoryViewerRouteState>(
  (set) => ({
    showVideoPoster: true,
    setShowVideoPoster: fieldSetter(set, "showVideoPoster"),
  }),
);
