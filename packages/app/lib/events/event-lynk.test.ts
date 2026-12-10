import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  EVENT_LYNK_WAIT_POLL_MS,
  canHostEventLynk,
  roomInviteActivityText,
  waitingSinceLabel,
} from "./event-lynk.ts";

test("a Lynk invite tied to an event names the event", () => {
  assert.equal(roomInviteActivityText("Basement Set"), " invited you to Basement Set's Sneaky Lynk.");
});
test("an invite with no event, or a blank title, keeps the generic copy", () => {
  for (const title of [undefined, null, "", "   "])
    assert.equal(roomInviteActivityText(title), " invited you to a Sneaky Lynk.");
});
test("owners and accepted admin/editor co-organizers host; scanners and guests do not", () => {
  assert.deepEqual(
    (["owner", "admin", "editor", "scanner", null] as const).map(canHostEventLynk),
    [true, true, true, false, false],
  );
});
test("the client poll matches the server's heartbeat constant", () => {
  const src = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "apps", "mobile", "supabase", "functions", "event-lynk-room", "index.ts"),
    "utf8",
  );
  const m = src.match(/WAIT_HEARTBEAT_MS = ([\d_]+);/);
  assert.ok(m, "WAIT_HEARTBEAT_MS moved");
  assert.equal(Number(m[1].replace(/_/g, "")), EVENT_LYNK_WAIT_POLL_MS);
});
test("waiting time reads in minutes, then hours", () => {
  const now = Date.parse("2026-10-03T20:00:00Z");
  assert.equal(waitingSinceLabel("2026-10-03T19:59:30Z", now), "Just arrived");
  assert.equal(waitingSinceLabel("2026-10-03T19:57:00Z", now), "Waiting 3 min");
  assert.equal(waitingSinceLabel("2026-10-03T18:00:00Z", now), "Waiting 2 h");
  assert.equal(waitingSinceLabel("not a date", now), "Just arrived");
});

test("every Lynk path that hosts, joins or re-mints a token runs verified admission", () => {
  const fnDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "apps", "mobile", "supabase", "functions");
  for (const fn of ["video_create_room", "video_join_room", "video_refresh_token", "lynk-moq-token", "lynk-livestream-token"]) {
    const src = readFileSync(join(fnDir, fn, "index.ts"), "utf8");
    const call = src.indexOf("resolveVerifiedAdmission(supabase, userId)");
    assert.ok(call > 0, `${fn} never calls resolveVerifiedAdmission`);
    assert.match(src.slice(call, call + 400), /admission\.state === "blocked"[\s\S]*?admissionRefusal\(admission\)/, `${fn} does not refuse a blocked verdict`);
  }
});


test('waiting refusals use HTTP status, not English server wording', async () => {
  const { isEventLynkWaitRefusal } = await import('./event-lynk.ts');
  for (const status of [400, 401, 403, 404, 409]) {
    assert.equal(isEventLynkWaitRefusal(Object.assign(new Error('Access changed'), { status })), true);
  }
  for (const status of [408, 425, 429, 500, 502, 503]) {
    assert.equal(isEventLynkWaitRefusal(Object.assign(new Error('Could not check event ticket'), { status })), false);
  }
  assert.equal(isEventLynkWaitRefusal(new Error('Network request failed')), false);
  assert.equal(isEventLynkWaitRefusal(new Error('This event is no longer available')), true);
  assert.equal(isEventLynkWaitRefusal(new Error('Not authenticated')), true);
  assert.equal(isEventLynkWaitRefusal({ reason: 'room_ended' }), true);
  assert.equal(isEventLynkWaitRefusal({ reason: 'waiting_for_host' }), false);
});

test("the client's Sneaky Lynk event rule and host no-show terms match the server's", async () => {
  const { isSneakyLynkEvent, EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN, EVENT_LYNK_HOST_NO_SHOW_REASON } = await import("./event-lynk.ts");
  const shared = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "apps", "mobile", "supabase", "functions", "_shared");
  const noShow = readFileSync(join(shared, "event-lynk-no-show.ts"), "utf8");
  const grace = noShow.match(/HOST_NO_SHOW_GRACE_MS = (\d+) \* 60 \* 1000;/);
  assert.ok(grace, "HOST_NO_SHOW_GRACE_MS moved");
  assert.equal(Number(grace[1]), EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN);
  const reason = noShow.match(/HOST_NO_SHOW_REASON =\s*"([^"]+)";/);
  assert.ok(reason, "HOST_NO_SHOW_REASON moved");
  assert.equal(reason[1], EVENT_LYNK_HOST_NO_SHOW_REASON);
  assert.match(readFileSync(join(shared, "event-access.ts"), "utf8"),
    /return event\.location_type === "virtual" && !!event\.lynk_room_id;/);
  assert.equal(isSneakyLynkEvent({ locationType: "virtual", lynkRoomId: "room" }), true);
  for (const event of [{ locationType: "physical", lynkRoomId: "room" }, { locationType: "virtual", lynkRoomId: null },
    { lynkRoomId: "room" }, {}, null, undefined]) assert.equal(isSneakyLynkEvent(event), false);
});

test("the event page asks whether the room is live at the list's pace near the start, slowly before", async () => {
  const { eventLynkLivePollMs } = await import("./event-lynk.ts");
  const start = "2026-12-05T01:00:00Z";
  assert.equal(eventLynkLivePollMs(start, Date.parse("2026-12-04T20:00:00Z")), 300_000);
  assert.equal(eventLynkLivePollMs(start, Date.parse("2026-12-05T00:30:00Z")), 20_000);
  assert.equal(eventLynkLivePollMs(start, Date.parse("2026-12-05T02:00:00Z")), 20_000);
  for (const unknown of [null, undefined, "", "not a date"]) assert.equal(eventLynkLivePollMs(unknown, 0), 20_000);
});

test("both refund reasons read as a host no-show, each with its own kind", async () => {
  const { eventLynkHostNoShowKind, EVENT_LYNK_HOST_NO_SHOW_REASON, EVENT_LYNK_ENDED_EARLY_REASON } = await import("./event-lynk.ts");
  assert.equal(EVENT_LYNK_ENDED_EARLY_REASON,
    "The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.");
  assert.equal(eventLynkHostNoShowKind(EVENT_LYNK_HOST_NO_SHOW_REASON), "no_start");
  assert.equal(eventLynkHostNoShowKind(EVENT_LYNK_ENDED_EARLY_REASON), "ended_early");
  for (const other of [null, undefined, "", "Weather", `${EVENT_LYNK_ENDED_EARLY_REASON} `])
    assert.equal(eventLynkHostNoShowKind(other), null);
});

test("a host may start from 15 minutes before the start time", async () => {
  const { eventLynkOpensAt, EVENT_LYNK_EARLY_START_MIN } = await import("./event-lynk.ts");
  assert.equal(EVENT_LYNK_EARLY_START_MIN, 15);
  assert.equal(eventLynkOpensAt("2026-12-05T01:00:00.000Z"), "2026-12-05T00:45:00.000Z");
  for (const unknown of [null, undefined, "", "not a date"]) assert.equal(eventLynkOpensAt(unknown), null);
});

test("ended and cancelled are the terminal lifecycle states", async () => {
  const { isEventLynkTerminalState } = await import("./event-lynk.ts");
  for (const state of ["ended", "cancelled"] as const) assert.equal(isEventLynkTerminalState(state), true);
  for (const state of ["scheduled", "ready", "live", null, undefined] as const) assert.equal(isEventLynkTerminalState(state), false);
});

test("a Sneaky Lynk event sells 49 tickets, 48 once a co-host is named", async () => {
  const { eventLynkTicketLimit } = await import("./event-lynk.ts");
  assert.equal(eventLynkTicketLimit(false), 49);
  assert.equal(eventLynkTicketLimit(true), 48);
});
