import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type VerifyEmailStatus = "checking" | "success" | "error" | "waiting";

/** Verification progress on the verify-email screen (`(auth)/verify-email`). */
export interface VerifyEmailState {
  status: VerifyEmailStatus;
  setStatus: Setter<VerifyEmailStatus>;
}

export const verifyEmailStore = createScopedStore<VerifyEmailState>(
  (set) => ({
    status: "checking",
    setStatus: fieldSetter(set, "status"),
  }),
  "verifyEmailStore",
);
