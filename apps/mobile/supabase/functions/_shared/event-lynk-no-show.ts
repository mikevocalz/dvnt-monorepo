/**
 * Host no-show on a Sneaky Lynk event.
 *
 * Guests paid for a live room at a stated time. If the host has not started it
 * once the grace time after the scheduled start has passed, the event is
 * cancelled and every ticket refunded through event-cancel's refund sweep.
 * Only an event held in its Lynk room qualifies: an in-person event must never
 * be refunded because a companion Lynk did not start.
 */
import { isSneakyLynkEvent } from "./event-access.ts";

/** How long after the scheduled start a host may still start the room. */
export const HOST_NO_SHOW_GRACE_MS = 15 * 60 * 1000;

/** Stored as events.cancel_reason; also how a refund run is recognised for resume. */
export const HOST_NO_SHOW_REASON =
  "The host did not start this Sneaky Lynk within 15 minutes of its start time.";

/** How long after the cancellation the sweep keeps resuming unfinished refunds. */
export const HOST_NO_SHOW_RESUME_MS = 2 * 60 * 60 * 1000;

type RoomStartHistory = { room_uuid?: string | null; live_at?: string | null; started_by?: string | null };

export interface NoShowEvent {
  status?: string | null;
  event_lynk_lifecycle?: RoomStartHistory | RoomStartHistory[] | null;
  start_date?: string | null;
  ticketing_enabled?: boolean | null;
  location_type?: string | null;
  lynk_room_id?: string | null;
  cancel_reason?: string | null;
  cancelled_at?: string | null;
}

/**
 * True once the grace time has passed and the room was never started.
 * `lifecycleState` is event_lynk_lifecycle.state: a room that went live, even
 * briefly, is not a no-show.
 */
export function isHostNoShow(event: NoShowEvent, lifecycleState: unknown, nowMs: number): boolean {
  if (!isSneakyLynkEvent(event) || event.ticketing_enabled !== true) return false;
  if (event.status !== "active" && event.status !== "published") return false;
  const record = event.event_lynk_lifecycle;
  const history = Array.isArray(record) ? record.find(row => row.room_uuid === event.lynk_room_id) : record;
  const expiredWithoutStart = lifecycleState === "ended" && history != null &&
    history.room_uuid === event.lynk_room_id && history.live_at === null && history.started_by === null;
  if (lifecycleState !== "scheduled" && lifecycleState !== "ready" && !expiredWithoutStart) return false;
  const start = Date.parse(event.start_date ?? "");
  return Number.isFinite(start) && nowMs >= start + HOST_NO_SHOW_GRACE_MS;
}

/** A no-show cancellation whose refunds may still be in progress. */
export function isHostNoShowRefundResumable(event: NoShowEvent, nowMs: number): boolean {
  if (event.status !== "cancelled" || event.cancel_reason !== HOST_NO_SHOW_REASON) return false;
  const cancelled = Date.parse(event.cancelled_at ?? "");
  return Number.isFinite(cancelled) && nowMs >= cancelled && nowMs - cancelled <= HOST_NO_SHOW_RESUME_MS;
}
