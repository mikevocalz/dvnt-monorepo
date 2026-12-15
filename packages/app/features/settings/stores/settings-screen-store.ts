import { create } from "zustand";

interface SettingsScreenState {
  isDeleting: boolean;
  isCheckingUpdate: boolean;
  updateAvailable: boolean | null;
  isDownloading: boolean;

  setIsDeleting: (v: boolean) => void;
  setIsCheckingUpdate: (v: boolean) => void;
  setUpdateAvailable: (v: boolean | null) => void;
  setIsDownloading: (v: boolean) => void;
  reset: () => void;
}

const initialSettingsScreenState = {
  isDeleting: false,
  isCheckingUpdate: false,
  updateAvailable: null as boolean | null,
  isDownloading: false,
};

/**
 * Transient state for the native Settings screen (SettingsScreen.ios.tsx and
 * SettingsScreen.android.tsx; only one of them mounts). Separate from
 * ota-update-store, which drives the global OTA banner.
 */
export const useSettingsScreenStore = create<SettingsScreenState>((set) => ({
  ...initialSettingsScreenState,

  setIsDeleting: (v) => set({ isDeleting: v }),
  setIsCheckingUpdate: (v) => set({ isCheckingUpdate: v }),
  setUpdateAvailable: (v) => set({ updateAvailable: v }),
  setIsDownloading: (v) => set({ isDownloading: v }),
  reset: () => set({ ...initialSettingsScreenState }),
}));
