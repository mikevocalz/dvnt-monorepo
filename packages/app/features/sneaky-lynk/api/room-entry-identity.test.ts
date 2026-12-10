import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { isResumableEntry } from "./room-entry-resume.ts";

const { registerHooks } = createRequire(import.meta.url)("node:module");

// The real entry-identity read, against a stand-in for Supabase. `roster` is
// what lynk_room_roster returns for the caller; `presence` is their own
// video_room_members row as the presence read sees it.
type Call = { rpc?: string; table?: string; columns?: string; filters: Array<[string, unknown]> };
const db: { roster: unknown; presence: { data: unknown; error: unknown }; calls: Call[] } =
  { roster: null, presence: { data: null, error: null }, calls: [] };
function builder(call: Call) {
  db.calls.push(call);
  const query = {
    select(columns: string) { call.columns = columns; return query; },
    eq(key: string, value: unknown) { call.filters.push([key, value]); return query; },
    setHeader() { return query; },
    async maybeSingle() {
      return call.table === "video_room_members" ? db.presence : { data: db.roster, error: null };
    },
  };
  return query;
}
Reflect.set(globalThis, "__entryIdentityFixture", {
  supabase: {
    from: (table: string) => builder({ table, filters: [] }),
    rpc: (rpc: string) => builder({ rpc, filters: [] }),
  },
});
const url = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const stubs: Record<string, string> = {
  "@dvnt/app/lib/supabase/client": url("export const supabase = globalThis.__entryIdentityFixture.supabase; export const getBridgeRequestEpoch = () => '0';"),
  "@dvnt/app/lib/api/auth-helper": url("export const getCurrentUserAuthId = async () => 'auth-host';"),
  "@dvnt/app/lib/stores/auth-store": url("export const useAuthStore = { getState: () => ({ user: { id: '1', authId: 'auth-host' } }) };"),
};
const hooks = registerHooks({ resolve(specifier: string, context: { parentURL?: string }, next: (s: string, c: unknown) => unknown) {
  if (stubs[specifier] && context.parentURL?.includes("room-entry-identity.ts"))
    return { url: stubs[specifier], shortCircuit: true };
  return next(specifier, context);
} });
after(() => hooks.deregister());
const { getRoomEntryIdentity } = await import("./room-entry-identity.ts");

beforeEach(() => { db.roster = null; db.presence = { data: null, error: null }; db.calls = []; });

const hostRow = { member_id: 9, status: "active", is_anonymous: false, anon_label: null };

test("a creator whose host row was written at creation, and who never connected, is not offered Rejoin", async () => {
  db.roster = hostRow;
  db.presence = { data: { last_seen_at: null }, error: null };
  const identity = await getRoomEntryIdentity("77");
  assert.deepEqual(identity, { kind: "active", anonymous: false, anonLabel: null, resumable: false });
  assert.equal(isResumableEntry(identity), false);
});

test("a member the presence heartbeat has seen in this room is offered Rejoin", async () => {
  db.roster = hostRow;
  db.presence = { data: { last_seen_at: "2026-12-09T10:00:00.000Z" }, error: null };
  assert.equal(isResumableEntry(await getRoomEntryIdentity("77")), true);
});

test("presence is read for the caller's own member row by id, never by user id", async () => {
  db.roster = hostRow;
  await getRoomEntryIdentity("77");
  const read = db.calls.find((call) => call.table === "video_room_members");
  assert.deepEqual(read?.filters, [["id", 9]]);
  assert.equal(read?.columns, "last_seen_at");
});

test("a presence read that fails, is hidden, or predates the column never claims a prior session", async () => {
  for (const presence of [
    { data: null, error: { code: "42703", message: "column does not exist" } },
    { data: null, error: { code: "42501", message: "permission denied" } },
    { data: null, error: null },
    { data: {}, error: null },
    { data: { last_seen_at: "not-a-date" }, error: null },
    { data: { last_seen_at: 1765274400000 }, error: null },
  ]) {
    db.roster = hostRow;
    db.presence = presence;
    const identity = await getRoomEntryIdentity("77");
    assert.equal(identity.kind, "active", "the entry itself still succeeds");
    assert.equal(isResumableEntry(identity), false, JSON.stringify(presence));
  }
});

test("an active row keeps its anonymous identity whether or not it has connected", async () => {
  db.roster = { member_id: 9, status: "active", is_anonymous: true, anon_label: "Velvet Fox" };
  assert.deepEqual(await getRoomEntryIdentity("77"),
    { kind: "active", anonymous: true, anonLabel: "Velvet Fox", resumable: false });
});

test("no membership, or one that left, gets the identity choice and no presence read", async () => {
  for (const roster of [null, { member_id: 9, status: "left", is_anonymous: false }]) {
    db.roster = roster;
    db.presence = { data: { last_seen_at: "2026-12-09T10:00:00.000Z" }, error: null };
    db.calls = [];
    assert.deepEqual(await getRoomEntryIdentity("77"), { kind: "choice" });
    assert.equal(db.calls.some((call) => call.table === "video_room_members"), false);
  }
});

test("a connection recovery is a rejoin even before presence has been written", () => {
  assert.equal(isResumableEntry({ kind: "active", anonymous: false, anonLabel: null, resumable: false }, true), true);
  assert.equal(isResumableEntry({ kind: "choice" }, true), true);
  assert.equal(isResumableEntry({ kind: "choice" }), false);
  assert.equal(isResumableEntry(undefined), false);
});
