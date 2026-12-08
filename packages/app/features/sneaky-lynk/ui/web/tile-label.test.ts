import assert from "node:assert/strict";
import { test } from "node:test";
import { tileLabel } from "./tile-label.ts";

const guest = { name: "Maya", isLocal: false, isHost: false, isCoHost: false };

test("a tile is announced by name and room role", () => {
  assert.equal(tileLabel(guest), "Maya");
  assert.equal(tileLabel({ ...guest, isHost: true }), "Maya, host");
  assert.equal(tileLabel({ ...guest, isCoHost: true }), "Maya, co-host");
  assert.equal(tileLabel({ ...guest, isHost: true, isCoHost: true }), "Maya, host");
});

test("your own tile says so once", () => {
  assert.equal(tileLabel({ ...guest, isLocal: true }), "Maya (you)");
  assert.equal(tileLabel({ ...guest, name: "You", isLocal: true, isHost: true }), "You, host");
});
