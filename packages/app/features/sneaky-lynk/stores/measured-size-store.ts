import { createStore, type StoreApi } from "zustand/vanilla";

export interface Size {
  width: number;
  height: number;
}

/** One element's last measured size. `null` means not measured yet where the
 *  caller distinguishes that from a zero-size box. */
export interface MeasuredSizeState<T extends Size | null> {
  size: T;
  /** Stores `{ width, height }` unless it equals the current size, so readers
   *  do not re-render on an unchanged measurement. */
  measure: (width: number, height: number) => void;
  reset: () => void;
}

export function createMeasuredSizeStore<T extends Size | null>(initial: T): StoreApi<MeasuredSizeState<T>> {
  return createStore<MeasuredSizeState<T>>()((set) => ({
    size: initial,
    measure: (width, height) => set((s) => (s.size?.width === width && s.size.height === height
      ? { size: s.size } : { size: { width, height } as T })),
    reset: () => set({ size: initial }),
  }));
}
