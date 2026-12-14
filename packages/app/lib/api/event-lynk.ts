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

export interface EventLynkHostView {
  state: EventLynkState;
  count: number;
  waiting: EventLynkWaiter[];
}

async function call<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await invokeEdge<T & { ok?: boolean; error?: string; reason?: string }>(
    "event-lynk-room",
    body,
  );
  if (error || !data || (data as any).ok === false) {
    // A terminal refusal is not a transient failed heartbeat. Preserve the
    // HTTP status instead of asking the waiting UI to guess from English copy.
    throw Object.assign(new Error(error?.message || data?.error || fallback), {
      status: error?.status,
      reason: data?.reason,
    });
  }
  return data;
}

export const eventLynkApi = {
  /** Heartbeat from the waiting room. Records presence until the host starts. */
  wait: (roomId: string) =>
    call<EventLynkWaitResult>({ action: "wait", room_id: roomId }, "Couldn't reach the waiting room"),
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
