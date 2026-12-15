// A paid event Lynk is sold as tickets, so the host's Sneaky Lynk plan must
// not cap it. These run the real modules against an in-memory query fixture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function load(file, modules = {}) {
  const source = ts.transpileModule(fs.readFileSync(`${__dirname}/${file}`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const resolve = (name) => modules[name] ?? assert.fail(`unexpected import ${name}`);
  new Function('exports', 'module', 'require', source)(mod.exports, mod, resolve);
  return mod.exports;
}
const entitlement = load('event-lynk-entitlement.ts');
// The "host is live" notice has its own tests (event-lynk-live-notice.test.cjs);
// here it only has to be asked for once the room has started.
const announced = [];
const { startEventLynk } = load('event-lynk-start.ts', {
  './event-lynk-entitlement.ts': entitlement,
  './event-lynk-live-notice.ts': { announceEventLynkLive: async (_db, eventId, actor) => { announced.push([eventId, actor]); } },
});
const { applyPaidEventLynkLimits } = entitlement;

// The rule itself (Sneaky Lynk event, ticketed, paid admission, charge-enabled
// organizer, open room, tickets + host seats) lives in
// apply_paid_event_lynk_limits and is exercised against real migrations in
// scripts/test-sneaky-lynk-event-seats.cjs. These tests cover the caller.
function fixture({ seats = 7, failure = null, startResult = { ok: true, started: true, admitted: 0 } } = {}) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'apply_paid_event_lynk_limits') {
        assert.deepEqual(args, { p_event_id: 9 });
        return failure ? { data: null, error: failure } : { data: seats, error: null };
      }
      return { data: startResult, error: null };
    },
  };
}
const event = { id: 9, lynk_room_id: 'room-9' };

test('starting a paid event Lynk applies the event limits before the start RPC reads the room', async () => {
  const db = fixture();
  const result = await startEventLynk(db, event, 'host');
  assert.deepEqual(result, { ok: true, started: true, admitted: 0 });
  assert.deepEqual(db.calls.map((c) => c.name), ['apply_paid_event_lynk_limits', 'start_event_lynk_atomic']);
  assert.deepEqual(announced, [[9, 'host']], 'the start that opened the room announces it');
});

test('a room on the host plan reports nothing applied', async () => {
  assert.deepEqual(await applyPaidEventLynkLimits(fixture({ seats: null }), event), { applied: false });
  assert.deepEqual(await applyPaidEventLynkLimits(fixture(), { id: 9, lynk_room_id: null }), { applied: false });
});

// The upper bound is lynk_room_seat_cap(), enforced by
// apply_paid_event_lynk_limits itself (scripts/test-sneaky-lynk-event-seats.cjs);
// the helper refuses only what can never be a room size.
test('applied seats are returned and checked', async () => {
  assert.deepEqual(await applyPaidEventLynkLimits(fixture({ seats: 50 }), event), { applied: true, seats: 50 });
  assert.deepEqual(await applyPaidEventLynkLimits(fixture({ seats: 12 }), event), { applied: true, seats: 12 });
  for (const seats of [0, -1, 7.5, '7']) {
    await assert.rejects(applyPaidEventLynkLimits(fixture({ seats }), event), /Invalid event admission inventory/);
  }
});

test('a failed limits write stops the start instead of opening a paid room at five seats', async () => {
  const db = fixture({ failure: new Error('offline') });
  await assert.rejects(startEventLynk(db, event, 'host'), /room limits/);
  assert.deepEqual(db.calls.map((c) => c.name), ['apply_paid_event_lynk_limits'], 'the room was not started');
});

test('a start refused before the window carries opensAt to the caller', async () => {
  const db = fixture({ startResult: { ok: false, reason: 'too_early', message: 'You can start this Lynk 15 minutes before its start time', opensAt: '2026-12-10T19:45:00+00:00' } });
  assert.deepEqual(await startEventLynk(db, event, 'host'), {
    ok: false, reason: 'too_early', message: 'You can start this Lynk 15 minutes before its start time',
    opensAt: '2026-12-10T19:45:00+00:00',
  });
});
