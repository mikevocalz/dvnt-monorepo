/**
 * Client half of the event Sneaky Lynk waiting room.
 *
 * The server owns every decision (apps/mobile/supabase/functions/event-lynk-room):
 * who is a host, whether the room is live, who may wait. These helpers only
 * decide what to SHOW.
 */
import type { EventRole } from "./event-role";
import type { EventLynkState } from "../api/event-lynk";

/**
 * How often a guest in the waiting room heartbeats "wait", and how often a
 * host's waiting list refreshes. Mirrors WAIT_HEARTBEAT_MS in
 * event-lynk-room/index.ts; event-lynk.test.ts fails if the two drift.
 */
export const EVENT_LYNK_WAIT_POLL_MS = 5_000;

/**
 * A Sneaky Lynk event is held in its Lynk room: virtual, with a linked room.
 * Mirrors isSneakyLynkEvent in _shared/event-access.ts, for display only; the
 * server decides admission.
 */
export function isSneakyLynkEvent(
  event: { locationType?: string | null; lynkRoomId?: string | null } | null | undefined,
): boolean {
  return event?.locationType === "virtual" && !!event.lynkRoomId;
}

/**
 * Minutes after the scheduled start a host may still start the room before the
 * event is cancelled and refunded. Mirrors HOST_NO_SHOW_GRACE_MS in
 * _shared/event-lynk-no-show.ts; event-lynk.test.ts fails if the two drift.
 */
export const EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN = 15;

/** events.cancel_reason of a no-show cancellation. Mirrors HOST_NO_SHOW_REASON. */
export const EVENT_LYNK_HOST_NO_SHOW_REASON =
  "The host did not start this Sneaky Lynk within 15 minutes of its start time.";

/** events.cancel_reason when the Lynk ended in its first 10 minutes and was not restarted. */
export const EVENT_LYNK_ENDED_EARLY_REASON =
  "The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.";

export type EventLynkHostNoShowKind = "no_start" | "ended_early";

/** Which automatic refund cancelled the event, or null for any other reason. */
export function eventLynkHostNoShowKind(cancelReason: string | null | undefined): EventLynkHostNoShowKind | null {
  if (cancelReason === EVENT_LYNK_HOST_NO_SHOW_REASON) return "no_start";
  if (cancelReason === EVENT_LYNK_ENDED_EARLY_REASON) return "ended_early";
  return null;
}

/** Minutes before the start time a host may start a Sneaky Lynk event. */
export const EVENT_LYNK_EARLY_START_MIN = 15;

/** The earliest a host may start: the start time minus EVENT_LYNK_EARLY_START_MIN. */
export function eventLynkOpensAt(startsAt: string | null | undefined): string | null {
  const start = Date.parse(startsAt ?? "");
  return Number.isFinite(start) ? new Date(start - EVENT_LYNK_EARLY_START_MIN * 60_000).toISOString() : null;
}

export function isEventLynkTerminalState(state: EventLynkState | null | undefined): boolean {
  return state === "ended" || state === "cancelled";
}

/**
 * Tickets a Sneaky Lynk event sells, comps included: one seat each out of the
 * room seat cap (lynk_room_seat_cap()), less one for the host and one for a
 * co-host. Mirrors sneaky_lynk_event_host_seats on the server.
 */
export function eventLynkTicketLimit(hasCohost: boolean, seatCap: number): number {
  return seatCap - (hasCohost ? 2 : 1);
}

const LIVE_CHECK_LEAD_MS = 30 * 60_000;

/**
 * How often the event page asks whether the room is live. A host may start
 * early, so the question is always asked, but only near the start time is it
 * asked at the live list's own pace.
 */
export function eventLynkLivePollMs(startsAt: string | null | undefined, now: number): number {
  const start = Date.parse(startsAt ?? "");
  return !Number.isFinite(start) || now >= start - LIVE_CHECK_LEAD_MS ? 20_000 : 5 * 60_000;
}

/**
 * "Starts in 2 h 5 min" from a coarse clock. Null once the start time has
 * passed, or when either side is unknown. The last minute has one label so
 * nothing needs to tick every second.
 */
export function eventLynkStartsInLabel(startsAt: string | null | undefined, now: number): string | null {
  const start = Date.parse(startsAt ?? "");
  if (!Number.isFinite(start) || !Number.isFinite(now) || now <= 0) return null;
  const ms = start - now;
  if (ms <= 0) return null;
  if (ms < 60_000) return "Starts in under a minute";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `Starts in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `Starts in ${hours} h ${minutes % 60} min` : `Starts in ${hours} h`;
  const days = Math.floor(hours / 24);
  const dayLabel = `${days} ${days === 1 ? "day" : "days"}`;
  return hours % 24 ? `Starts in ${dayLabel} ${hours % 24} h` : `Starts in ${dayLabel}`;
}

/**
 * Owner, or an accepted admin/editor co-organizer: the server's rule in
 * _shared/event-lynk-host.ts. useEventRole only returns accepted roles, so a
 * pending invite is already null here.
 */
export function canHostEventLynk(role: EventRole): boolean {
  return role === "owner" || role === "admin" || role === "editor";
}

/** Activity copy for a room_invite row. Follows the event_invite phrasing. */
export function roomInviteActivityText(eventTitle?: string | null): string {
  const title = typeof eventTitle === "string" ? eventTitle.trim() : "";
  return title
    ? ` invited you to ${title}'s Sneaky Lynk.`
    : " invited you to a Sneaky Lynk.";
}

/** "Waiting 3 min" for the host's list. Under a minute reads "Just arrived". */
export function waitingSinceLabel(joinedAt: string, now = Date.now()): string {
  const ms = now - Date.parse(joinedAt);
  if (!Number.isFinite(ms) || ms < 60_000) return "Just arrived";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `Waiting ${min} min`;
  return `Waiting ${Math.floor(min / 60)} h`;
}

/** Terminal waiting-room refusals stop polling. Network/server/rate-limit
 * failures remain retryable; old untyped responses retain a narrow fallback. */
export function isEventLynkWaitRefusal(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, reason, message } = error as { status?: number; reason?: string; message?: string };
  if (typeof status === "number") {
    return status >= 400 && status < 500 && ![408, 425, 429].includes(status);
  }
  if (reason) return ["not_found", "room_ended", "event_unavailable", "event_ticket_required",
    "event_invite_required", "event_schedule_missing", "session_expired"].includes(reason);
  return typeof message === "string" &&
    /ticket|invitation|cancel|ended|not found|no longer available|unauthorized|not authenticated|session expired/i.test(message);
}
