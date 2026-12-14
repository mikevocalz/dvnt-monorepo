/**
 * node --test packages/app/features/sneaky-lynk/ui/room-order.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { orderPeople, stableOrder, type OrderContext, type OrderPerson } from "./room-order.ts";

const NONE: OrderContext = { pins: [], spotlight: [], recentSpeakers: [] };

function person(id: string, joinedAt: number, extra: Partial<OrderPerson> = {}): OrderPerson {
  return { id, role: "guest", joinedAt, handRaisedAt: null, ...extra };
}

const ROOM: readonly OrderPerson[] = [
  person("g1", 1),
  person("cohost", 2, { role: "co-host" }),
  person("g2", 3),
  person("g3", 4, { handRaisedAt: 50 }),
  person("host", 5, { role: "host" }),
  person("g4", 6),
  person("g5", 7, { handRaisedAt: 40 }),
  person("g6", 8),
];

test("join order alone when nothing else applies, hosts first", () => {
  assert.deepEqual(orderPeople(ROOM, NONE), ["host", "cohost", "g5", "g3", "g1", "g2", "g4", "g6"]);
});

test("hosts, spotlit, pinned, raised hands, recent speakers, then join order", () => {
  const ctx: OrderContext = { pins: ["g6"], spotlight: ["g4"], recentSpeakers: ["g2"] };
  assert.deepEqual(orderPeople(ROOM, ctx), ["host", "cohost", "g4", "g6", "g5", "g3", "g2", "g1"]);
});

test("pins keep the order they were made in", () => {
  const ctx: OrderContext = { ...NONE, pins: ["g4", "g1"] };
  assert.deepEqual(orderPeople(ROOM, ctx).slice(2, 4), ["g4", "g1"]);
});

test("a pinned host stays with the hosts", () => {
  const ctx: OrderContext = { ...NONE, pins: ["cohost"] };
  assert.deepEqual(orderPeople(ROOM, ctx).slice(0, 2), ["host", "cohost"]);
});

test("speech alone never reorders: same set, new speakers, same order", () => {
  const first = stableOrder(null, ROOM, NONE);
  const talking = stableOrder(first, ROOM, { ...NONE, recentSpeakers: ["g6", "g4"] });
  assert.equal(talking, first);
});

test("a join recomputes, and recent speakers then decide who moves up", () => {
  const first = stableOrder(null, ROOM, NONE);
  const joined = stableOrder(first, [...ROOM, person("g7", 9)], { ...NONE, recentSpeakers: ["g6"] });
  assert.notEqual(joined, first);
  assert.deepEqual(joined.ids, ["host", "cohost", "g5", "g3", "g6", "g1", "g2", "g4", "g7"]);
});

test("a pin, a spotlight or a raised hand each recompute", () => {
  const first = stableOrder(null, ROOM, NONE);
  assert.notEqual(stableOrder(first, ROOM, { ...NONE, pins: ["g6"] }), first);
  assert.notEqual(stableOrder(first, ROOM, { ...NONE, spotlight: ["g6"] }), first);
  const raised = ROOM.map((p) => (p.id === "g6" ? { ...p, handRaisedAt: 60 } : p));
  assert.notEqual(stableOrder(first, raised, NONE), first);
});

test("the input array order does not change the result", () => {
  assert.deepEqual(orderPeople([...ROOM].reverse(), NONE), orderPeople(ROOM, NONE));
});
