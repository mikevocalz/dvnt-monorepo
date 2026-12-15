import { create } from "zustand";
import type { SavedHandoff } from "../live-photo-handoff-draft";

type Update<T> = T | ((previous: T) => T);

interface NativeLivePhotoHandoffState {
  saved: SavedHandoff | null;
  loading: boolean;
  busy: boolean;
  error: string;
  notice: string;
  replaceConfirmed: boolean;
  setSaved: (value: Update<SavedHandoff | null>) => void;
  setLoading: (value: boolean) => void;
  setBusy: (value: boolean) => void;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
  setReplaceConfirmed: (value: boolean) => void;
  reset: () => void;
}

export const initialNativeLivePhotoHandoffState = {
  saved: null as SavedHandoff | null,
  loading: true,
  busy: false,
  error: "",
  notice: "",
  replaceConfirmed: false,
};

/** Browser-side state of the Live Photo app pickup panel on the Create Post screen. */
export const useNativeLivePhotoHandoffStore = create<NativeLivePhotoHandoffState>((set) => ({
  ...initialNativeLivePhotoHandoffState,
  setSaved: (value) => set((s) => ({ saved: typeof value === "function" ? value(s.saved) : value })),
  setLoading: (loading) => set({ loading }),
  setBusy: (busy) => set({ busy }),
  setError: (error) => set({ error }),
  setNotice: (notice) => set({ notice }),
  setReplaceConfirmed: (replaceConfirmed) => set({ replaceConfirmed }),
  reset: () => set(initialNativeLivePhotoHandoffState),
}));
