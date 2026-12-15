/**
 * Display order for the room's tiles: hosts, spotlit guests, pinned, raised
 * hands, recent speakers, then join order (03-system.md section 4, "Order").
 *
 * The order is recomputed only when the set changes: someone joins or
 * leaves, or a pin, spotlight or raised hand changes. Speech never reorders,
 * so a tile never moves because someone talks. Recent speakers only decide
 * who moves up when one of those changes happens.
 */
import type { PersonRole } from "./room-layout.ts";

export interface OrderPerson {
  readonly id: string;
  readonly role: PersonRole;
  /** Any monotonic join time; ties fall back to id. */
  readonly joinedAt: number;
  readonly handRaisedAt: number | null;
}

export interface OrderContext {
  /** The viewer's pins, oldest first. */
  readonly pins: readonly string[];
  /** Spotlit guests, in the order the host set them. */
  readonly spotlight: readonly string[];
  /** Most recent first, as `recentSpeakerIds` in speech-hold.ts returns them. */
  readonly recentSpeakers: readonly string[];
}

const ROLE_RANK: Readonly<Record<PersonRole, number>> = { host: 0, "co-host": 1, guest: 2 };

interface Rank {
  readonly group: number;
  readonly within: number;
}

function rankOf(person: OrderPerson, ctx: OrderContext): Rank {
  if (person.role !== "guest") return { group: 0, within: ROLE_RANK[person.role] };
  const spot = ctx.spotlight.indexOf(person.id);
  if (spot >= 0) return { group: 1, within: spot };
  const pin = ctx.pins.indexOf(person.id);
  if (pin >= 0) return { group: 2, within: pin };
  if (person.handRaisedAt !== null) return { group: 3, within: person.handRaisedAt };
  const recent = ctx.recentSpeakers.indexOf(person.id);
  if (recent >= 0) return { group: 4, within: recent };
  return { group: 5, within: 0 };
}

/** Ids in display order. */
export function orderPeople(people: readonly OrderPerson[], ctx: OrderContext): string[] {
  return people
    .map((person) => ({ person, rank: rankOf(person, ctx) }))
    .sort(
      (a, b) =>
        a.rank.group - b.rank.group ||
        a.rank.within - b.rank.within ||
        a.person.joinedAt - b.person.joinedAt ||
        (a.person.id < b.person.id ? -1 : a.person.id > b.person.id ? 1 : 0),
    )
    .map(({ person }) => person.id);
}

export interface StableOrder {
  /** Everything that may reorder the room, and nothing that may not. */
  readonly key: string;
  readonly ids: readonly string[];
}

function orderKey(people: readonly OrderPerson[], ctx: OrderContext): string {
  const members = people.map((p) => [p.id, p.role, p.handRaisedAt]).sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0));
  return JSON.stringify([members, ctx.pins, ctx.spotlight]);
}

/**
 * The previous order when only speech changed, a fresh one otherwise.
 * Returns the same object when nothing that reorders has changed, so a
 * Zustand selector comparing by reference does not re-render.
 */
export function stableOrder(
  previous: StableOrder | null,
  people: readonly OrderPerson[],
  ctx: OrderContext,
): StableOrder {
  const key = orderKey(people, ctx);
  if (previous !== null && previous.key === key) return previous;
  return { key, ids: orderPeople(people, ctx) };
}
