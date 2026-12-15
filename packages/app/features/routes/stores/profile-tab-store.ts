import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Avatar upload and viewer state on the own-profile tab (`(tabs)/profile`). */
export interface ProfileTabState {
  isUpdatingAvatar: boolean;
  avatarError: boolean;
  isAvatarViewerOpen: boolean;
  setIsUpdatingAvatar: Setter<boolean>;
  setAvatarError: Setter<boolean>;
  setIsAvatarViewerOpen: Setter<boolean>;
}

export const profileTabStore = createScopedStore<ProfileTabState>(
  (set) => ({
    isUpdatingAvatar: false,
    avatarError: false,
    isAvatarViewerOpen: false,
    setIsUpdatingAvatar: fieldSetter(set, "isUpdatingAvatar"),
    setAvatarError: fieldSetter(set, "avatarError"),
    setIsAvatarViewerOpen: fieldSetter(set, "isAvatarViewerOpen"),
  }),
  "profileTabStore",
);
