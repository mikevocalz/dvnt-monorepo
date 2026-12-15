import { create } from "zustand";

interface BrowserMediaPickerState {
  /** Label of the file read or pairing check in flight, or null when idle. */
  pending: string | null;
  error: string | null;
  setPending: (value: string | null) => void;
  setError: (value: string | null) => void;
  reset: () => void;
}

export const initialBrowserMediaPickerState = {
  pending: null as string | null,
  error: null as string | null,
};

export const useBrowserMediaPickerStore = create<BrowserMediaPickerState>((set) => ({
  ...initialBrowserMediaPickerState,
  setPending: (pending) => set({ pending }),
  setError: (error) => set({ error }),
  reset: () => set(initialBrowserMediaPickerState),
}));
