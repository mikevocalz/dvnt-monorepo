import { createStore } from "zustand/vanilla";

export type UsernameStatus = "idle" | "checking" | "available" | "taken";

export interface SignUpStep1State {
  showDatePicker: boolean;
  password: string;
  usernameStatus: UsernameStatus;
  usernameSuggestions: string[];
  isUserUnderage: boolean;
  dobError: string;

  setShowDatePicker: (v: boolean) => void;
  setPassword: (v: string) => void;
  setUsernameStatus: (v: UsernameStatus) => void;
  setUsernameSuggestions: (v: string[]) => void;
  setIsUserUnderage: (v: boolean) => void;
  setDobError: (v: string) => void;
}

/**
 * One store per mounted SignUpStep1. The password draft is seeded from the
 * signup form data on mount and is dropped with the store when the step
 * unmounts, the same lifetime the component's local state had.
 */
export const createSignUpStep1Store = (initialPassword: string) =>
  createStore<SignUpStep1State>((set) => ({
    showDatePicker: false,
    password: initialPassword,
    usernameStatus: "idle",
    usernameSuggestions: [],
    isUserUnderage: false,
    dobError: "",

    setShowDatePicker: (v) => set({ showDatePicker: v }),
    setPassword: (v) => set({ password: v }),
    setUsernameStatus: (v) => set({ usernameStatus: v }),
    setUsernameSuggestions: (v) => set({ usernameSuggestions: v }),
    setIsUserUnderage: (v) => set({ isUserUnderage: v }),
    setDobError: (v) => set({ dobError: v }),
  }));
