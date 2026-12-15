import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type ResetStatus = "checking" | "ready" | "success" | "invalid";

/** Token check and new-password form on the reset-password screen (`(auth)/reset-password`). */
export interface ResetPasswordState {
  status: ResetStatus;
  isSubmitting: boolean;
  setStatus: Setter<ResetStatus>;
  setIsSubmitting: Setter<boolean>;
}

export const resetPasswordStore = createScopedStore<ResetPasswordState>(
  (set) => ({
    status: "checking",
    isSubmitting: false,
    setStatus: fieldSetter(set, "status"),
    setIsSubmitting: fieldSetter(set, "isSubmitting"),
  }),
  "resetPasswordStore",
);
