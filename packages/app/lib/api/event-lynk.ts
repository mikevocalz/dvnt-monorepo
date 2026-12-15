/**
 * Event Sneaky Lynk waiting room: thin wrappers over the event-lynk-room edge
 * function. The function decides everything; these only carry the answer.
 */
import { invokeEdge } from "./invoke-edge";

export type EventLynkState = "scheduled" | "ready" | "live" | "ended" | "cancelled";

export interface EventLynkWaiter {
  /** Response-local row key, never a member identity; may change on every poll. */
  userId: string;
  username: string | null;
  displayName: string | null;
  avatar: string | null;
  joinedAt: string;
}

export interface EventLynkWaitResult {
  state: EventLynkState;
  /** True once the host started: call video_join_room now. */
  admitted: boolean;
  /** events.start_date. Sent while waiting. */
  startsAt?: string | null;
  /** The event is held in its Lynk room. Sent while waiting; absent from an older backend. */
  sneakyLynkEvent?: boolean;
  /** Admission is by ticket. Sent while waiting; absent from an older backend. */
  ticketed?: boolean;
}

/** event-lynk-room "status": lifecycle for anyone who can see the event. */
export interface EventLynkStatus {
  state: EventLynkState;
  startsAt: string | null;
  /** The earliest a host may start: the start time minus 15 minutes. */
  opensAt: string | null;
  liveAt: string | null;
  hostPresent: boolean;
}

/** A refusal from event-lynk-room. `opensAt` comes with reason "too_early". */
export interface EventLynkError extends Error {
  status?: number;
  reason?: string;
  opensAt?: string;
}

export interface EventLynkHostView {
  state: EventLynkState;
  count: number;
  waiting: EventLynkWaiter[];
}

type Refusal = { ok?: boolean; error?: string; reason?: string; opensAt?: string; detail?: { opensAt?: string } };

async function call<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await invokeEdge<T & Refusal>("event-lynk-room", body);
  const refusal: Refusal | undefined = data;
  if (error || !data || refusal?.ok === false) {
    // A terminal refusal is not a transient failed heartbeat. Preserve the
    // HTTP status instead of asking the waiting UI to guess from English copy.
    const opensAt = refusal?.opensAt ?? refusal?.detail?.opensAt ?? error?.opensAt;
    const failure: EventLynkError = Object.assign(new Error(error?.message || refusal?.error || fallback), {
      status: error?.status,
      reason: refusal?.reason ?? error?.reason,
      ...(typeof opensAt === "string" ? { opensAt } : {}),
    });
    throw failure;
  }
  return data;
}

export const eventLynkApi = {
  /** Heartbeat from the waiting room. Records presence until the host starts. */
  wait: (roomId: string) =>
    call<EventLynkWaitResult>({ action: "wait", room_id: roomId }, "Couldn't reach the waiting room"),
  /** Lifecycle for anyone who can see the event. Never joins the waiting list. */
  status: (eventId: number) =>
    call<EventLynkStatus>({ action: "status", event_id: eventId }, "Couldn't check the Lynk"),
  /** Host only: lifecycle state and who is waiting. */
  list: (eventId: number) =>
    call<EventLynkHostView>({ action: "list", event_id: eventId }, "Couldn't load the waiting room"),
  /** Host only: open the room. Idempotent. */
  start: (eventId: number, expectedRoomId: string) =>
    call<{ state: EventLynkState; started: boolean; admitted: number; roomId: string }>(
      { action: "start_bound", event_id: eventId, expected_room_id: expectedRoomId },
      "Couldn't start the Lynk",
    ),
};
