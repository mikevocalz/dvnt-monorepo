import { createStore } from "zustand/vanilla";

export type SignUpStep2Tab = "id" | "selfie";

export interface SignUpStep2State {
  activeTab: SignUpStep2Tab;
  isVerifying: boolean;
  permissionsGranted: boolean;
  matchConfidence: number | null;
  dobMismatch: string | null;
  failedAttempts: number;
  manualReviewSubmitted: boolean;
  createdAuthId: string | null;

  setActiveTab: (v: SignUpStep2Tab) => void;
  setIsVerifying: (v: boolean) => void;
  setPermissionsGranted: (v: boolean) => void;
  setMatchConfidence: (v: number | null) => void;
  setDobMismatch: (v: string | null) => void;
  setFailedAttempts: (v: number) => void;
  setManualReviewSubmitted: (v: boolean) => void;
  setCreatedAuthId: (v: string | null) => void;
}

/**
 * One store per mounted SignUpStep2, seeded with the tab named in the route
 * params so the first render already shows the right tab.
 */
export const createSignUpStep2Store = (initialTab: SignUpStep2Tab) =>
  createStore<SignUpStep2State>((set) => ({
    activeTab: initialTab,
    isVerifying: false,
    permissionsGranted: false,
    matchConfidence: null,
    dobMismatch: null,
    failedAttempts: 0,
    manualReviewSubmitted: false,
    createdAuthId: null,

    setActiveTab: (v) => set({ activeTab: v }),
    setIsVerifying: (v) => set({ isVerifying: v }),
    setPermissionsGranted: (v) => set({ permissionsGranted: v }),
    setMatchConfidence: (v) => set({ matchConfidence: v }),
    setDobMismatch: (v) => set({ dobMismatch: v }),
    setFailedAttempts: (v) => set({ failedAttempts: v }),
    setManualReviewSubmitted: (v) => set({ manualReviewSubmitted: v }),
    setCreatedAuthId: (v) => set({ createdAuthId: v }),
  }));
