import { create } from "zustand";

/**
 * Screen-local UI state for the web Edit Event screen: catalog load status and
 * media upload progress. The draft lives in the shared event-edit store; these
 * flags belong to one visit of the screen and are reset when it unmounts.
 */
interface EventEditWebState {
  tierLoadFailed: boolean;
  addonLoadFailed: boolean;
  catalogPending: boolean;
  /** Upload percentage while a save is running, or null when idle. */
  uploadPct: number | null;

  setTierLoadFailed: (v: boolean) => void;
  setAddonLoadFailed: (v: boolean) => void;
  setCatalogPending: (v: boolean) => void;
  setUploadPct: (v: number | null) => void;
  reset: () => void;
}

const initial = {
  tierLoadFailed: false,
  addonLoadFailed: false,
  catalogPending: true,
  uploadPct: null,
};

export const useEventEditWebStore = create<EventEditWebState>((set) => ({
  ...initial,
  setTierLoadFailed: (v) => set({ tierLoadFailed: v }),
  setAddonLoadFailed: (v) => set({ addonLoadFailed: v }),
  setCatalogPending: (v) => set({ catalogPending: v }),
  setUploadPct: (v) => set({ uploadPct: v }),
  reset: () => set(initial),
}));
