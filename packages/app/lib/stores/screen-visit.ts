import { useLayoutEffect } from "react";

/**
 * Visit tokens for global stores that hold one screen's UI state.
 *
 * Such a store outlives the screen, so a request started on one visit can
 * finish after the user left, or after they left and opened the screen again.
 * Writing its result then would flip flags on a visit that never made the
 * request. The store keeps a `visit` counter that every `reset()` bumps; the
 * screen resets on mount and on unmount (`useScreenVisit`), and each async
 * handler takes a `captureVisit` check before its first await and skips its
 * store writes once the check fails.
 */
export interface ScreenVisitState {
  visit: number;
  reset: () => void;
}

interface VisitStoreApi {
  getState: () => ScreenVisitState;
}

/** Starts a fresh visit when the screen mounts and ends it when it unmounts. */
export function useScreenVisit(store: VisitStoreApi): void {
  useLayoutEffect(() => {
    store.getState().reset();
    return () => store.getState().reset();
  }, [store]);
}

/** Returns a check that stays true only while the current visit lasts. */
export function captureVisit(store: VisitStoreApi): () => boolean {
  const visit = store.getState().visit;
  return () => store.getState().visit === visit;
}
