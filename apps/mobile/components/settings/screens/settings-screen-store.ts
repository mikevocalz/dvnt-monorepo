import { createStore } from "zustand";

/** Account deletion and over-the-air update state for the mounted Settings screen. */
export interface SettingsScreenState {
  isDeleting: boolean;
  isCheckingUpdate: boolean;
  updateAvailable: boolean | null;
  isDownloading: boolean;
  setIsDeleting: (isDeleting: boolean) => void;
  setIsCheckingUpdate: (isCheckingUpdate: boolean) => void;
  setUpdateAvailable: (updateAvailable: boolean | null) => void;
  setIsDownloading: (isDownloading: boolean) => void;
}

export const createSettingsScreenStore = () =>
  createStore<SettingsScreenState>()((set) => ({
    isDeleting: false,
    isCheckingUpdate: false,
    updateAvailable: null,
    isDownloading: false,
    setIsDeleting: (isDeleting) => set({ isDeleting }),
    setIsCheckingUpdate: (isCheckingUpdate) => set({ isCheckingUpdate }),
    setUpdateAvailable: (updateAvailable) => set({ updateAvailable }),
    setIsDownloading: (isDownloading) => set({ isDownloading }),
  }));
