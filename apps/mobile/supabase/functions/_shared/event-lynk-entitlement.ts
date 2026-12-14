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
import { isSneakyLynkEvent } from "./event-access.ts";

/**
 * Before a paid event Lynk starts, replace the plan limits stamped on its room
 * at creation. Runs on every start path; rewriting the same values is harmless.
 * Read and write failures throw so a paid room never opens at five seats.
 */
export async function applyPaidEventLynkLimits(
  db: any,
  event: { id: number; lynk_room_id?: string | null },
): Promise<{ applied: boolean; seats?: number }> {
  if (!event.lynk_room_id) return { applied: false };
  const { data: row, error: eventError } = await db.from("events")
    .select("id, host_id, ticketing_enabled, location_type, lynk_room_id").eq("id", event.id).maybeSingle();
  if (eventError || !row) throw new Error("Could not read the event's ticketing");
  if (!isSneakyLynkEvent(row) || row.ticketing_enabled !== true) return { applied: false };
  if (row.lynk_room_id !== event.lynk_room_id) return { applied: false };
  const organizer = await db.from("organizer_accounts").select("stripe_account_id, charges_enabled")
    .eq("host_id", row.host_id).maybeSingle();
  if (organizer.error) throw new Error("Could not read the event's ticketing");
  if (!organizer.data?.stripe_account_id || organizer.data.charges_enabled !== true) return { applied: false };
  const { data: seats, error: seatError } = await db.rpc("paid_event_lynk_ticket_seats", { p_event_id: event.id });
  if (seatError) throw new Error("Could not read the event's admission inventory");
  if (seats === null) return { applied: false };
  if (!Number.isInteger(seats) || seats < 1 || seats > 50) throw new Error("Invalid event admission inventory");
  const { error: updateError } = await db.from("video_rooms")
    .update({ max_participants: seats, ends_at: null })
    .eq("uuid", event.lynk_room_id).eq("status", "open");
  if (updateError) throw new Error("Could not apply the event's room limits");
  return { applied: true, seats };
}
