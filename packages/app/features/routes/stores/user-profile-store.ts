import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type ProfileTab = "posts" | "events";

/** Menu, avatar viewer, tab and message flags on the user profile screen (`(protected)/profile/[username]`), one instance per mounted profile. */
export interface UserProfileState {
  isCreatingConversation: boolean;
  menuVisible: boolean;
  isAvatarViewerOpen: boolean;
  activeTab: ProfileTab;
  setIsCreatingConversation: Setter<boolean>;
  setMenuVisible: Setter<boolean>;
  setIsAvatarViewerOpen: Setter<boolean>;
  setActiveTab: Setter<ProfileTab>;
}

export const userProfileStore = createScopedStore<UserProfileState>(
  (set) => ({
    isCreatingConversation: false,
    menuVisible: false,
    isAvatarViewerOpen: false,
    activeTab: "posts",
    setIsCreatingConversation: fieldSetter(set, "isCreatingConversation"),
    setMenuVisible: fieldSetter(set, "menuVisible"),
    setIsAvatarViewerOpen: fieldSetter(set, "isAvatarViewerOpen"),
    setActiveTab: fieldSetter(set, "activeTab"),
  }),
  "userProfileStore",
);
