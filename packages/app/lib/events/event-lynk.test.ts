import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, URL } from "node:url";
import { basename, join } from "node:path";
import vm from "node:vm";
import {
  EVENT_LYNK_WAIT_POLL_MS,
  canHostEventLynk,
  roomInviteActivityText,
  waitingSinceLabel,
} from "./event-lynk.ts";
import {
  HOST_NO_SHOW_GRACE_MS,
  HOST_NO_SHOW_REASON,
  HOST_NO_SHOW_REASONS,
  HOST_SHORT_SESSION_REASON,
} from "../../../../apps/mobile/supabase/functions/_shared/event-lynk-no-show.ts";
import { isSneakyLynkEvent as serverIsSneakyLynkEvent } from "../../../../apps/mobile/supabase/functions/_shared/event-access.ts";

// Edge functions are Deno modules: transpile one with the repo's TypeScript and
// run it in a VM with Deno.serve captured, a fake database and stubbed
// imports, then call the real handler with a Request.
const FUNCTIONS = fileURLToPath(new URL("../../../../apps/mobile/supabase/functions/", import.meta.url));
const ts = createRequire(import.meta.url)("typescript");
type Handler = (req: Request) => Promise<Response>;
// Stands in for any import a test does not care about: every property, call
// and construction returns itself, and it is never awaited as a promise.
const anything: any = new Proxy(function () {}, {
  get: (_t, key) => (key === "then" ? undefined : key === "safeParse" ? (data: unknown) => ({ success: true, data }) : anything),
  apply: () => anything,
  construct: () => anything,
});
function loadHandler(fn: string, db: unknown, modules: Record<string, unknown>, fetches: string[] = []): Handler {
  let handler: Handler | undefined;
  const source = ts.transpileModule(readFileSync(join(FUNCTIONS, fn, "index.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: {}, console: { log() {}, warn() {}, error() {} },
    Response, Request, URL, Date, crypto, AbortSignal, AbortController, setTimeout, clearTimeout, TextEncoder,
    Deno: { env: { get: () => "fixture" }, serve: (fnc: Handler) => { handler = fnc; } },
    fetch: async (url: string) => { fetches.push(String(url)); throw new Error("no network in this test"); },
    require: (name: string) => name.includes("supabase-js") ? { createClient: () => db } : modules[basename(name)] ?? anything,
  });
  assert.ok(handler, `${fn} did not call Deno.serve`);
  return handler;
}
const post = (body: unknown) => new Request("http://fixture", {
  method: "POST", headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" }, body: JSON.stringify(body),
});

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
test("the client polls the waiting room at the rate the server's wait answer asks for", async () => {
  const event = { id: 9, host_id: "host-auth", start_date: "2030-01-01T20:00:00Z", lynk_room_id: "room-uuid" };
  const db = {
    from: (table: string) => {
      const q: any = {
        select: () => q, eq: () => q, limit: () => q,
        upsert: async () => ({ error: null }),
        maybeSingle: async () => ({ data: table === "video_rooms" ? { status: "open" } : null, error: null }),
        then: (ok: any, fail: any) => Promise.resolve({ data: table === "events" ? [event] : [], error: null }).then(ok, fail),
      };
      return q;
    },
  };
  const handler = loadHandler("event-lynk-room", db, {
    "verify-session.ts": { verifySession: async () => "ann-auth", corsHeaders: () => ({}), optionsResponse: () => new Response(null) },
    "verified-admission.ts": { resolveVerifiedAdmission: async () => ({ state: "allowed" }) },
    "event-access.ts": {
      eventRelationships: async () => ({ organizer: false, ticket: true, invited: false }),
      decideEventRoomAccess: () => ({ ok: false, code: "conflict", message: "Waiting", detail: { reason: "waiting_for_host" } }),
      isSneakyLynkEvent: () => true,
      linkedLynkAdultDenial: async () => null,
      loadEventRoomDeadlines: async () => {},
    },
  });
  const res = await handler(post({ action: "wait", room_id: "room-uuid" }));
  const body = await res.json();
  assert.equal(body.admitted, false, JSON.stringify(body));
  assert.equal(body.pollMs, EVENT_LYNK_WAIT_POLL_MS);
});
test("waiting time reads in minutes, then hours", () => {
  const now = Date.parse("2026-10-03T20:00:00Z");
  assert.equal(waitingSinceLabel("2026-10-03T19:59:30Z", now), "Just arrived");
  assert.equal(waitingSinceLabel("2026-10-03T19:57:00Z", now), "Waiting 3 min");
  assert.equal(waitingSinceLabel("2026-10-03T18:00:00Z", now), "Waiting 2 h");
  assert.equal(waitingSinceLabel("not a date", now), "Just arrived");
});

test("every Lynk path that hosts, joins or re-mints a token refuses a blocked verified-admission verdict", async () => {
  for (const fn of ["video_create_room", "video_join_room", "video_refresh_token"]) {
    for (const verdict of ["blocked", "allowed"] as const) {
      const asked: string[] = [];
      const touched: string[] = [];
      const fetches: string[] = [];
      // Records any database use. A blocked caller must get none at all.
      const db = new Proxy({}, { get: (_t, key) => key === "then" ? undefined : (...args: unknown[]) => {
        touched.push(`${String(key)}:${String(args[0])}`);
        return anything;
      } });
      const handler = loadHandler(fn, db, {
        "verify-session.ts": { verifySessionDetailed: async () => ({ ok: true, userId: "auth-fixture" }) },
        "verified-admission.ts": {
          resolveVerifiedAdmission: async (_db: unknown, userId: string) => {
            asked.push(userId);
            return verdict === "blocked" ? { state: "blocked", reason: "verification_required" } : { state: "allowed" };
          },
          admissionRefusal: (v: { reason: string }) => ({ code: "verification_required", reason: v.reason, message: "Verify your account first" }),
        },
      }, fetches);
      const res = await handler(post({ roomId: "00000000-0000-4000-8000-000000000009", intent: "subscribe", title: "Fixture", roomKind: "lynk" }));
      const body = await res.json().catch(() => ({}));
      const refusal = body?.error?.detail?.reason ?? body?.reason;
      assert.equal(asked[0], "auth-fixture", `${fn} asks about the signed-in user`);
      if (verdict === "blocked") {
        assert.equal(asked.length, 1, fn);
        assert.equal(refusal, "verification_required", `${fn} answered ${JSON.stringify(body)}`);
        assert.equal(body?.error?.code ?? "forbidden", "forbidden", fn);
        assert.deepEqual(touched, [], `${fn} used the database for a blocked caller`);
        assert.deepEqual(fetches, [], `${fn} called a provider for a blocked caller`);
      } else {
        assert.notEqual(refusal, "verification_required", `${fn} refused an allowed caller`);
      }
    }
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
  const { isSneakyLynkEvent, EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN, EVENT_LYNK_HOST_NO_SHOW_REASON, EVENT_LYNK_ENDED_EARLY_REASON } = await import("./event-lynk.ts");
  // The grace the client shows is the server's. The SQL verdict
  // (event_lynk_no_show_kind) flipping at that grace is tested in
  // scripts/test-sneaky-lynk-event-seats.cjs.
  assert.equal(HOST_NO_SHOW_GRACE_MS, EVENT_LYNK_HOST_NO_SHOW_GRACE_MIN * 60 * 1000);
  // The reasons the server stores are the ones the client recognises.
  assert.equal(HOST_NO_SHOW_REASON, EVENT_LYNK_HOST_NO_SHOW_REASON);
  assert.equal(HOST_SHORT_SESSION_REASON, EVENT_LYNK_ENDED_EARLY_REASON);
  assert.deepEqual([...HOST_NO_SHOW_REASONS], [EVENT_LYNK_HOST_NO_SHOW_REASON, EVENT_LYNK_ENDED_EARLY_REASON]);
  // Both sides call the same events Sneaky Lynk events.
  const cases: [Record<string, unknown> | null | undefined, boolean][] = [
    [{ locationType: "virtual", lynkRoomId: "room" }, true],
    [{ locationType: "physical", lynkRoomId: "room" }, false],
    [{ locationType: "virtual", lynkRoomId: null }, false],
    [{ locationType: "virtual", lynkRoomId: "" }, false],
    [{ lynkRoomId: "room" }, false],
    [{}, false], [null, false], [undefined, false],
  ];
  for (const [event, expected] of cases) {
    assert.equal(isSneakyLynkEvent(event as never), expected, JSON.stringify(event));
    if (event) assert.equal(serverIsSneakyLynkEvent({ location_type: event.locationType as string, lynk_room_id: event.lynkRoomId as string }), expected, JSON.stringify(event));
  }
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

test("a Sneaky Lynk event sells the seat cap less the host, and one fewer once a co-host is named", async () => {
  const { eventLynkTicketLimit } = await import("./event-lynk.ts");
  assert.equal(eventLynkTicketLimit(false, 50), 49);
  assert.equal(eventLynkTicketLimit(true, 50), 48);
  assert.equal(eventLynkTicketLimit(false, 12), 11);
  assert.equal(eventLynkTicketLimit(true, 12), 10);
});
