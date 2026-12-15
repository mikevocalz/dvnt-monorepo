import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Media visibility and lightbox flag on the post detail screen (`(protected)/post/[id]`), one instance per mounted post. */
export interface PostDetailState {
  mediaVisible: boolean;
  singleLightboxOpen: boolean;
  setMediaVisible: Setter<boolean>;
  setSingleLightboxOpen: Setter<boolean>;
}

export const postDetailStore = createScopedStore<PostDetailState>(
  (set) => ({
    mediaVisible: true,
    singleLightboxOpen: false,
    setMediaVisible: fieldSetter(set, "mediaVisible"),
    setSingleLightboxOpen: fieldSetter(set, "singleLightboxOpen"),
  }),
  "postDetailStore",
);
