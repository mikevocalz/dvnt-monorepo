import { createStore } from "zustand/vanilla";

/**
 * Preview state for one media card. Every card in the picker grid owns its own
 * store, so a HEIC decode or failure on one card never shows on another.
 */
export interface StillPreviewState {
  /** Object URL of a JPEG copy decoded from a HEIC original. */
  decoded: string | null;
  failed: boolean;
  needsDecode: boolean;
  setDecoded: (value: string | null) => void;
  setFailed: (value: boolean) => void;
  setNeedsDecode: (value: boolean) => void;
  reset: () => void;
}

export const initialStillPreviewState = {
  decoded: null as string | null,
  failed: false,
  needsDecode: false,
};

export const createStillPreviewStore = () =>
  createStore<StillPreviewState>()((set) => ({
    ...initialStillPreviewState,
    setDecoded: (decoded) => set({ decoded }),
    setFailed: (failed) => set({ failed }),
    setNeedsDecode: (needsDecode) => set({ needsDecode }),
    reset: () => set(initialStillPreviewState),
  }));
