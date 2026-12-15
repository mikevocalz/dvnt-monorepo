/**
 * The "you're the only one here" hang-up clock for a web call.
 *
 * The clock exists because the last remote can vanish without a leave signal
 * (crash, closed tab). It is only meaningful while this client is connected:
 * during a reconnect the participant list is empty because WE dropped, not
 * because everyone left. A clock left running across that gap fires `leave()`
 * on a call the reconnect was about to restore.
 *
 * NOT here (honest scope): the interval itself, or the hang-up. This decides
 * what the caller does with its timer on each state change, nothing more.
 */

export interface AloneCountdownInput {
  /** The call's own phase; only "connected" may run the clock. */
  callPhase: string;
  remoteCount: number;
  /** A remote has been on this call at some point. */
  hadRemote: boolean;
  /** A countdown is currently running. */
  counting: boolean;
}

export interface AloneCountdownDecision {
  action: "start" | "cancel" | "keep";
  hadRemote: boolean;
}

export function decideAloneCountdown(input: AloneCountdownInput): AloneCountdownDecision {
  const { callPhase, remoteCount, hadRemote, counting } = input;
  // Not connected: nothing known about who is on the call, so no clock runs.
  // Coming back alone starts a fresh full grace window.
  if (callPhase !== "connected") return { action: counting ? "cancel" : "keep", hadRemote };
  if (remoteCount > 0) return { action: counting ? "cancel" : "keep", hadRemote: true };
  // Still ringing the first invitees: the clock only arms after someone was on.
  if (!hadRemote || counting) return { action: "keep", hadRemote };
  return { action: "start", hadRemote };
}

/** Whole seconds left, never negative. Zero means the grace window is over. */
export function aloneSecondsRemaining(deadlineMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}
