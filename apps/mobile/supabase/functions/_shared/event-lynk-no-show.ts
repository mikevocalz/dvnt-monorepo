/**
 * Host no-show on a Sneaky Lynk event.
 *
 * Guests paid for a live Lynk at a stated time. The event is cancelled and
 * every ticket refunded through event-cancel when the host never started it
 * within the grace time after the scheduled start, or when it ended within
 * 10 minutes of going live and the host did not restart it in the same room.
 * Which events qualify is decided in SQL (event_lynk_no_show_kind and
 * claim_event_lynk_no_show_cancellation in
 * 20261210180000_sneaky_lynk_event_seats.sql); these are the shared constants.
 */

/** How long after the scheduled start a host may still start the room. */
export const HOST_NO_SHOW_GRACE_MS = 15 * 60 * 1000;

/** events.cancel_reason when the host never started the Lynk. */
export const HOST_NO_SHOW_REASON =
  "The host did not start this Sneaky Lynk within 15 minutes of its start time.";

/** events.cancel_reason when the Lynk ended within 10 minutes of going live. */
export const HOST_SHORT_SESSION_REASON =
  "The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.";

/** Both no-show reasons: how a refund run is recognised. */
export const HOST_NO_SHOW_REASONS = [HOST_NO_SHOW_REASON, HOST_SHORT_SESSION_REASON] as const;
