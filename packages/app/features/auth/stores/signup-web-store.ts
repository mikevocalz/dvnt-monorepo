import { create } from "zustand";

export type SignupLegalDoc = null | "terms" | "privacy";

interface SignupWebState {
  isSubmitting: boolean;
  activeStep: number;
  verificationStartError: string | null;
  agreedToTerms: boolean;
  legalDoc: SignupLegalDoc;

  setIsSubmitting: (v: boolean) => void;
  setActiveStep: (v: number) => void;
  setVerificationStartError: (v: string | null) => void;
  setAgreedToTerms: (v: boolean) => void;
  setLegalDoc: (v: SignupLegalDoc) => void;
  reset: () => void;
}

const initialSignupWebState = {
  isSubmitting: false,
  activeStep: 0,
  verificationStartError: null as string | null,
  agreedToTerms: false,
  legalDoc: null as SignupLegalDoc,
};

/**
 * Web signup screen state. Separate from lib/stores/signup-store.ts, which
 * drives the native multi-step flow and outlives its screens.
 */
export const useSignupWebStore = create<SignupWebState>((set) => ({
  ...initialSignupWebState,

  setIsSubmitting: (v) => set({ isSubmitting: v }),
  setActiveStep: (v) => set({ activeStep: v }),
  setVerificationStartError: (v) => set({ verificationStartError: v }),
  setAgreedToTerms: (v) => set({ agreedToTerms: v }),
  setLegalDoc: (v) => set({ legalDoc: v }),
  reset: () => set(initialSignupWebState),
}));
