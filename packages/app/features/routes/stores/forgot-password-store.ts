import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Recovery request form on the forgot-password screen (`(auth)/forgot-password`). */
export interface ForgotPasswordState {
  isSubmitting: boolean;
  submittedEmail: string | null;
  setIsSubmitting: Setter<boolean>;
  setSubmittedEmail: Setter<string | null>;
}

export const forgotPasswordStore = createScopedStore<ForgotPasswordState>(
  (set) => ({
    isSubmitting: false,
    submittedEmail: null,
    setIsSubmitting: fieldSetter(set, "isSubmitting"),
    setSubmittedEmail: fieldSetter(set, "submittedEmail"),
  }),
  "forgotPasswordStore",
);
