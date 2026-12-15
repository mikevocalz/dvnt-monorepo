/**
 * Defers work until the JS thread has a quiet moment.
 *
 * React Native 0.88 removed `InteractionManager` from core and points callers
 * at `requestIdleCallback`. The deadline keeps the work from being starved on
 * a busy screen: callers gate real features on it (the Stripe key, a keyboard
 * dismiss), so "eventually" has to mean soon. Runtimes without
 * `requestIdleCallback` fall back to a macrotask.
 */
const IDLE_DEADLINE_MS = 500;

export function runWhenIdle(task: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(() => task(), {
      timeout: IDLE_DEADLINE_MS,
    });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(task, 0);
  return () => clearTimeout(handle);
}
