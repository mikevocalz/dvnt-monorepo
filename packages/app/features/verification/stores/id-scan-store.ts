import { create } from "zustand";

export type IdScanMode = "select" | "camera" | "preview" | "scanning";

type Updater<T> = T | ((prev: T) => T);

interface IdScanState {
  mode: IdScanMode;
  imageUri: string | null;
  busy: boolean;
  scanProgress: number;
  ocrText: string;
  extractedDob: string | null;

  setMode: (v: IdScanMode) => void;
  setImageUri: (v: string | null) => void;
  setBusy: (v: boolean) => void;
  setScanProgress: (v: Updater<number>) => void;
  setOcrText: (v: string) => void;
  setExtractedDob: (v: string | null) => void;
  reset: () => void;
}

const initialIdScanState = {
  mode: "select" as IdScanMode,
  imageUri: null as string | null,
  busy: false,
  scanProgress: 0,
  ocrText: "",
  extractedDob: null as string | null,
};

/**
 * Draft state for the ID scan tab. The picked or captured photo stays here
 * until the scan finishes; only the persisted copy goes to the MMKV-backed
 * useVerificationStore, so an unconfirmed draft never survives a restart.
 */
export const useIdScanStore = create<IdScanState>((set) => ({
  ...initialIdScanState,

  setMode: (v) => set({ mode: v }),
  setImageUri: (v) => set({ imageUri: v }),
  setBusy: (v) => set({ busy: v }),
  setScanProgress: (v) =>
    set((s) => ({
      scanProgress: typeof v === "function" ? v(s.scanProgress) : v,
    })),
  setOcrText: (v) => set({ ocrText: v }),
  setExtractedDob: (v) => set({ extractedDob: v }),
  reset: () => set({ ...initialIdScanState }),
}));
