import type { CoOrgRole } from "@dvnt/app/lib/api/privileged";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Invite form on the event staff screen (`events/[id]/staff`). */
export interface EventStaffState {
  inviteOpen: boolean;
  usernameInput: string;
  roleInput: CoOrgRole;
  setInviteOpen: Setter<boolean>;
  setUsernameInput: Setter<string>;
  setRoleInput: Setter<CoOrgRole>;
  resetInvite: () => void;
}

export const eventStaffStore = createScopedStore<EventStaffState>(
  (set) => ({
    inviteOpen: false,
    usernameInput: "",
    roleInput: "scanner",
    setInviteOpen: fieldSetter(set, "inviteOpen"),
    setUsernameInput: fieldSetter(set, "usernameInput"),
    setRoleInput: fieldSetter(set, "roleInput"),
    resetInvite: () =>
      set({ inviteOpen: false, usernameInput: "", roleInput: "scanner" }),
  }),
  "eventStaffStore",
);
