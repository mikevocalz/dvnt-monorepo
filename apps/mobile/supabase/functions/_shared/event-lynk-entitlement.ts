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

/** Largest room the current everyone-publishes media model is offered at. */
export const EVENT_LYNK_MAX_SEATS = 50;

export interface EventLynkTier {
  category?: string | null;
  price_cents?: number | null;
  quantity_total?: number | null;
  is_active?: boolean | null;
}

/**
 * Seats for the event's room, or null when the host's plan still applies.
 * The host takes one seat on top of the tickets on sale.
 */
export function paidEventLynkSeats(
  event: { ticketing_enabled?: boolean | null; location_type?: string | null; lynk_room_id?: string | null },
  tiers: EventLynkTier[],
  organizer: { stripe_account_id?: string | null; charges_enabled?: boolean | null } | null,
): number | null {
  if (!isSneakyLynkEvent(event) || event.ticketing_enabled !== true) return null;
  if (!organizer?.stripe_account_id || organizer.charges_enabled !== true) return null;
  const admission = tiers.filter((tier) => tier.category === "admission" && tier.is_active !== false);
  if (!admission.some((tier) => Number.isInteger(tier.price_cents) && tier.price_cents! > 0)) return null;
  let tickets = 0;
  for (const tier of admission) {
    // A tier without a positive whole inventory is uncapped.
    if (!Number.isInteger(tier.quantity_total) || tier.quantity_total! <= 0) return EVENT_LYNK_MAX_SEATS;
    tickets += tier.quantity_total!;
  }
  return Math.min(EVENT_LYNK_MAX_SEATS, tickets + 1);
}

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
  const [tiers, organizer] = await Promise.all([
    db.from("ticket_types").select("category, price_cents, quantity_total, is_active").eq("event_id", event.id),
    db.from("organizer_accounts").select("stripe_account_id, charges_enabled").eq("host_id", row.host_id).maybeSingle(),
  ]);
  if (tiers.error || organizer.error) throw new Error("Could not read the event's ticketing");
  const seats = paidEventLynkSeats(row, tiers.data ?? [], organizer.data ?? null);
  if (seats === null) return { applied: false };
  const { error: updateError } = await db.from("video_rooms")
    .update({ max_participants: seats, ends_at: null })
    .eq("uuid", event.lynk_room_id).eq("status", "open");
  if (updateError) throw new Error("Could not apply the event's room limits");
  return { applied: true, seats };
}
