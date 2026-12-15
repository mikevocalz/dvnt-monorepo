import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { getRoomEntryStatus } from "./room-entry-status.ts";
import { buildRoomParticipantStats, resolveRoomAudience } from "./api/room-stats.ts";

// Rendering harnesses for the production native route and web room. They
// replace only server, SDK, auth and native boundaries (see scripts/lib).
const require = createRequire(import.meta.url);
const { renderNativeRoom } = require("../../../../scripts/lib/lynk-native-room-fixture.cjs");
const { openRoomWindow } = require("../../../../scripts/lib/web-room-harness.cjs");
const { requireDependency } = require("../../../../scripts/lib/lynk-boundary-render.cjs");

const now = Date.parse("2026-10-16T01:40:00Z");
const openRoom = { id: 592, status: "open" as const, participant_count: 1,
  created_at: "2026-10-16T01:35:50Z" };

test("open room older than the presence fallback remains joinable to a pre-join visitor", () => {
  // Service-role list can see the host; pre-join RLS cannot. This used to
  // display the same room as live in discovery and closed on the next screen.
  const visibleHost = buildRoomParticipantStats([{ room_id: 592, user_id: "host", role: "host", status: "active", joined_at: openRoom.created_at }], now);
  assert.equal(resolveRoomAudience(openRoom, visibleHost[592], now).isLive, true);
  const hiddenHosts = buildRoomParticipantStats([], now);
  const prejoin = { ...openRoom, ...resolveRoomAudience(openRoom, hiddenHosts[592], now) };
  assert.equal(prejoin.isLive, false);
  assert.equal(getRoomEntryStatus(prejoin), "prejoin");
});

test("partial membership containing only the returning visitor does not close an open room", () => {
  const stats = buildRoomParticipantStats([{ room_id: 592, user_id: "guest", role: "participant", status: "left", joined_at: openRoom.created_at }], now);
  const room = { ...openRoom, ...resolveRoomAudience(openRoom, stats[592], now) };
  assert.equal(room.isLive, false);
  assert.equal(getRoomEntryStatus(room), "prejoin");
});

test("an event waiting for its host can reach authoritative join admission", () => {
  const room = { ...openRoom, isLive: false, participant_count: 0 };
  assert.equal(getRoomEntryStatus(room), "prejoin");
});

test("an authoritative end wins over stale live presence; missing rooms stay unavailable", () => {
  const ended = { ...openRoom, status: "ended" as const, isLive: true };
  assert.equal(getRoomEntryStatus(ended), "ended");
  assert.equal(getRoomEntryStatus({ status: "closed" }), "ended");
  assert.equal(getRoomEntryStatus(null), "unavailable");
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NativeRoom = any;
const ENDED_COPY = /This Lynk has ended/;
const nativeRoomVisible = (h: NativeRoom) => !!h.byLabel("End Lynk options") || !!h.byLabel("Leave Lynk");
const joinEntries = (h: NativeRoom): unknown[][] => h.r.mediaLog.filter((entry: unknown[]) => entry[0] === "join");
/** Media calls made since the previous join, for each join. */
const mediaBeforeEachJoin = (h: NativeRoom) => {
  const groups: unknown[][][] = [];
  let current: unknown[][] = [];
  for (const entry of h.r.mediaLog as unknown[][]) {
    if (entry[0] === "join") { groups.push(current); current = []; } else current.push(entry);
  }
  return groups;
};

test("native entry closes a room by its status, never by presence, and never probes event access", async () => {
  const cases: [Record<string, unknown>, boolean][] = [
    [{ status: "ended", isLive: true }, true], [{ status: "closed", isLive: true }, true], [{ status: "open", isLive: false }, false],
  ];
  for (const [lookup, closed] of cases) {
    const h = await renderNativeRoom({ room: lookup });
    try {
      await h.render();
      assert.equal(ENDED_COPY.test(h.text()), closed, `lookup ${JSON.stringify(lookup)} closed=${closed}`);
      assert.equal(!!h.byLabel("Join Lynk"), !closed, "prejoin is offered exactly when the room is not ended");
      if (closed) assert.equal(h.r.mediaLog.length, 0, "an ended room never reaches media or admission");
      assert.equal(h.inertCalls.some((call: { id: string }) => /eventLynkApi|\.wait$/.test(call.id)), false, "no event-only access probe");
    } finally { await h.close(); }
  }
});

test("native room re-reads a refused join and closes only when the latest status is ended", async () => {
  const cases: [Record<string, unknown>, boolean][] = [[{ status: "ended", isLive: true }, true], [{ status: "open", isLive: false }, false]];
  for (const [latest, closed] of cases) {
    const h = await renderNativeRoom();
    try {
      h.r.join = async () => false;
      h.r.lookupAnswer = (n: number) => n === 1 ? h.r.roomRow : { ...h.r.roomRow, ...latest };
      await h.joinFromPrejoin();
      assert.equal(h.r.lookups.length, 2, "a refused join reads the room again");
      assert.equal(ENDED_COPY.test(h.text()), closed, `latest ${JSON.stringify(latest)} closed=${closed}`);
      assert.equal(nativeRoomVisible(h), !closed, "an open room without presence keeps the room screen");
    } finally { await h.close(); }
  }
});

test("native realtime closes the room on status ended, not on is_live false", async () => {
  const h = await renderNativeRoom({ role: "participant" });
  try {
    await h.joinFromPrejoin();
    assert.ok(nativeRoomVisible(h));
    await h.emitRoomRow({ uuid: h.ROOM_ID, status: "open", is_live: false, title: "Friday Lynk" });
    assert.equal(ENDED_COPY.test(h.text()), false, "is_live false alone does not end the room");
    assert.ok(nativeRoomVisible(h));
    await h.emitRoomRow({ uuid: h.ROOM_ID, status: "ended", is_live: false, title: "Friday Lynk" });
    assert.match(h.text(), ENDED_COPY, "status ended closes the room");
    assert.equal(nativeRoomVisible(h), false);
    assert.ok(h.r.mediaLog.some((entry: unknown[]) => entry[0] === "notifyRoomEnded"), "the SDK is told the room ended");
  } finally { await h.close(); }
});

test("native admission always passes the reviewed-media gate: devices off first, then the reviewed choice, then join with a currency check", async () => {
  const h = await renderNativeRoom({ role: "participant" });
  try {
    let attempt = 0;
    const currentAtJoin: boolean[] = [];
    h.r.join = async (options: { isCurrent: () => boolean }) => {
      attempt += 1;
      currentAtJoin.push(options.isCurrent());
      if (attempt === 1) { h.r.videoRoomOptions.onError("Too many join attempts. Try again later.", { code: "rate_limited" }); return false; }
      if (attempt === 2) { h.r.videoRoomOptions.onError("Waiting for the host to start", { code: "conflict", detail: { reason: "waiting_for_host" } }); return false; }
      h.r.admit();
      return true;
    };
    await h.render();
    await h.click(h.byLabel("Join with microphone on"));
    await h.click(h.byLabel("Join Lynk"));
    assert.ok(h.query('[data-join-error="rate_limited"]'), "a refusal shows the join error sheet");
    await h.click(h.byLabel("Retry joining"));
    assert.match(h.text(), /host/i, "waiting_for_host shows the waiting room");
    assert.equal(h.r.waiting?.enabled, true, "the waiting room heartbeat is enabled");
    assert.equal(h.query("[data-join-error]"), null, "waiting is not an error");
    await h.act(() => h.r.waiting.onAdmitted());
    assert.ok(nativeRoomVisible(h), "host start admits through the same join");
    await h.act(() => h.r.sessionOptions.onReconnect());

    const joins = joinEntries(h);
    assert.equal(joins.length, 4, "initial, retry, waiting-room admission and reconnect each joined once");
    for (const [index, before] of mediaBeforeEachJoin(h).entries()) {
      // The four device calls immediately before each admission.
      assert.deepEqual(before.slice(-4, -2), [["camera", false], ["mic", false]], `join ${index + 1}: camera and microphone are committed off before admission`);
      assert.deepEqual(before.slice(-2), [["camera", false], ["mic", true]], `join ${index + 1}: then the reviewed choice (camera off, microphone on)`);
    }
    assert.deepEqual(currentAtJoin.slice(0, 3), [true, true, true], "each admission receives a live currency check");
    const lastOptions = joins.at(-1)![1] as { isCurrent: () => boolean };
    assert.equal(typeof lastOptions.isCurrent, "function");
    await h.act(() => h.root.unmount());
    assert.equal(lastOptions.isCurrent(), false, "leaving the screen revokes a pending admission");
  } finally { await h.close(); }
});

const webNoVirtualList = { "@tanstack/react-virtual": "export const useVirtualizer=()=>({getVirtualItems:()=>[],getTotalSize:()=>0,measureElement:()=>{},scrollToIndex:()=>{}});" };
async function openWeb(lookup: Record<string, unknown>, roomId = "room-entry") {
  const w = await openRoomWindow({ extraBoundaries: webNoVirtualList });
  w.f.roomId = roomId;
  w.f.lookupRoom = { id: roomId, title: "Friends", hasVideo: true, ...lookup };
  w.f.renderScreen();
  await w.waitFor(() => /has ended|Join Lynk/.test(w.text()), "web entry did not settle");
  return w;
}

test("web entry closes a room by its status, never by presence", async () => {
  const cases: [Record<string, unknown>, boolean][] = [[{ status: "ended", isLive: true }, true], [{ status: "open", isLive: false }, false]];
  for (const [lookup, closed] of cases) {
    const w = await openWeb(lookup);
    try {
      assert.equal(ENDED_COPY.test(w.text()), closed, `lookup ${JSON.stringify(lookup)} closed=${closed}`);
      assert.equal(!!w.button("Join Lynk"), !closed);
      assert.equal(w.f.joins.length, 0, "nothing joins before the person chooses to");
    } finally { await w.close(); }
  }
});

test("web prejoin joins through sneakyLynkApi.joinRoom with the reviewed identity and waits for an event host", async () => {
  for (const anonymous of [false, true]) {
    const w = await openWeb({ status: "open", isLive: false });
    try {
      w.f.joinResult = { ok: false, error: { code: "conflict", message: "Waiting for the host to start", detail: { reason: "waiting_for_host" } } };
      if (anonymous) await w.click("Join anonymously");
      await w.click(anonymous ? "Join Anonymously" : "Join Lynk");
      await w.waitFor(() => w.window.document.querySelector('[data-testid="lynk-waiting-room"]'), "web did not reach the lobby");
      assert.deepEqual(w.plain(w.f.joins.map((join: { id: string; anonymous: boolean }) => [join.id, join.anonymous])), [["room-entry", anonymous]]);
      assert.match(w.text(), /Waiting for the host/);
      assert.doesNotMatch(w.text(), /Couldn't join|Failed to join/, "waiting is not shown as an error");
    } finally { await w.close(); }
  }
});

// ── video_join_room: the server decides expiry and openness before admission ──
// The edge function and the real event-access module are loaded from disk and
// executed; nothing asserts on their text.
const functionsDir = fileURLToPath(new URL("../../../../apps/mobile/supabase/functions/", import.meta.url).href);
const esbuild = requireDependency("esbuild");
const loadDenoModule = (file: string, context: Record<string, unknown>) => {
  const { code } = esbuild.transformSync(readFileSync(functionsDir + file, "utf8"), { loader: "ts", format: "cjs" });
  const module = { exports: {} as Record<string, unknown> };
  runInNewContext(code, { module, exports: module.exports, Date, Error, Response, Request, Headers, JSON, Number, URL, crypto, console: { log() {}, warn() {}, error() {} }, ...context });
  return module.exports;
};

function joinRoomHandler(roomRow: Record<string, unknown>) {
  const calls: string[] = [];
  const query = (table: string) => {
    const row = table === "video_rooms" ? roomRow : null;
    const q: Record<string, unknown> = {};
    Object.assign(q, { select: () => q, eq: () => q, in: () => q, order: () => q,
      limit: async () => { calls.push(`from:${table}`); return { data: [], error: null }; },
      single: async () => { calls.push(`from:${table}`); return { data: row, error: row ? null : { message: "none" } }; },
      maybeSingle: async () => { calls.push(`from:${table}`); return { data: row, error: null }; } });
    return q;
  };
  const db = {
    rpc: async (name: string) => { calls.push(`rpc:${name}`); return { data: name === "check_rate_limit" ? true : name === "is_user_banned_from_room" ? false : null }; },
    from: query,
  };
  const eventAccess = loadDenoModule("_shared/event-access.ts", { require: () => ({}) });
  const chain = { uuid() { return this; }, optional() { return this; }, default() { return this; }, max() { return this; } };
  let handler: (req: Request) => Promise<Response> = async () => { throw new Error("handler not registered"); };
  loadDenoModule("video_join_room/index.ts", {
    Deno: { env: { get: () => "fixture" }, serve: (fn: typeof handler) => { handler = fn; } },
    fetch: async () => { calls.push("fetch"); throw new Error("no network in fixture"); },
    require: (name: string) => {
      if (name.includes("supabase-js")) return { createClient: () => db };
      if (name.includes("/zod@")) return { z: { string: () => chain, boolean: () => chain, literal: () => chain, object: () => ({ safeParse: (data: unknown) => ({ success: true, data }) }) } };
      if (name.includes("verify-session")) return { verifySessionDetailed: async () => ({ ok: true, userId: "guest" }) };
      if (name.includes("verified-admission")) return { resolveVerifiedAdmission: async () => ({ state: "allowed" }), admissionRefusal: () => ({}) };
      if (name.includes("event-access")) return eventAccess;
      if (name.includes("lynk-seat-recovery")) return { admitWithSeatRecovery: async () => { calls.push("admit"); return { data: null, error: { message: "fixture stops after admission" } }; } };
      if (name.includes("creator-standing")) return { resolveCreatorStanding: async () => ({ state: "allowed" }), creatorStandingRefusal: () => ({}) };
      if (name.includes("lynk-rtc-media")) return { LYNK_RTC_TRANSPORT: "fishjam-webrtc", isLynkRtcPublisher: () => false, provisionLynkRtc: async () => { calls.push("provision"); return { ok: false }; } };
      if (name.includes("call-capacity")) return { CALL_HUMAN_CAPACITY: 2 };
      return {};
    },
  });
  return {
    calls,
    join: async () => (await handler(new Request("http://fixture/video_join_room", { method: "POST",
      headers: { Authorization: "Bearer fixture" }, body: JSON.stringify({ roomId: roomRow.uuid, mediaTransportVersion: 1 }) }))).json(),
  };
}

test("an expired open snapshot offers prejoin only; video_join_room refuses expiry and closed rooms before admission", async () => {
  // The client presence/deadline snapshot is not permission to mint media.
  const expired = { ...openRoom, isLive: false, endsAt: "2026-10-16T01:36:00Z" };
  assert.equal(getRoomEntryStatus(expired), "prejoin");

  const room = { id: 7, uuid: "00000000-0000-4000-8000-000000000007", created_by: "host", status: "open", room_kind: "lynk", is_public: true, media_transport: "fishjam-webrtc" };
  const past = joinRoomHandler({ ...room, ends_at: new Date(Date.now() - 60_000).toISOString() });
  const refused = await past.join();
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, "conflict");
  assert.equal(refused.error.detail.reason, "session_expired");
  assert.equal(past.calls.includes("admit"), false, "an expired room never reaches seat admission");
  assert.equal(past.calls.some((call) => call === "fetch" || call === "provision"), false, "no media is provisioned");

  const future = joinRoomHandler({ ...room, ends_at: new Date(Date.now() + 60_000).toISOString() });
  await future.join();
  assert.equal(future.calls.includes("admit"), true, "a live deadline does reach admission (the fixture is not refusing everything)");

  for (const status of ["ended", "closed"]) {
    const closed = joinRoomHandler({ ...room, status, ends_at: null });
    const answer = await closed.join();
    assert.equal(answer.error.code, "conflict");
    assert.match(answer.error.message, /no longer open/);
    assert.equal(closed.calls.includes("admit"), false, `${status} room never reaches admission`);
  }
});
