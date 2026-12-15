/**
 * Room limits for a paid event Lynk.
 *
 * A Lynk a guest pays for is sold as an event: the admission ticket is the
 * pass and the organizer's connected account receives the money. Such a room
 * is not a subscription product, so the host's Sneaky Lynk plan (five seats and
 * five minutes on the free plan) must not cap it. Seats follow the admission
 * inventory the organizer put on sale and the session runs for the event's
 * window (`eventRoomDeadline` in event-access.ts).
 *
 * Only a Sneaky Lynk event (virtual, the room is the venue) qualifies. Free and
 * invite-only event Lynks, and in-person events with a companion Lynk, keep
 * the host's plan limits.
 */

/**
 * Before a paid event Lynk starts, replace the plan limits stamped on its room
 * at creation. Runs on every start path and on every lifecycle sweep;
 * rewriting the same values is harmless. apply_paid_event_lynk_limits
 * (20261210180000_sneaky_lynk_event_seats.sql) holds the whole rule: a
 * ticketed Sneaky Lynk event whose organizer can take payments and that has a
 * paid admission gets tickets + host seats (at most lynk_room_seat_cap()) and
 * no plan deadline; the SQL function refuses a size outside 1 to the cap.
 * Co-host naming calls the same function under the room lock. Failures throw
 * so a paid room never opens at five seats.
 */
export async function applyPaidEventLynkLimits(
  db: any,
  event: { id: number; lynk_room_id?: string | null },
): Promise<{ applied: boolean; seats?: number }> {
  if (!event.lynk_room_id) return { applied: false };
  const { data: seats, error } = await db.rpc("apply_paid_event_lynk_limits", { p_event_id: event.id });
  if (error) throw new Error("Could not apply the event's room limits");
  if (seats === null) return { applied: false };
  if (!Number.isInteger(seats) || seats < 1) throw new Error("Invalid event admission inventory");
  return { applied: true, seats };
}
