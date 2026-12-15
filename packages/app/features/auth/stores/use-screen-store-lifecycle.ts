import { useEffect, useRef } from "react";

/**
 * Gives a screen-scoped store the lifetime local component state had: it is
 * reset before the screen's first render, so a late async write that landed
 * after the previous mount went away is never shown, and reset again on
 * unmount, so drafts do not outlive the screen.
 */
export function useScreenStoreLifecycle(reset: () => void): void {
  const resetOnFirstRender = useRef(true);
  if (resetOnFirstRender.current) {
    resetOnFirstRender.current = false;
    reset();
  }
  useEffect(() => reset, [reset]);
}
