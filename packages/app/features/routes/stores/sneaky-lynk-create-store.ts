import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type SneakyLynkInvitee = {
  id: string;
  authId: string;
  username: string;
  avatar: string;
};

/** Draft form on the Create Lynk screen (`sneaky-lynk/create`). */
export interface SneakyLynkCreateState {
  title: string;
  description: string;
  hasVideo: boolean;
  isPublic: boolean;
  appOnly: boolean;
  isCreating: boolean;
  inviteSearch: string;
  createError: string | null;
  invitees: SneakyLynkInvitee[];
  setTitle: Setter<string>;
  setDescription: Setter<string>;
  setHasVideo: Setter<boolean>;
  setIsPublic: Setter<boolean>;
  setAppOnly: Setter<boolean>;
  setIsCreating: Setter<boolean>;
  setInviteSearch: Setter<string>;
  setCreateError: Setter<string | null>;
  setInvitees: Setter<SneakyLynkInvitee[]>;
}

export const sneakyLynkCreateStore = createScopedStore<SneakyLynkCreateState>(
  (set) => ({
    title: "",
    description: "",
    hasVideo: false,
    isPublic: true,
    appOnly: false,
    isCreating: false,
    inviteSearch: "",
    createError: null,
    invitees: [],
    setTitle: fieldSetter(set, "title"),
    setDescription: fieldSetter(set, "description"),
    setHasVideo: fieldSetter(set, "hasVideo"),
    setIsPublic: fieldSetter(set, "isPublic"),
    setAppOnly: fieldSetter(set, "appOnly"),
    setIsCreating: fieldSetter(set, "isCreating"),
    setInviteSearch: fieldSetter(set, "inviteSearch"),
    setCreateError: fieldSetter(set, "createError"),
    setInvitees: fieldSetter(set, "invitees"),
  }),
  "sneakyLynkCreateStore",
);
