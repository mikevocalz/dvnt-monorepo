import { create } from "zustand";
import type { ReportReason } from "@dvnt/app/lib/api/reports";

/**
 * Form state inside the root <ReportSheet />. `useReportSheetStore` (lib)
 * says which entity is being reported; this store holds the reason picked in
 * the sheet and whether the report request is in flight.
 */
interface ReportSheetUIState {
  selectedReason: ReportReason | null;
  submitting: boolean;
  setSelectedReason: (selectedReason: ReportReason | null) => void;
  setSubmitting: (submitting: boolean) => void;
  reset: () => void;
}

export const useReportSheetUIStore = create<ReportSheetUIState>((set) => ({
  selectedReason: null,
  submitting: false,
  setSelectedReason: (selectedReason) => set({ selectedReason }),
  setSubmitting: (submitting) => set({ submitting }),
  reset: () => set({ selectedReason: null, submitting: false }),
}));
