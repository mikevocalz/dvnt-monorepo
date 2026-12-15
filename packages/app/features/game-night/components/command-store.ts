import { createStore, type StoreApi } from "zustand/vanilla";

export interface CommandState {
  pending: boolean;
  error: string | null;
}

export interface CommandController {
  store: StoreApi<CommandState>;
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
  clearError: () => void;
  activate: () => void;
  dispose: () => void;
}

/** How long a command error stays on screen before it clears itself. */
export const COMMAND_ERROR_TTL_MS = 6000;

/**
 * One command controller per `useCommand()` call. Several buttons in the room
 * each own one, so pending/error must never be shared between them.
 */
export function createCommandController(
  describeError: (err: unknown) => string,
): CommandController {
  const store = createStore<CommandState>(() => ({
    pending: false,
    error: null,
  }));
  let alive = true;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const run = async (fn: () => Promise<unknown>) => {
    // Synchronous lock: two clicks in the same frame must not both fire —
    // each caller mints a fresh command UUID, so the server cannot dedupe.
    if (inFlight) return false;
    inFlight = true;
    store.setState({ pending: true, error: null });
    try {
      await fn();
      return true;
    } catch (err) {
      if (!alive) return false;
      store.setState({ error: describeError(err) });
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        if (alive) store.setState({ error: null });
      }, COMMAND_ERROR_TTL_MS);
      return false;
    } finally {
      inFlight = false;
      if (alive) store.setState({ pending: false });
    }
  };

  return {
    store,
    run,
    clearError: () => store.setState({ error: null }),
    activate: () => {
      alive = true;
    },
    dispose: () => {
      alive = false;
      clearTimer();
    },
  };
}
