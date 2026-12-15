import { createScopedStore, fieldSetter, type Setter } from "../../../lib/stores/scoped-store";

/** Sign-in form on the login screen (`(auth)/login`). */
export interface LoginState {
  isSubmitting: boolean;
  setIsSubmitting: Setter<boolean>;
}

export const loginStore = createScopedStore<LoginState>(
  (set) => ({
    isSubmitting: false,
    setIsSubmitting: fieldSetter(set, "isSubmitting"),
  }),
);
