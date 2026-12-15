/**
 * Queue rules for `confirm()`. Pure state transitions, so node:test checks
 * them without React, React Native or a timer.
 */

export interface ConfirmOptions {
  /** The question, naming the action: "Delete this post?", not "Are you sure?". */
  title: string;
  /** What happens if the person confirms. */
  message?: string;
  /** The confirm button, as a verb: "Delete post". */
  confirmLabel: string;
  /** @default "Cancel" */
  cancelLabel?: string;
  /** Draws the confirm action as destructive and starts focus on Cancel. */
  destructive?: boolean;
}

export interface ConfirmRequest {
  id: number;
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
}

export interface ConfirmState {
  /** The dialog on screen, if any. */
  current: ConfirmRequest | null;
  /**
   * The most recent dialog. The host keeps drawing its text while the dialog
   * animates out, so the title does not blank before it has left the screen.
   */
  last: ConfirmRequest | null;
  /** Requests waiting for the screen, oldest first. */
  queue: readonly ConfirmRequest[];
  /** True between one dialog closing and the next being presented. */
  settling: boolean;
  nextId: number;
}

export const INITIAL_CONFIRM_STATE: ConfirmState = {
  current: null,
  last: null,
  queue: [],
  settling: false,
  nextId: 1,
};

/**
 * NYC-Tron UI's AlertDialog throws a RangeError for a blank confirm label,
 * and a blank title would present an unnamed dialog. Both get a plain
 * fallback so a careless call site still asks its question.
 */
export function normalizeConfirm(options: ConfirmOptions, id: number): ConfirmRequest {
  const text = (value: string | undefined, fallback: string): string =>
    typeof value === "string" && value.trim() !== "" ? value : fallback;
  const request: ConfirmRequest = {
    id,
    title: text(options.title, "Are you sure?"),
    confirmLabel: text(options.confirmLabel, "Confirm"),
    cancelLabel: text(options.cancelLabel, "Cancel"),
    destructive: options.destructive === true,
  };
  if (typeof options.message === "string" && options.message.trim() !== "") {
    request.message = options.message;
  }
  return request;
}

/** Adds a request: on screen at once when nothing is showing, else queued. */
export function enqueue(
  state: ConfirmState,
  options: ConfirmOptions,
): { state: ConfirmState; request: ConfirmRequest } {
  const request = normalizeConfirm(options, state.nextId);
  const nextId = state.nextId + 1;
  if (state.current === null && !state.settling) {
    return { state: { ...state, current: request, last: request, nextId }, request };
  }
  return { state: { ...state, queue: [...state.queue, request], nextId }, request };
}

/**
 * Closes the dialog with `id`. Returns the same state for a stale id, so a
 * second answer for a dialog that already closed changes nothing.
 *
 * The next queued request is NOT promoted here. iOS cannot present a new
 * alert while the previous one is still animating out, so the dialog goes
 * through a closed state first (`settling`) and `promote` runs after a delay.
 */
export function settle(state: ConfirmState, id: number): ConfirmState {
  if (state.current === null || state.current.id !== id) return state;
  // Always settle, even with an empty queue: a caller that awaits one answer
  // and asks again at once (a two-step confirmation) enqueues in the same
  // tick, and that second question must wait out the dismissal too.
  return { ...state, current: null, settling: true };
}

/** Presents the oldest queued request once the previous dialog has closed. */
export function promote(state: ConfirmState): ConfirmState {
  if (state.current !== null) return state;
  const [next, ...rest] = state.queue;
  if (!next) return { ...state, settling: false };
  return { ...state, current: next, last: next, queue: rest, settling: false };
}

/** Long enough for a SwiftUI alert to finish dismissing before the next presents. */
export const PRESENT_NEXT_DELAY_MS = 350;
