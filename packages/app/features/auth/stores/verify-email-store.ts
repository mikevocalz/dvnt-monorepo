import { create } from "zustand";

export type VerifyEmailStatus = "checking" | "success" | "error" | "waiting";

interface VerifyEmailState {
  status: VerifyEmailStatus;

  setStatus: (v: VerifyEmailStatus) => void;
  reset: () => void;
}

const initialVerifyEmailState = {
  status: "checking" as VerifyEmailStatus,
};

export const useVerifyEmailStore = create<VerifyEmailState>((set) => ({
  ...initialVerifyEmailState,

  setStatus: (v) => set({ status: v }),
  reset: () => set(initialVerifyEmailState),
}));
