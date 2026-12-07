import assert from "node:assert/strict";
import { test } from "node:test";
import { bindRoomSnapshotChanges, createRoomSnapshotSync } from "./room-snapshot-sync.ts";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("a join read invalidated by a later leave never restores the departed member", async () => {
  const loads: ReturnType<typeof deferred<string[]>>[] = [];
  const snapshots: string[][] = [];
  const sync = createRoomSnapshotSync({
    load: () => { const load = deferred<string[]>(); loads.push(load); return load.promise; },
    onSnapshot: (snapshot) => snapshots.push(snapshot),
  });
  sync.invalidate();
  sync.invalidate();
  sync.invalidate();
  assert.equal(loads.length, 1, "rapid events coalesce behind the in-flight snapshot");
  loads[0]!.resolve(["host", "departed"]);
  await settle();
  assert.deepEqual(snapshots, []);
  assert.equal(loads.length, 2);
  loads[1]!.resolve(["host"]);
  await settle();
  assert.deepEqual(snapshots, [["host"]]);
  sync.stop();
});

test("cleanup prevents late snapshot and error callbacks", async () => {
  for (const fail of [false, true]) {
    const load = deferred<string[]>();
    const calls: unknown[] = [];
    const sync = createRoomSnapshotSync({ load: () => load.promise, onSnapshot: (x) => calls.push(x), onError: (x) => calls.push(x) });
    sync.invalidate();
    sync.stop();
    if (fail) load.reject(new Error("offline"));
    else load.resolve(["host"]);
    sync.invalidate();
    await settle();
    assert.deepEqual(calls, []);
  }
});

test("a failed snapshot preserves state and retries without waiting for another event", async () => {
  let reads = 0;
  const error = new Error("network unavailable");
  const errors: unknown[] = [];
  const snapshots: string[][] = [];
  let recovered!: () => void;
  const recovery = new Promise<void>((resolve) => { recovered = resolve; });
  const sync = createRoomSnapshotSync({
    load: async () => { if (++reads === 1) throw error; return ["host", "guest"]; },
    onSnapshot: (snapshot) => { snapshots.push(snapshot); recovered(); },
    onError: (error) => errors.push(error),
    retryMs: 1,
  });
  sync.invalidate();
  await recovery;
  sync.stop();
  assert.deepEqual(errors, [error]);
  assert.deepEqual(snapshots, [["host", "guest"]]);
  assert.equal(reads, 2);
});

test("room inserts/updates stay filtered; primary-key-only deletes invalidate safely", () => {
  const bindings: { config: any; callback: (payload: any) => void }[] = [];
  const channel = { on(_kind: string, config: any, callback: (payload: any) => void) { bindings.push({ config, callback }); return this; } };
  let reloads = 0;
  bindRoomSnapshotChanges(channel as any, "room_comments", "fixture-room", () => reloads++);
  assert.deepEqual(bindings.map(({ config }) => [config.event, config.filter]), [
    ["INSERT", "room_id=eq.fixture-room"],
    ["UPDATE", "room_id=eq.fixture-room"],
    ["DELETE", undefined],
  ]);
  bindings[2]!.callback({ old: { id: 10 } });
  bindings[2]!.callback({ old: { id: 11, room_id: "fixture-room" } });
  bindings[2]!.callback({ old: { id: 12, room_id: "other-room" } });
  assert.equal(reloads, 2);
});

test("a consumer that applies rows gets INSERT and DELETE payloads; everything else still invalidates", () => {
  const bindings: Record<string, (payload: any) => void> = {};
  const channel = { on(_kind: string, config: any, callback: (payload: any) => void) { bindings[config.event] = callback; return this; } };
  let reloads = 0;
  const inserted: unknown[] = [];
  const deleted: unknown[] = [];
  bindRoomSnapshotChanges(channel as any, "room_comments", "fixture-room", () => reloads++, {
    inserted: (row) => inserted.push(row),
    deleted: (id) => deleted.push(id),
  });
  const row = { id: 10, room_id: "fixture-room", body: "Hello" };
  bindings.INSERT!({ new: row });
  bindings.DELETE!({ old: { id: 10 } });
  bindings.DELETE!({ old: { id: 11, room_id: "fixture-room" } });
  bindings.DELETE!({ old: { id: 12, room_id: "other-room" } });
  bindings.DELETE!({ old: {} });
  bindings.DELETE!({});
  assert.deepEqual(inserted, [row]);
  assert.deepEqual(deleted, [10, 11, undefined, undefined], "another room's deletion is dropped; an unusable one is the consumer's to recover");
  assert.equal(reloads, 0);
  bindings.INSERT!({ new: row, errors: ["Error 413: Payload Too Large"] });
  assert.deepEqual(inserted, [row], "a truncated row is never applied");
  assert.equal(reloads, 1);
  bindings.UPDATE!({ new: { ...row, body: "Edited" } });
  assert.equal(reloads, 2, "an edit reloads");
});

test("fallback polling recovers silent realtime loss and stops with the consumer", async () => {
  let reads = 0;
  let polled!: () => void;
  const nextPoll = new Promise<void>((resolve) => { polled = resolve; });
  const snapshots: number[] = [];
  const sync = createRoomSnapshotSync({
    load: async () => ++reads,
    onSnapshot: (snapshot) => { snapshots.push(snapshot); if (snapshot === 2) polled(); },
    pollMs: 2,
  });
  sync.invalidate();
  await nextPoll;
  sync.stop();
  const stoppedAt = reads;
  await new Promise<void>((resolve) => setTimeout(resolve, 8));
  assert.deepEqual(snapshots, [1, 2]);
  assert.equal(reads, stoppedAt);
});

function memberBindings() {
  const bindings: Record<string, (payload: any) => void> = {};
  const channel = { on(_kind: string, config: any, callback: (payload: any) => void) { bindings[config.event] = callback; return this; } };
  let reloads = 0;
  bindRoomSnapshotChanges(channel as any, "video_room_members", "7", () => reloads++);
  return { bindings, reloads: () => reloads };
}

test("heartbeats from a seven-person room do not reload the roster", () => {
  const { bindings, reloads } = memberBindings();
  const row = (id: number, patch: object = {}) => ({ id, room_id: 7, role: "participant", status: "active", hand_raised: false, last_seen_at: "t0", ...patch });
  for (let id = 1; id <= 7; id++) bindings.INSERT!({ new: row(id) });
  assert.equal(reloads(), 7);
  for (let beat = 1; beat <= 10; beat++) {
    for (let id = 1; id <= 7; id++) bindings.UPDATE!({ new: row(id, { last_seen_at: `t${beat}` }) });
  }
  assert.equal(reloads(), 7, "70 heartbeat writes, no roster reads");
  bindings.UPDATE!({ new: row(3, { hand_raised: true, last_seen_at: "t11" }) });
  bindings.UPDATE!({ new: row(5, { status: "left" }) });
  bindings.UPDATE!({ new: row(2, { role: "co-host" }) });
  assert.equal(reloads(), 10, "every rendered change still reloads");
});

test("a member update that cannot be compared always reloads", () => {
  const { bindings, reloads } = memberBindings();
  bindings.UPDATE!({ new: { id: 1, status: "active", last_seen_at: "t0" } });
  assert.equal(reloads(), 1, "first sight of a row");
  bindings.UPDATE!({ new: {} });
  bindings.UPDATE!({});
  bindings.UPDATE!({ new: { status: "active" } });
  assert.equal(reloads(), 4);
  bindings.UPDATE!({ new: { id: 1, status: "active", last_seen_at: "t0" } });
  assert.equal(reloads(), 5, "same visible row, heartbeat column untouched: a column this viewer cannot read changed");
});

test("comment updates are never treated as heartbeats", () => {
  const bindings: Record<string, (payload: any) => void> = {};
  const channel = { on(_kind: string, config: any, callback: (payload: any) => void) { bindings[config.event] = callback; return this; } };
  let reloads = 0;
  bindRoomSnapshotChanges(channel as any, "room_comments", "room", () => reloads++);
  bindings.UPDATE!({ new: { id: 1, body: "same" } });
  bindings.UPDATE!({ new: { id: 1, body: "same" } });
  assert.equal(reloads, 2);
});

test("isolated changes read at once; sustained churn is paced", async () => {
  let reads = 0;
  const sync = createRoomSnapshotSync({ load: async () => ++reads, onSnapshot: () => {}, minIntervalMs: 40, pollMs: 60_000 });
  sync.invalidate();
  await settle();
  sync.invalidate();
  await settle();
  assert.equal(reads, 2, "a join then a hand raise are both shown without delay");
  const started = Date.now();
  while (Date.now() - started < 200) {
    sync.invalidate();
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
  }
  sync.stop();
  // Unpaced, 200 ms of continuous change is a read per tick (~100). Paced it
  // is the three immediate reads left plus about five at 40 ms.
  assert.ok(reads >= 4 && reads <= 11, `expected 4-11 reads, saw ${reads}`);
});
