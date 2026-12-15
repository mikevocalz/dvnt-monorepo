import { create } from "zustand";

interface ForgotPasswordState {
  isSubmitting: boolean;
  submittedEmail: string | null;

  setIsSubmitting: (v: boolean) => void;
  setSubmittedEmail: (v: string | null) => void;
  reset: () => void;
}

const initialForgotPasswordState = {
  isSubmitting: false,
  submittedEmail: null as string | null,
};

export const useForgotPasswordStore = create<ForgotPasswordState>((set) => ({
  ...initialForgotPasswordState,

  setIsSubmitting: (v) => set({ isSubmitting: v }),
  setSubmittedEmail: (v) => set({ submittedEmail: v }),
  reset: () => set(initialForgotPasswordState),
}));
