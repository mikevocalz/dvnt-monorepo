/**
 * What the server said about the event whose Lynk this client is waiting for.
 * Written by useEventLynkWaitingRoom from each "wait" answer and cleared when
 * the wait ends, so it never describes a room the viewer has left.
 */
import { create } from "zustand";

export interface EventLynkWaitEvent {
  /** A ticketed event held in its Lynk room: the ticket is a seat. */
  ticketIsSeat: boolean;
  startsAt: string | null;
}

interface EventLynkWaitStore extends EventLynkWaitEvent {
  roomId: string | null;
  setEvent: (roomId: string, event: EventLynkWaitEvent) => void;
  clear: (roomId: string) => void;
}

const NONE: EventLynkWaitEvent = { ticketIsSeat: false, startsAt: null };

export const useEventLynkWaitStore = create<EventLynkWaitStore>((set, get) => ({
  roomId: null,
  ...NONE,
  setEvent: (roomId, event) => {
    const now = get();
    if (now.roomId === roomId && now.ticketIsSeat === event.ticketIsSeat && now.startsAt === event.startsAt) return;
    set({ roomId, ...event });
  },
  clear: (roomId) => {
    if (get().roomId === roomId) set({ roomId: null, ...NONE });
  },
}));
