// Actual video_change_role handler with the real DB-backed rate-limit helper
// and synthetic RPCs. The SQL behind lynk_change_role_atomic is covered by
// scripts/test-lynk-seat-model.cjs. No live writes or credentials.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const ROOM_ID = '00000000-0000-4000-8000-000000000004';
const transpile = (file) => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const code = transpile(`${__dirname}/index.ts`);
const dbRateLimitCode = transpile(`${__dirname}/../_shared/db-rate-limit.ts`);

function fixture(roleResult, roleError = null) {
  const state = { rpcs: [], events: [], rateRows: 0, roleResult };
  const db = {
    from(table) {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => {
          assert.equal(table, 'video_rooms');
          return { data: { id: 9, uuid: ROOM_ID, status: 'open' }, error: null };
        },
        insert: async (row) => { assert.equal(table, 'video_room_events'); state.events.push(row); return { error: null }; },
      };
      return query;
    },
    rpc: async (name, args) => {
      state.rpcs.push([name, args]);
      if (name === 'check_rate_limit') return { data: state.rateRows < args.p_max_attempts, error: null };
      if (name === 'record_rate_limit') { state.rateRows += 1; return { data: null, error: null }; }
      if (name === 'lynk_change_role_atomic') return { data: roleError ? null : state.roleResult, error: roleError };
      throw new Error(`unexpected rpc ${name}`);
    },
  };
  let handler;
  const load = (source, req, Deno) => {
    const exports = {};
    new Function('exports', 'require', 'Deno', 'console', source)(exports, req, Deno, { log() {}, error() {}, warn() {} });
    return exports;
  };
  const dbRateLimit = load(dbRateLimitCode);
  load(code, (name) => {
    if (name.includes('supabase-js')) return { createClient: () => db };
    if (name.includes('verify-session')) return { verifySessionDetailed: async () => ({ ok: true, userId: 'host' }) };
    if (name.includes('room-member-handle')) return { resolveRoomMemberTarget: async (_db, _room, target) => target };
    if (name.includes('db-rate-limit')) return dbRateLimit;
    if (name.includes('zod')) return require('zod');
    throw new Error(`Unexpected import; live access forbidden: ${name}`);
  }, { env: { get: () => 'fixture-placeholder' }, serve: (callback) => { handler = callback; } });
  return {
    state,
    async change(newRole = 'co-host', targetUserId = 'guest') {
      const response = await handler(new Request('https://fixture.invalid/video_change_role', {
        method: 'POST',
        headers: { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: ROOM_ID, targetUserId, newRole }),
      }));
      return response.json();
    },
  };
}

test('the role write goes through the locked SQL path and broadcasts once', async () => {
  const room = fixture({ ok: true, changed: true, oldRole: 'participant', newRole: 'co-host', replacedInviteIds: [] });
  const result = await room.change();
  assert.deepEqual(result, { ok: true, data: { changed: true, targetUserId: 'guest', role: 'co-host' } });
  const call = room.state.rpcs.find(([name]) => name === 'lynk_change_role_atomic');
  assert.deepEqual(call[1], { p_room_id: 9, p_actor_id: 'host', p_target_id: 'guest', p_new_role: 'co-host' });
  assert.equal(room.state.events.length, 1);
  assert.deepEqual(room.state.events[0].payload, { oldRole: 'participant', newRole: 'co-host' });
});

test('a second co-host is refused as a conflict with no broadcast', async () => {
  const room = fixture({ ok: false, reason: 'cohost_taken' });
  const result = await room.change();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'conflict');
  assert.match(result.error.message, /already has a co-host/);
  assert.equal(room.state.events.length, 0);
});

test('an unchanged role is reported without a broadcast', async () => {
  const room = fixture({ ok: true, changed: false, oldRole: 'participant', newRole: 'participant', replacedInviteIds: [] });
  const result = await room.change('participant');
  assert.equal(result.data.changed, false);
  assert.equal(room.state.events.length, 0);
});

test('refusals from SQL map to the existing error codes', async () => {
  for (const [reason, code] of [['not_host', 'forbidden'], ['target_is_host', 'forbidden'], ['room_ended', 'conflict'], ['target_not_active', 'not_found']]) {
    const result = await fixture({ ok: false, reason }).change();
    assert.equal(result.error.code, code, reason);
  }
});

test('role changes are rate limited through the shared table', async () => {
  const room = fixture({ ok: true, changed: true, oldRole: 'participant', newRole: 'co-host', replacedInviteIds: [] });
  for (let i = 0; i < 20; i += 1) assert.equal((await room.change()).ok, true);
  const limited = await room.change();
  assert.equal(limited.error.code, 'rate_limited');
  assert.equal(room.state.rpcs.filter(([name]) => name === 'lynk_change_role_atomic').length, 20);
});

test('a promotion refused by the event seat guard is a typed conflict with no broadcast', async () => {
  const room = fixture(null, { code: '23514', message: 'event_seats_sold: 49 tickets are sold or held, so this Sneaky Lynk has no seat for a co-host' });
  const result = await room.change();
  assert.deepEqual([result.ok, result.error.code, result.error.reason], [false, 'conflict', 'event_seats_sold']);
  assert.equal(room.state.events.length, 0);
  const other = await fixture(null, { code: '23514', message: 'some other check' }).change();
  assert.equal(other.error.code, 'internal_error', 'only the seat guard is mapped');
});
