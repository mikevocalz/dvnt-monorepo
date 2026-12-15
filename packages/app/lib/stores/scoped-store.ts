import { useRef } from "react";
import { createStore, type StateCreator, type StoreApi } from "zustand";

/**
 * Per-instance Zustand stores.
 *
 * Screens with params (`post/[id]`, `profile/[username]`, ...) can sit twice
 * in one native stack, and list rows mount many times at once. A module store
 * created with `create()` would be shared by every mounted copy, so each mount
 * gets its own vanilla store instead (zustand's `createStore` + `useStore`, the
 * pattern zustand documents for "initialize state with props"). The store is
 * created on the first render, lives as long as the component, and is dropped
 * on unmount, so leaving a screen discards its drafts the same way component
 * state did.
 */

export type SetStateAction<T> = T | ((prev: T) => T);
export type Setter<T> = (next: SetStateAction<T>) => void;

type SetFn<S> = StoreApi<S>["setState"];

/**
 * Builds a setter for one field that accepts a value or an updater function,
 * matching what call sites used to pass to a component state setter.
 */
export function fieldSetter<S, K extends keyof S>(
  set: SetFn<S>,
  key: K,
): Setter<S[K]> {
  return (next) =>
    set((state) => {
      const value =
        typeof next === "function"
          ? (next as (prev: S[K]) => S[K])(state[key])
          : next;
      if (Object.is(value, state[key])) return state;
      return { [key]: value } as unknown as Partial<S>;
    });
}

export interface ScopedStore<S> {
  /** Creates this component instance's store on first render and keeps it. */
  useCreate: (initial?: Partial<S> | (() => Partial<S>)) => StoreApi<S>;
  /** Builds a standalone instance outside React (tests, imperative callers). */
  create: (initial?: Partial<S>) => StoreApi<S>;
}

export function createScopedStore<S>(
  creator: StateCreator<S, [], []>,
): ScopedStore<S> {
  const make = (initial?: Partial<S>): StoreApi<S> => {
    const store = createStore<S>()(creator);
    if (initial) store.setState(initial);
    return store;
  };

  function useCreate(initial?: Partial<S> | (() => Partial<S>)): StoreApi<S> {
    const ref = useRef<StoreApi<S> | null>(null);
    if (ref.current === null) {
      ref.current = make(typeof initial === "function" ? initial() : initial);
    }
    return ref.current;
  }

  return { useCreate, create: make };
}
