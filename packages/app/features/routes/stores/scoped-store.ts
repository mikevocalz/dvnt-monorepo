import {
  createContext,
  createElement,
  useContext,
  useRef,
  type ReactNode,
} from "react";
import { createStore, useStore, type StateCreator, type StoreApi } from "zustand";

/**
 * Per-instance Zustand stores for route screens.
 *
 * Route screens with params (`post/[id]`, `profile/[username]`, ...) can sit
 * twice in one native stack, and list rows mount many times at once. A module
 * store created with `create()` would be shared by every mounted copy, so each
 * mount gets its own vanilla store instead (zustand's `createStore` +
 * `useStore`, the pattern zustand documents for "initialize state with props").
 * The store is created on the first render, lives as long as the component,
 * and is dropped on unmount, so leaving a screen discards its drafts the same
 * way component state did.
 *
 * Children that need the same instance read it through `Provider` and
 * `useScoped`.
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
  /** Shares an instance created with `useCreate` with descendants. */
  Provider: (props: { store: StoreApi<S>; children?: ReactNode }) => ReactNode;
  /** Reads a slice of the nearest `Provider`'s store. */
  useScoped: <U>(selector: (state: S) => U) => U;
  /** The nearest `Provider`'s store, for actions and imperative reads. */
  useScopedApi: () => StoreApi<S>;
  /** Builds a standalone instance outside React (tests, imperative callers). */
  create: (initial?: Partial<S>) => StoreApi<S>;
}

export function createScopedStore<S>(
  creator: StateCreator<S, [], []>,
  name: string,
): ScopedStore<S> {
  const Context = createContext<StoreApi<S> | null>(null);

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

  function Provider({
    store,
    children,
  }: {
    store: StoreApi<S>;
    children?: ReactNode;
  }): ReactNode {
    return createElement(Context.Provider, { value: store }, children);
  }

  function useScopedApi(): StoreApi<S> {
    const store = useContext(Context);
    if (!store) {
      throw new Error(`${name}: missing Provider above this component`);
    }
    return store;
  }

  function useScoped<U>(selector: (state: S) => U): U {
    return useStore(useScopedApi(), selector);
  }

  return { useCreate, Provider, useScoped, useScopedApi, create: make };
}

export { useStore };
