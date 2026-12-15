/**
 * Per-row Zustand stores for the web activity list. Every row renders its own
 * thumbnail and invite buttons, so each mount creates its own store and one
 * row's loading or accepted state never shows on another.
 */

import { createStore } from "zustand/vanilla";

export interface ThumbErrorState {
  errored: boolean;
  markErrored: () => void;
}

export function createThumbErrorStore() {
  return createStore<ThumbErrorState>((set) => ({
    errored: false,
    markErrored: () => set({ errored: true }),
  }));
}

export type CoOrgInviteAction = "accept" | "decline";
export type CoOrgInviteResolution = "accepted" | "declined";

export interface CoOrgInviteState {
  /** Which button is in flight; also the synchronous double-tap lock. */
  loading: CoOrgInviteAction | null;
  resolved: CoOrgInviteResolution | null;
  setLoading: (loading: CoOrgInviteAction | null) => void;
  setResolved: (resolved: CoOrgInviteResolution) => void;
}

export function createCoOrgInviteStore() {
  return createStore<CoOrgInviteState>((set) => ({
    loading: null,
    resolved: null,
    setLoading: (loading) => set({ loading }),
    setResolved: (resolved) => set({ resolved }),
  }));
}

export interface EventInviteAcceptState {
  loading: boolean;
  accepted: boolean;
  setLoading: (loading: boolean) => void;
  setAccepted: (accepted: boolean) => void;
}

export function createEventInviteAcceptStore() {
  return createStore<EventInviteAcceptState>((set) => ({
    loading: false,
    accepted: false,
    setLoading: (loading) => set({ loading }),
    setAccepted: (accepted) => set({ accepted }),
  }));
}
