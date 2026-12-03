import type { EventWaitingStatus } from "../hooks/useEventLynkWaitingRoom";
import { EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN } from "../../../lib/events/event-lynk.ts";
import { useEventLynkWaitStore } from "../stores/event-lynk-wait-store.ts";

export interface EventWaitingCopyOptions {
  /** A ticketed Sneaky Lynk event: the ticket is a seat and a host no-show is refunded. */
  ticketIsSeat?: boolean;
}

/**
 * Shared, privacy-safe copy: no title, roster or queue position. Only a
 * ticketed Sneaky Lynk event promises a seat, because it sells no more tickets
 * than the room holds; every other event keeps the no-promise wording.
 *
 * Callers that cannot pass the options (the web room screen passes the status
 * only) get the answer useEventLynkWaitingRoom stored for the current wait.
 */
export function eventWaitingCopy(
  status: EventWaitingStatus,
  options: EventWaitingCopyOptions = useEventLynkWaitStore.getState(),
) {
  const seat = options.ticketIsSeat === true;
  return {
    eyebrow: "EVENT LYNK · LOBBY",
    title: status === "ready" ? "The host has started" : status === "reconnecting" ? "Getting you back" : "You're early. Settle in.",
    status: status === "checking" ? "Checking the host's status…" : status === "reconnecting" ? "Connection interrupted. We'll check again automatically." : status === "ready"
      ? (seat ? "Checking your ticket and joining…" : "Checking room access and available space…")
      : status === "stopped" ? "You have left the lobby." : "Connected to the lobby · Waiting for the host",
    body: seat
      ? "Your ticket is your seat. When the host starts, you'll join with your reviewed choices."
      : "When the host starts, we'll try to join with your reviewed choices. Entry still depends on access and available space.",
    privacy: "Your camera and microphone stay off while you wait.",
    capacity: seat
      ? `If the host doesn't start within ${EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN} minutes of the start time, the event is cancelled and your ticket is refunded automatically.`
      : "This lobby isn't a queue or a reserved seat.",
  };
}

/** Retain the server's reason underneath; only classify unambiguous endings. */
export function roomUnavailableTitle(message?: string | null) {
  if (/\bended\b|\bexpired\b/i.test(message || "")) return "This Lynk has ended";
  if (/ticket|invitation|access|account|unauthorized|permission/i.test(message || "")) return "Room access unavailable";
  return "This Lynk is unavailable";
}
