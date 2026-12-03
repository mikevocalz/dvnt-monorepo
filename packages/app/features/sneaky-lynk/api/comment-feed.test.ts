import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCommentFeed,
  parseCommentRow,
  toRoomComment,
  type CommentAuthorEntry,
  type CommentAuthors,
  type CommentRow,
  type CommentSnapshot,
} from "./comment-feed.ts";
import { mergeCommentSnapshot } from "./comment-sync.ts";
import type { RoomComment } from "./comments";

const ROOM = "00000000-0000-4000-8000-000000000099";
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const HOST: CommentAuthorEntry = { authorId: "ba-host", author: { username: "host", displayName: "Host", avatar: "host.png", isVerified: false, isAnonymous: false, anonLabel: null } };
const GUEST: CommentAuthorEntry = { authorId: "ba-guest", author: { username: "guest", displayName: "Guest", avatar: "guest.png", isVerified: false, isAnonymous: false, anonLabel: null } };
const MASKED: CommentAuthorEntry = { authorId: "member:3", author: { username: "Anon 3", displayName: "Anon 3", avatar: "", isVerified: false, isAnonymous: true, anonLabel: "Anon 3" } };
const DIRECTORY: Record<string, CommentAuthorEntry> = { "ba-host": HOST, "ba-guest": GUEST, "member:3": MASKED };

function row(id: number, changes: Partial<CommentRow> = {}): CommentRow {
  return { id, room_id: ROOM, author_handle: "ba-host", body: `Message ${id}`, parent_id: null, root_id: null, depth: 0, mentions: [], created_at: new Date(Date.UTC(2026, 9, 13, 12, 0, 0, id)).toISOString(), ...changes };
}
function snapshot(rows: CommentRow[]): CommentSnapshot {
  const authors: CommentAuthors = new Map(rows.map((r) => [r.author_handle, DIRECTORY[r.author_handle]!]));
  return { comments: rows.map((r) => toRoomComment(r, authors.get(r.author_handle)!)), authors };
}

function harness(options: { window?: number; resolve?: (handles: string[]) => Promise<CommentAuthors> } = {}) {
  const emitted: RoomComment[][] = [];
  const lookups: string[][] = [];
  let snapshotRequests = 0;
  const feed = createCommentFeed({
    roomId: ROOM,
    window: options.window,
    resolveAuthors: (handles) => {
      lookups.push(handles);
      return options.resolve ? options.resolve(handles) : Promise.resolve(new Map(handles.map((h) => [h, DIRECTORY[h] ?? { authorId: h }])));
    },
    requestSnapshot: () => { snapshotRequests += 1; },
    onComments: (comments) => emitted.push(comments),
  });
  const load = (rows: CommentRow[]) => { feed.snapshotStarted(); feed.snapshotLoaded(snapshot(rows)); };
  return { feed, emitted, lookups, load, snapshotRequests: () => snapshotRequests, ids: () => emitted.at(-1)!.map((c) => c.id) };
}

test("an inserted row from a known author is appended from its payload with no read", () => {
  const h = harness();
  h.load([row(1), row(2, { author_handle: "member:3" })]);
  h.feed.inserted(row(3, { body: "Live", parent_id: 1, root_id: 1, depth: 1, mentions: [{ userId: "ba-guest", username: "guest", start: 0, end: 6 }] }));
  h.feed.inserted(row(4, { author_handle: "member:3" }));
  assert.deepEqual(h.ids(), [1, 2, 3, 4]);
  assert.equal(h.snapshotRequests(), 0, "no snapshot");
  assert.deepEqual(h.lookups, [], "no author lookup");
  const live = h.emitted.at(-1)![2]!;
  assert.deepEqual(
    { ...live, author: live.author?.displayName },
    { id: 3, roomId: ROOM, authorId: "ba-host", body: "Live", parentId: 1, rootId: 1, depth: 1, mentions: [{ userId: "ba-guest", username: "guest", start: 0, end: 6 }], createdAt: row(3).created_at, author: "Host" },
  );
  const masked = h.emitted.at(-1)![3]!;
  assert.equal(masked.authorId, "member:3", "an anonymous author keeps the opaque handle");
  assert.equal(masked.author?.isAnonymous, true);
  assert.equal(masked.author?.avatar, "");
});

test("a new author is looked up once; their later messages are free", async () => {
  const h = harness();
  h.load([row(1)]);
  h.feed.inserted(row(2, { author_handle: "ba-guest" }));
  h.feed.inserted(row(3, { author_handle: "ba-guest" }));
  assert.deepEqual(h.ids(), [1], "an unresolved author is never rendered as a guess");
  await settle();
  assert.deepEqual(h.ids(), [1, 2, 3]);
  assert.equal(h.emitted.at(-1)![1]!.author?.displayName, "Guest");
  h.feed.inserted(row(4, { author_handle: "ba-guest" }));
  assert.deepEqual(h.ids(), [1, 2, 3, 4]);
  assert.deepEqual(h.lookups, [["ba-guest"]]);
  assert.equal(h.snapshotRequests(), 0);
});

test("authors arriving during a lookup share the next one", async () => {
  const first = deferred<CommentAuthors>();
  let calls = 0;
  const h = harness({ resolve: (handles) => (++calls === 1 ? first.promise : Promise.resolve(new Map(handles.map((x) => [x, DIRECTORY[x]!])))) });
  h.load([row(1)]);
  h.feed.inserted(row(2, { author_handle: "ba-guest" }));
  h.feed.inserted(row(3, { author_handle: "member:3" }));
  h.feed.inserted(row(4, { author_handle: "member:3" }));
  assert.deepEqual(h.lookups, [["ba-guest"]]);
  first.resolve(new Map([["ba-guest", GUEST]]));
  await settle();
  assert.deepEqual(h.lookups, [["ba-guest"], ["member:3"]]);
  assert.deepEqual(h.ids(), [1, 2, 3, 4]);
});

test("a failed or incomplete author lookup falls back to a snapshot and renders nothing unresolved", async () => {
  for (const resolve of [
    () => Promise.reject(new Error("offline")),
    () => Promise.resolve(new Map() as CommentAuthors),
  ]) {
    const h = harness({ resolve });
    h.load([row(1)]);
    h.feed.inserted(row(2, { author_handle: "ba-guest" }));
    await settle();
    assert.deepEqual(h.ids(), [1]);
    assert.equal(h.snapshotRequests(), 1);
    assert.equal(h.lookups.length, 1, "the lookup is not retried in a loop");
    h.load([row(1), row(2, { author_handle: "ba-guest" })]);
    assert.deepEqual(h.ids(), [1, 2]);
  }
});

test("a payload that is incomplete, malformed or from another room is not rendered and takes a snapshot", () => {
  const complete = row(2);
  const bad: unknown[] = [
    undefined,
    null,
    {},
    "row",
    { id: 2, room_id: ROOM },
    { ...complete, room_id: "00000000-0000-4000-8000-000000000088" },
    { ...complete, id: "2" },
    { ...complete, id: 0 },
    { ...complete, author_handle: "" },
    { ...complete, author_handle: undefined },
    { ...complete, body: null },
    { ...complete, parent_id: undefined },
    { ...complete, root_id: "1" },
    { ...complete, depth: "0" },
    { ...complete, mentions: "[]" },
    { ...complete, created_at: "2026-10-13 12:00:00+00" },
    { ...complete, created_at: 1791892800000 },
  ];
  for (const payload of bad) assert.equal(parseCommentRow(payload, ROOM), null, JSON.stringify(payload));
  assert.deepEqual(parseCommentRow({ ...complete, author_id: "ba-private", mentions: null }, ROOM), { ...complete, mentions: null }, "unknown columns are dropped");

  const h = harness();
  h.load([row(1)]);
  for (const payload of bad) h.feed.inserted(payload);
  assert.equal(h.snapshotRequests(), bad.length);
  assert.equal(h.emitted.length, 1, "nothing was rendered from a rejected payload");
  assert.deepEqual(h.ids(), [1]);
});

test("a repeated row renders once and rows land in chronological order", () => {
  const h = harness();
  h.load([row(1), row(4)]);
  h.feed.inserted(row(6));
  h.feed.inserted(row(6));
  h.feed.inserted(row(5));
  h.feed.inserted(row(3, { created_at: row(4).created_at }));
  h.feed.inserted(row(2, { created_at: "2026-10-13T12:00:09.000Z" }));
  assert.deepEqual(h.ids(), [1, 3, 4, 5, 6, 2]);
  assert.equal(h.emitted.length, 5, "the duplicate did not emit");
  assert.equal(h.snapshotRequests(), 0);
});

test("the sender's confirmed post and its realtime echo acknowledge one optimistic send", () => {
  const h = harness();
  h.load([row(1)]);
  const pending: RoomComment = { id: -1, roomId: ROOM, authorId: "ba-host", body: "Message 2", parentId: null, rootId: null, depth: 0, mentions: [], createdAt: "2026-10-13T12:00:00.001Z", isOptimistic: true };
  let shown = mergeCommentSnapshot([pending], h.emitted.at(-1)!);
  assert.deepEqual(shown.map((c) => c.id), [-1, 1]);
  h.feed.inserted(row(2), HOST);
  shown = mergeCommentSnapshot(shown, h.emitted.at(-1)!);
  h.feed.inserted(row(2));
  shown = mergeCommentSnapshot(shown, h.emitted.at(-1)!);
  assert.deepEqual(shown.map((c) => c.id), [1, 2]);
  assert.ok(shown.every((c) => !c.isOptimistic));
});

test("a sender's own first post shows at once and the next snapshot corrects its author", async () => {
  const mine: CommentAuthorEntry = { authorId: "ba-guest", author: { ...GUEST.author!, displayName: "Me, locally" } };
  const h = harness();
  h.load([row(1)]);
  h.feed.inserted(row(2, { author_handle: "ba-guest" }), mine);
  assert.deepEqual(h.ids(), [1, 2]);
  assert.equal(h.emitted.at(-1)![1]!.author?.displayName, "Me, locally");
  assert.deepEqual(h.lookups, []);
  h.load([row(1), row(2, { author_handle: "ba-guest" })]);
  assert.equal(h.emitted.at(-1)![1]!.author?.displayName, "Guest");

  const early = harness();
  early.feed.snapshotStarted();
  early.feed.inserted(row(2, { author_handle: "ba-guest" }), mine);
  early.feed.snapshotLoaded(snapshot([row(1)]));
  assert.deepEqual(early.emitted.map((list) => list.map((c) => c.id)), [[1, 2]], "confirmed during the first load: never emitted without it");
  await settle();
  assert.deepEqual(early.lookups, []);
});

test("the window keeps only the newest messages", () => {
  const h = harness({ window: 3 });
  h.load([row(1), row(2), row(3)]);
  h.feed.inserted(row(4));
  assert.deepEqual(h.ids(), [2, 3, 4]);
  h.feed.inserted(row(5));
  assert.deepEqual(h.ids(), [3, 4, 5]);
  assert.equal(h.snapshotRequests(), 0);
});

test("a deletion removes the message with no read; other ids are ignored", () => {
  const h = harness();
  h.load([row(1), row(2), row(3)]);
  h.feed.deleted(2);
  assert.deepEqual(h.ids(), [1, 3]);
  h.feed.deleted(999);
  h.feed.deleted(2);
  assert.equal(h.emitted.length, 2, "a deletion in another room or repeated changes nothing");
  assert.equal(h.snapshotRequests(), 0);
  assert.deepEqual(h.lookups, []);
});

test("a deletion without a usable id, or from a full window, takes a snapshot", () => {
  const h = harness({ window: 3 });
  h.load([row(1), row(2)]);
  for (const id of [undefined, null, "2", 2.5, {}]) h.feed.deleted(id);
  assert.equal(h.snapshotRequests(), 5);
  assert.deepEqual(h.ids(), [1, 2]);

  const full = harness({ window: 3 });
  full.load([row(2), row(3), row(4)]);
  full.feed.deleted(4);
  assert.deepEqual(full.ids(), [2, 3], "removed at once");
  assert.equal(full.snapshotRequests(), 1, "older history can now fit, so the window is reloaded");
});

test("a message deleted before its author resolves is never shown", async () => {
  const lookup = deferred<CommentAuthors>();
  const h = harness({ resolve: () => lookup.promise });
  h.load([row(1)]);
  h.feed.inserted(row(2, { author_handle: "ba-guest" }));
  h.feed.deleted(2);
  lookup.resolve(new Map([["ba-guest", GUEST]]));
  await settle();
  assert.deepEqual(h.emitted.map((list) => list.map((c) => c.id)), [[1]]);
});

test("nothing is emitted before the first snapshot, and changes that raced it are kept", () => {
  const h = harness();
  h.feed.inserted(row(9));
  h.feed.deleted(9);
  assert.equal(h.emitted.length, 0);
  h.feed.snapshotStarted();
  h.feed.inserted(row(3));
  h.feed.inserted(row(4));
  h.feed.deleted(4);
  h.feed.deleted(1);
  assert.equal(h.emitted.length, 0);
  h.feed.snapshotLoaded(snapshot([row(1), row(2)]));
  assert.deepEqual(h.emitted.map((list) => list.map((c) => c.id)), [[2, 3]]);
  assert.equal(h.snapshotRequests(), 0);
});

test("a snapshot read before a live change cannot undo it", () => {
  const h = harness();
  h.load([row(1), row(2)]);
  h.feed.snapshotStarted();
  h.feed.inserted(row(3));
  h.feed.deleted(1);
  assert.deepEqual(h.ids(), [2, 3]);
  h.feed.snapshotLoaded(snapshot([row(1), row(2)]));
  assert.deepEqual(h.ids(), [2, 3], "the stale read neither drops the insert nor restores the deletion");
});

test("a snapshot is authoritative: it removes what the server no longer returns", () => {
  const h = harness();
  h.load([row(1), row(2)]);
  h.feed.inserted(row(3));
  h.load([row(2, { body: "Edited" }), row(4)]);
  assert.deepEqual(h.ids(), [2, 4], "a row applied before the read began is not kept alive");
  assert.equal(h.emitted.at(-1)![0]!.body, "Edited");
});

test("changes seen during a failed read do not leak into a later snapshot", () => {
  const h = harness();
  h.load([row(1), row(2)]);
  h.feed.snapshotStarted();
  h.feed.deleted(2);
  h.feed.snapshotFailed();
  h.load([row(1), row(2)]);
  assert.deepEqual(h.ids(), [1, 2], "the server still has it, so the retry shows it");
});

test("a full snapshot that lost a row to a deletion in flight is reloaded", () => {
  const h = harness({ window: 2 });
  h.feed.snapshotStarted();
  h.feed.deleted(3);
  h.feed.snapshotLoaded(snapshot([row(2), row(3)]));
  assert.deepEqual(h.ids(), [2]);
  assert.equal(h.snapshotRequests(), 1);
});

test("a stopped feed ignores late lookups, payloads and snapshots", async () => {
  const lookup = deferred<CommentAuthors>();
  const h = harness({ resolve: () => lookup.promise });
  h.load([row(1)]);
  h.feed.inserted(row(2, { author_handle: "ba-guest" }));
  h.feed.stop();
  lookup.resolve(new Map([["ba-guest", GUEST]]));
  h.feed.inserted(row(3));
  h.feed.deleted(1);
  h.feed.snapshotLoaded(snapshot([row(1), row(2)]));
  await settle();
  assert.equal(h.emitted.length, 1);
  assert.equal(h.snapshotRequests(), 0);
});
