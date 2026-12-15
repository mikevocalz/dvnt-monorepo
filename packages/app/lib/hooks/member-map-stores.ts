import { createStore } from "zustand";

export type FailedEnable = "overall" | "sharing" | null;

export interface MemberMapArea {
  owner: string;
  generation: number;
  latitude: number;
  longitude: number;
  expiresAt: string;
}

/** Per-caller state of useLocationSettings. */
export interface LocationSettingsUiState {
  busy: boolean;
  now: number;
  error: string | null;
  failedEnable: FailedEnable;
  setBusy: (busy: boolean) => void;
  setNow: (now: number) => void;
  setError: (error: string | null) => void;
  setFailedEnable: (failedEnable: FailedEnable) => void;
}

export const createLocationSettingsUiStore = (now: number) =>
  createStore<LocationSettingsUiState>()((set) => ({
    busy: false,
    now,
    error: null,
    failedEnable: null,
    setBusy: (busy) => set({ busy }),
    setNow: (next) => set({ now: next }),
    setError: (error) => set({ error }),
    setFailedEnable: (failedEnable) => set({ failedEnable }),
  }));

/** Per-caller state of useMapSharingConsent. */
export interface MapSharingConsentState {
  busy: boolean;
  error: string | null;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
}

export const createMapSharingConsentStore = () =>
  createStore<MapSharingConsentState>()((set) => ({
    busy: false,
    error: null,
    setBusy: (busy) => set({ busy }),
    setError: (error) => set({ error }),
  }));

/** Per-caller state of useMemberMapPresence. */
export interface MemberMapPresenceState {
  error: string | null;
  isUpdating: boolean;
  now: number;
  localArea: MemberMapArea | null;
  setError: (error: string | null) => void;
  setUpdating: (isUpdating: boolean) => void;
  setNow: (now: number) => void;
  setLocalArea: (area: MemberMapArea | null) => void;
  /** Drop the local area once its fifteen-minute window has passed. */
  expireLocalArea: (now: number) => void;
}

export const createMemberMapPresenceStore = (now: number) =>
  createStore<MemberMapPresenceState>()((set) => ({
    error: null,
    isUpdating: false,
    now,
    localArea: null,
    setError: (error) => set({ error }),
    setUpdating: (isUpdating) => set({ isUpdating }),
    setNow: (next) => set({ now: next }),
    setLocalArea: (localArea) => set({ localArea }),
    expireLocalArea: (at) =>
      set((s) => (s.localArea && Date.parse(s.localArea.expiresAt) <= at ? { localArea: null } : s)),
  }));
