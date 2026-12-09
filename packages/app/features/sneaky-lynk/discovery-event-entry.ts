/**
 * A live Sneaky Lynk event appears among the live Lynks, but its door is the
 * event page: that is where a guest buys the ticket and where a ticket holder
 * joins. The server decides what is listed; this only picks the destination.
 */
export interface DiscoveryEventFields {
  eventId?: number;
  sneakyLynkEvent?: boolean;
  ticketRequired?: boolean;
}

export function discoveryEventEntry(
  room: DiscoveryEventFields,
): { eventId: number; actionLabel: string; visibilityLabel: string } | null {
  if (room.sneakyLynkEvent !== true) return null;
  if (!Number.isSafeInteger(room.eventId) || room.eventId! <= 0) return null;
  return {
    eventId: room.eventId!,
    actionLabel: room.ticketRequired ? "Get tickets" : "View event",
    visibilityLabel: "Ticketed event",
  };
}
