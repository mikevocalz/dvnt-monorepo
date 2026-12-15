import type { OwnIdentityLoad } from "@dvnt/app/lib/profile/own-identity";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/**
 * Form state on the native edit profile screen (`edit-profile`). The
 * name/bio/website/location fields stay in the lib `profile-store`.
 */
export interface EditProfileState {
  isSaving: boolean;
  newAvatarUri: string | null;
  requiredPhoto: boolean;
  username: string;
  usernameError: string;
  pronouns: string;
  gender: string;
  links: string[];
  newLink: string;
  showPronouns: boolean;
  showGender: boolean;
  sexuality: string[];
  eventAudience: string;
  identityLoad: OwnIdentityLoad;
  setIsSaving: Setter<boolean>;
  setNewAvatarUri: Setter<string | null>;
  setRequiredPhoto: Setter<boolean>;
  setUsername: Setter<string>;
  setUsernameError: Setter<string>;
  setPronouns: Setter<string>;
  setGender: Setter<string>;
  setLinks: Setter<string[]>;
  setNewLink: Setter<string>;
  setShowPronouns: Setter<boolean>;
  setShowGender: Setter<boolean>;
  setSexuality: Setter<string[]>;
  setEventAudience: Setter<string>;
  setIdentityLoad: Setter<OwnIdentityLoad>;
}

export const editProfileStore = createScopedStore<EditProfileState>(
  (set) => ({
    isSaving: false,
    newAvatarUri: null,
    requiredPhoto: false,
    username: "",
    usernameError: "",
    pronouns: "",
    gender: "",
    links: [],
    newLink: "",
    showPronouns: false,
    showGender: false,
    sexuality: [],
    eventAudience: "",
    identityLoad: { status: "loading" },
    setIsSaving: fieldSetter(set, "isSaving"),
    setNewAvatarUri: fieldSetter(set, "newAvatarUri"),
    setRequiredPhoto: fieldSetter(set, "requiredPhoto"),
    setUsername: fieldSetter(set, "username"),
    setUsernameError: fieldSetter(set, "usernameError"),
    setPronouns: fieldSetter(set, "pronouns"),
    setGender: fieldSetter(set, "gender"),
    setLinks: fieldSetter(set, "links"),
    setNewLink: fieldSetter(set, "newLink"),
    setShowPronouns: fieldSetter(set, "showPronouns"),
    setShowGender: fieldSetter(set, "showGender"),
    setSexuality: fieldSetter(set, "sexuality"),
    setEventAudience: fieldSetter(set, "eventAudience"),
    setIdentityLoad: fieldSetter(set, "identityLoad"),
  }),
  "editProfileStore",
);
