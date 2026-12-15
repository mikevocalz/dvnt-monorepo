import { isActive, type LynkSession } from "../session/machine.ts";

/**
 * Whether this client should send presence heartbeats.
 *
 * A guest refused with room_full never leaves the session's `joining` state,
 * and `joining` counts as active, so without the refusal check the full-room
 * sheet kept heartbeating a room the guest was never let into
 * (10-feature-decisions, WS-7a question 5).
 *
 * `admitted` wins over a stale refusal: an automatic full-room retry can be
 * let in before the screen clears its join error, and an admitted member must
 * keep heartbeating.
 */
export function shouldSendHeartbeat(
  session: LynkSession,
  joinRefusal: { reason?: string } | null | undefined,
  admitted: boolean,
): boolean {
  if (joinRefusal?.reason === "room_full" && !admitted) return false;
  return isActive(session);
}
