import { createStore, type StoreApi } from "zustand/vanilla";
import type { EventLynkWaitEvent, EventWaitingStatus } from "../hooks/useEventLynkWaitingRoom";

export const NO_EVENT: EventLynkWaitEvent = { ticketIsSeat: false, startsAt: null, sneakyLynkEvent: false };

/** One `useEventLynkWaitingRoom` call: its wait status and what the server
 *  said about the event being waited for. */
export interface EventLynkWaitState {
  status: EventWaitingStatus;
  event: EventLynkWaitEvent;
  setStatus: (status: EventWaitingStatus) => void;
  /** Keeps the held object when nothing changed, so readers do not re-render. */
  setEvent: (event: EventLynkWaitEvent) => void;
  reset: () => void;
}

export function createEventLynkWaitStore(): StoreApi<EventLynkWaitState> {
  return createStore<EventLynkWaitState>()((set) => ({
    status: "checking",
    event: NO_EVENT,
    setStatus: (status) => set({ status }),
    setEvent: (next) => set((s) => (s.event === next || (s.event.ticketIsSeat === next.ticketIsSeat && s.event.startsAt === next.startsAt && s.event.sneakyLynkEvent === next.sneakyLynkEvent)
      ? { event: s.event } : { event: next })),
    reset: () => set({ status: "checking", event: NO_EVENT }),
  }));
}
