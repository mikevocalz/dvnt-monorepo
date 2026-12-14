// Transpile the real handler and exercise its HTTP and database boundaries.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const deps = require("zod");
const zod = typeof deps.z.string().uuid === "function" && !deps.z.core ? deps : require("zod/v3");
const ROOM = "00000000-0000-4000-8000-000000000003";
const code = ts.transpileModule(fs.readFileSync(__dirname + "/index.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture() {
  const calls = [];
  const state = { session: { ok: true, userId: "host-auth" }, allowed: true, id: 3,
    member: "guest-auth", result: { ok: true, changed: true, oldRole: "participant", newRole: "speaker" }, error: null };
  const db = {
    from(table) {
      if (table === "video_rooms") return {
        select(columns) { assert.equal(columns, "id"); return this; },
        eq(field, value) { assert.equal(field, "uuid"); assert.equal(value, ROOM); return this; },
        single: async () => state.id == null ? { data: null, error: null } : { data: { id: state.id } },
      };
      assert.equal(table, "video_room_events");
      return { insert: async (row) => { calls.push(["event", row]); return { error: null }; } };
    },
    rpc: async (name, args) => {
      assert.equal(name, "lynk_set_audio_speaker", "Audio must never use the co-host RPC");
      calls.push(["rpc", args]);
      return { data: state.result, error: state.error };
    },
  };
  const load = name => {
    if (name.includes("supabase-js")) return { createClient: () => db };
    if (name.includes("verify-session")) return { verifySessionDetailed: async () => state.session };
    if (name.includes("room-member-handle")) return { resolveRoomMemberTarget: async (_, id, handle) => {
      assert.equal(id, state.id);
      assert.equal(handle, "member:4");
      return state.member;
    }};
    if (name.includes("db-rate-limit")) return { consumeDbRateLimit: async () => ({ allowed: state.allowed }) };
    if (name.includes("zod")) return zod;
    throw new Error("Unexpected dependency: " + name);
  };
  let handler;
  new Function("exports", "require", "Deno", "console", code)({}, load, {
    env: { get: () => "fixture-value" }, serve: callback => { handler = callback; },
  }, { log() {}, error() {} });
  async function call(newRole, { method = "POST", session = true, payload } = {}) {
    const res = await handler(new Request("https://fixture.invalid/lynk_audio_stage", {
      method, headers: session ? { Authorization: "Bearer fixture-session", "Content-Type": "application/json" } : {},
      body: method === "POST" ? payload ?? JSON.stringify({ roomId: ROOM, targetUserId: "member:4", newRole }) : undefined,
    }));
    return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() };
  }
  return { state, calls, call };
}
test("audio action grants, then removes only stage access for the resolved member", async () => {
  for (const [command, oldRole, newRole] of [
    ["speaker", "participant", "speaker"], ["listener", "speaker", "participant"],
  ]) {
    const f = fixture();
    f.state.result = { ok: true, changed: true, oldRole, newRole };
    const got = await f.call(command);
    assert.deepEqual(got.body, { ok: true, data: { changed: true, targetUserId: "member:4", role: newRole } });
    assert.deepEqual(f.calls, [
      ["rpc", { p_room_id: 3, p_actor_id: "host-auth", p_target_id: "guest-auth", p_allow: command === "speaker" }],
      ["event", { room_id: 3, type: "role_changed", actor_id: "host-auth", target_id: "guest-auth", payload: { oldRole, newRole } }],
    ]);
  }
});
test("CORS, session and input gates never request a role change", async () => {
  const f = fixture();
  const preflight = await f.call("speaker", { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-methods"), "POST, OPTIONS");
  assert.equal((await f.call("speaker", { session: false })).body.error.code, "unauthorized");
  for (const role of ["co-host", "participant", "host", "moderator"]) {
    assert.equal((await f.call(role)).body.error.code, "validation_error");
  }
  assert.equal((await f.call("speaker", { payload: "{invalid" })).body.error.code, "validation_error");
  f.state.session = { ok: false, reason: "expired" };
  assert.equal((await f.call("speaker")).body.error.code, "unauthorized");
  f.state.session = { ok: true, userId: "host-auth" };
  f.state.allowed = false;
  assert.equal((await f.call("speaker")).body.error.code, "rate_limited");
  assert.deepEqual(f.calls, []);
});
test("wrong room mode, unauthorized host, closed room and missing targets never emit an event", async () => {
  for (const [reason, code] of [
    ["not_audio_room", "validation_error"], ["not_stage_guest", "validation_error"],
    ["not_host", "forbidden"], ["room_ended", "conflict"], ["target_not_active", "not_found"],
  ]) {
    const f = fixture();
    f.state.result = { ok: false, reason };
    assert.equal((await f.call("speaker")).body.error.code, code);
    assert.deepEqual(f.calls.map(([kind]) => kind), ["rpc"]);
  }
});
test("self-target, repeated grants and DB errors never emit extra role events", async () => {
  const f = fixture();
  f.state.member = "host-auth";
  assert.equal((await f.call("speaker")).body.error.code, "validation_error");
  assert.deepEqual(f.calls, []);
  f.state.member = "guest-auth";
  f.state.result = { ok: true, changed: false, newRole: "speaker" };
  assert.equal((await f.call("speaker")).body.data.changed, false);
  f.state.error = { message: "fixture error" };
  assert.equal((await f.call("listener")).body.error.code, "internal_error");
  assert.deepEqual(f.calls.map(([kind]) => kind), ["rpc", "rpc"]);
});
