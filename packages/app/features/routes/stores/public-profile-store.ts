import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Avatar viewer on the public profile screen (`(public)/profile/[username]`), one instance per mounted profile. */
export interface PublicProfileState {
  isAvatarViewerOpen: boolean;
  setIsAvatarViewerOpen: Setter<boolean>;
}

export const publicProfileStore = createScopedStore<PublicProfileState>(
  (set) => ({
    isAvatarViewerOpen: false,
    setIsAvatarViewerOpen: fieldSetter(set, "isAvatarViewerOpen"),
  }),
  "publicProfileStore",
);
