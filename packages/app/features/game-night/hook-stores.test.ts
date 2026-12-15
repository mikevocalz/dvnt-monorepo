/**
 * node --test packages/app/features/game-night/hook-stores.test.ts
 *
 * `useGameNightState` and `useRoomYDoc` create one store per call. Two calls
 * (two rooms, or a remount next to a live one) must not share a projection,
 * a status or a doc entry.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGameStateStore } from "./game-state-store.ts";
import { createRoomYDocStore } from "./room-ydoc-store.ts";

test("two game-state stores are independent", () => {
  const a = createGameStateStore();
  const b = createGameStateStore();
  a.getState().setStatus("loading");
  a.getState().setStatus((prev) => (prev === "ready" ? "ready" : "error"));
  a.getState().setError("boom");
  assert.equal(a.getState().status, "error");
  assert.equal(a.getState().error, "boom");
  assert.equal(b.getState().status, "idle");
  assert.equal(b.getState().error, null);
  assert.equal(b.getState().state, null);
});

test("functional status updates keep ready across a refetch", () => {
  const s = createGameStateStore();
  s.getState().setStatus("ready");
  s.getState().setStatus((prev) => (prev === "ready" ? "ready" : "loading"));
  assert.equal(s.getState().status, "ready");
});

test("two ydoc view stores keep separate entries and versions", () => {
  const a = createRoomYDocStore();
  const b = createRoomYDocStore();
  const entry = { doc: {}, listeners: new Set() } as never;
  a.getState().setEntry(entry);
  a.getState().bump();
  a.getState().bump();
  assert.equal(a.getState().entry, entry);
  assert.equal(a.getState().version, 2);
  assert.equal(b.getState().entry, null);
  assert.equal(b.getState().version, 0);
});
