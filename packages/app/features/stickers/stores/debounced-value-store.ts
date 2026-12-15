import { createStore } from "zustand/vanilla";

export interface DebouncedValueState {
  debounced: string;
  setDebounced: (v: string) => void;
  reset: () => void;
}

/** One store per useDebouncedValue call: the search and autocomplete hooks each debounce on their own timer. */
export function createDebouncedValueStore(initial: string) {
  return createStore<DebouncedValueState>((set) => ({
    debounced: initial,
    setDebounced: (v) => set({ debounced: v }),
    reset: () => set({ debounced: initial }),
  }));
}
