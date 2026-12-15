import { create } from "zustand";

export type PhoneTab = "feed" | "events" | "profile";

type Updater<T> = T | ((prev: T) => T);

interface PhoneStageState {
  activeTab: PhoneTab;
  toast: string | null;
  systemLogs: string[];
  setActiveTab: (v: PhoneTab) => void;
  setToast: (v: string | null) => void;
  setSystemLogs: (v: Updater<string[]>) => void;
  reset: () => void;
}

const createInitialPhoneStageState = () => ({
  activeTab: "feed" as PhoneTab,
  toast: null as string | null,
  systemLogs: [
    "DVNT Mobile System: Secure Session Booted",
    "Passport Cryptography Matrix: Loaded",
  ],
});

/** UI state for the landing page's interactive phone (PhoneStage.web.tsx, mounted once). */
export const usePhoneStageStore = create<PhoneStageState>((set) => ({
  ...createInitialPhoneStageState(),
  setActiveTab: (v) => set({ activeTab: v }),
  setToast: (v) => set({ toast: v }),
  setSystemLogs: (v) =>
    set((s) => ({
      systemLogs: typeof v === "function" ? v(s.systemLogs) : v,
    })),
  reset: () => set(createInitialPhoneStageState()),
}));
