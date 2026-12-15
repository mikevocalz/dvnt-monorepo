import { create } from "zustand";

interface NudityReviewDialogState {
  /** True when the browser has no working `<dialog>.showModal()` and the portal fallback renders. */
  useFallback: boolean;
  setUseFallback: (value: boolean) => void;
  reset: () => void;
}

export const initialNudityReviewDialogState = { useFallback: false };

export const useNudityReviewDialogStore = create<NudityReviewDialogState>((set) => ({
  ...initialNudityReviewDialogState,
  setUseFallback: (useFallback) => set({ useFallback }),
  reset: () => set(initialNudityReviewDialogState),
}));
