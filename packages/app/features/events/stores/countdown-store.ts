import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * The latest tick of one live countdown (event start chip, sale-start card,
 * sticky CTA sale pill). Each mounted countdown runs its own interval, so each
 * gets its own store, seeded with the value computed at mount.
 */
export interface CountdownState<T> {
  value: T;
  setValue: (v: T) => void;
}

export function createCountdownStore<T>(initial: T): StoreApi<CountdownState<T>> {
  return createStore<CountdownState<T>>()((set) => ({
    value: initial,
    setValue: (v) => set({ value: v }),
  }));
}
