import { createStore, type StoreApi } from "zustand/vanilla";

/** The Stripe Sneaky plan picker: which plan is highlighted and which one is
 *  being checked out. */
export interface StripePlanPickerState {
  loadingPlanId: string | null;
  selectedPlan: string;
  setLoadingPlanId: (loadingPlanId: string | null) => void;
  setSelectedPlan: (selectedPlan: string) => void;
  reset: () => void;
}

export function createStripePlanPickerStore(): StoreApi<StripePlanPickerState> {
  return createStore<StripePlanPickerState>()((set) => ({
    loadingPlanId: null,
    selectedPlan: "host_25",
    setLoadingPlanId: (loadingPlanId) => set({ loadingPlanId }),
    setSelectedPlan: (selectedPlan) => set({ selectedPlan }),
    reset: () => set({ loadingPlanId: null, selectedPlan: "host_25" }),
  }));
}
