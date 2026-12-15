import { createStore } from "zustand";

/** Lock screen state for the mounted BiometricLock. */
export interface BiometricLockState {
  isLocked: boolean;
  isAuthenticating: boolean;
  error: string | null;
  biometricName: string;
  setIsLocked: (isLocked: boolean) => void;
  setIsAuthenticating: (isAuthenticating: boolean) => void;
  setError: (error: string | null) => void;
  setBiometricName: (biometricName: string) => void;
}

export const createBiometricLockStore = () =>
  createStore<BiometricLockState>()((set) => ({
    isLocked: false,
    isAuthenticating: false,
    error: null,
    biometricName: "Face ID",
    setIsLocked: (isLocked) => set({ isLocked }),
    setIsAuthenticating: (isAuthenticating) => set({ isAuthenticating }),
    setError: (error) => set({ error }),
    setBiometricName: (biometricName) => set({ biometricName }),
  }));
