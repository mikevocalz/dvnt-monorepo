import { create } from "zustand";

export type WelcomeIdentityCheck = "checking" | "needed" | "error";

interface WelcomeState {
  step: number;
  identity: string[];
  audience: string;
  saving: boolean;
  locating: boolean;
  /** Result of reading the member's saved identity. "error" is NOT "needed". */
  check: WelcomeIdentityCheck;

  setStep: (v: number) => void;
  setIdentity: (v: string[] | ((prev: string[]) => string[])) => void;
  setAudience: (v: string) => void;
  setSaving: (v: boolean) => void;
  setLocating: (v: boolean) => void;
  setCheck: (v: WelcomeIdentityCheck) => void;
  reset: () => void;
}

const initialWelcomeState = {
  step: 0,
  identity: [] as string[],
  audience: "",
  saving: false,
  locating: false,
  check: "checking" as WelcomeIdentityCheck,
};

export const useWelcomeStore = create<WelcomeState>((set) => ({
  ...initialWelcomeState,

  setStep: (v) => set({ step: v }),
  setIdentity: (v) =>
    set((s) => ({ identity: typeof v === "function" ? v(s.identity) : v })),
  setAudience: (v) => set({ audience: v }),
  setSaving: (v) => set({ saving: v }),
  setLocating: (v) => set({ locating: v }),
  setCheck: (v) => set({ check: v }),
  reset: () => set(initialWelcomeState),
}));
