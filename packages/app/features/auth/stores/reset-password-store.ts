import { create } from "zustand";

export type ResetPasswordStatus = "checking" | "ready" | "success" | "invalid";

interface ResetPasswordState {
  status: ResetPasswordStatus;
  isSubmitting: boolean;

  setStatus: (v: ResetPasswordStatus) => void;
  setIsSubmitting: (v: boolean) => void;
  reset: () => void;
}

const initialResetPasswordState = {
  status: "checking" as ResetPasswordStatus,
  isSubmitting: false,
};

export const useResetPasswordStore = create<ResetPasswordState>((set) => ({
  ...initialResetPasswordState,

  setStatus: (v) => set({ status: v }),
  setIsSubmitting: (v) => set({ isSubmitting: v }),
  reset: () => set(initialResetPasswordState),
}));
