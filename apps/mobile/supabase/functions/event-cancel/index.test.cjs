const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const shared = {};
function loadShared(name) {
  const file = name.split('/').pop();
  if (!shared[file]) {
    const exports = shared[file] = {};
    new Function('exports', 'require', ts.transpileModule(fs.readFileSync(`${__dirname}/../_shared/${file}`, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText)(exports, loadShared);
  }
  return shared[file];
}
const MINUTE = 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

function harness(actor, membership, status = 'published', { event = {}, lifecycle = null, headers = {}, body = { eventId: 42 }, sessions = [], claimError = false, startedWhileClaiming = false } = {}) {
  let handler;
  const calls = [], refunds = [], claims = [];
  const db = { rpc: async (name, params) => {
    claims.push([name, params.p_event_id]);
    if (claimError) return { data: null, error: { message: 'unavailable' } };
    const { isHostNoShow, isHostNoShowRefundResumable } = loadShared('event-lynk-no-show.ts');
    const row = { status, ...event };
    const now = Date.now();
    if (isHostNoShowRefundResumable(row, now)) return { data: 'resumed', error: null };
    if (isHostNoShow(row, startedWhileClaiming ? 'live' : lifecycle?.state, now)) return { data: 'cancelled', error: null };
    return { data: 'not_no_show', error: null };
  }, from(table) {
    const call = { table, filters: [] }; calls.push(call);
    const q = {
      select() { return q; }, order() { return q; }, maybeSingle() { return q; },
      update(value) { call.update = value; return q; },
      insert(value) { call.insert = value; return q; },
      then(resolve) {
        let data = [];
        if (table === 'events' && !call.update) data = { id: 42, host_id: 'owner', status, title: 'Fixture', ...event };
        if (table === 'event_lynk_lifecycle') data = lifecycle;
        if (table === 'event_co_organizers') data = membership && call.filters.every(([key, value]) =>
          Array.isArray(value) ? value.includes(membership[key]) : membership[key] === value) ? membership : null;
        if (table === 'orders') data = [{ id: 'order-fixture', status: 'paid', charge_model:'destination_charge', stripe_payment_intent_id: 'pi_fixture', total_cents: 1000 }];
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    for (const op of ['eq', 'neq', 'in', 'is', 'ilike']) q[op] = (key, value) => { call.filters.push([key, value]); return q; };
    return q;
  }};
  const recovery={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(__dirname+'/../_shared/settlement-recovery.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:recovery,console,Date,Set,URLSearchParams,encodeURIComponent});
  const source = ts.transpileModule(fs.readFileSync(`${__dirname}/index.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: {}, console: { error() {}, warn() {} }, Response, URLSearchParams,
    fetch: async (url, options) => { refunds.push({ url, options }); return new Response(JSON.stringify({ id: 're_fixture' })); },
    Deno: { env: { get: () => 'fixture' }, serve: fn => { handler = fn; } },
    require: name => name.includes('supabase-js') ? { createClient: () => db }
      : name.includes('settlement-recovery') ? recovery
      : name.includes('rate-limit') ? { checkRateLimit: () => ({ allowed: true }) }
      : name.includes('send-resend') ? { broadcast: () => ({}), sendResendEmail: async () => {} }
      : name.includes('event-lynk-no-show') ? loadShared(name)
      : { verifySession: async () => { sessions.push(1); return actor; }, corsHeaders: () => ({}), optionsResponse: () => new Response(null, { status: 204 }) },
  });
  return { calls, refunds, sessions, claims, run: () => handler(new Request('https://fixture.invalid', {
    method: 'POST', headers, body: JSON.stringify(body),
  })) };
}

for (const status of ['published', 'cancelled']) test(`owner can ${status === 'cancelled' ? 'resume refunds' : 'cancel and refund'}`, async () => {
  const h = harness('owner', null, status);
  const response = await h.run(); const body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.ok, true); assert.equal(body.refundsIssued, 1);
  assert.equal(body.resumed, status === 'cancelled');
  assert.deepEqual(h.claims, [], 'voluntary cancellation does not require the no-show RPC');
  assert.equal(h.calls.some(c => c.table === 'events' && c.update), status !== 'cancelled');
  assert.equal(h.refunds.length, 1);
  assert.equal(h.refunds[0].options.headers['Idempotency-Key'], 'event-cancel-42-order-fixture');
});

for (const [label, membership] of [
  ...['admin', 'editor', 'scanner'].map(role => [role, { event_id: 42, user_id: 'staff', accepted: true, role }]),
  ['pending admin', { event_id: 42, user_id: 'staff', accepted: false, role: 'admin' }],
  ['removed or unrelated', null],
]) for (const status of ['published', 'cancelled']) test(`${label} cannot cancel or resume ${status} event`, async () => {
  const h = harness('staff', membership, status); const response = await h.run();
  assert.equal(response.status, 403);
  assert.equal(h.refunds.length, 0);
  assert.equal(h.calls.some(c => c.update || c.insert), false);
  assert.equal(h.calls.some(c => ['orders', 'tickets', 'event_waitlist'].includes(c.table)), false);
});

test('anonymous caller cannot read or cancel events', async () => {
  const h = harness(null, null); assert.equal((await h.run()).status, 401);
  assert.equal(h.calls.length, 0); assert.equal(h.refunds.length, 0);
});

// Host no-show: the lifecycle sweep, holding the cron secret, may cancel and
// refund a Sneaky Lynk event its host never started. Deno.env returns
// 'fixture' for every key in this harness, so that is the cron secret.
const sweep = { headers: { 'x-cron-secret': 'fixture' }, body: { eventId: 42, system: 'host_no_show' } };
const lynkEvent = (extra = {}) => ({ location_type: 'virtual', lynk_room_id: 'room-42', ticketing_enabled: true,
  start_date: ago(20 * MINUTE), ...extra });
const NO_SHOW = loadShared('event-lynk-no-show.ts').HOST_NO_SHOW_REASON;

test('a host no-show past the grace time is cancelled and refunded without any user session', async () => {
  const h = harness(null, null, 'published', { ...sweep, event: lynkEvent(), lifecycle: { state: 'scheduled' } });
  const response = await h.run(); const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual([body.ok, body.refundsIssued, body.resumed], [true, 1, false]);
  assert.equal(h.sessions.length, 0, 'the sweep path never consults a user session');
  assert.deepEqual(h.claims, [['claim_event_lynk_no_show_cancellation', 42]]);
  assert.equal(h.calls.some(c => c.table === 'events' && c.update), false, 'cron does not directly update the event');
  assert.match(h.refunds[0].options.body, /did\+not\+start/);
  assert.equal(h.refunds[0].options.headers['Idempotency-Key'], 'event-cancel-42-order-fixture');
});

test('an unavailable claim or an intervening host start never triggers a Stripe refund', async () => {
  for (const [options, expected] of [[{ claimError: true }, 500], [{ startedWhileClaiming: true }, 409]]) {
    const h = harness(null, null, 'published', { ...sweep, ...options, event: lynkEvent(), lifecycle: { state: 'scheduled' } });
    assert.equal((await h.run()).status, expected);
    assert.deepEqual(h.refunds, []);
    assert.equal(h.calls.some(c => c.update || c.insert), false);
  }
});

test('the sweep cannot supply its own reason or cancel anything that is not a proven no-show', async () => {
  const cases = [
    ['inside the grace time', lynkEvent({ start_date: ago(14 * MINUTE) }), { state: 'scheduled' }],
    ['not started yet', lynkEvent({ start_date: new Date(Date.now() + 60 * MINUTE).toISOString() }), { state: 'ready' }],
    ['host went live', lynkEvent(), { state: 'live' }],
    ['room ran and ended', lynkEvent(), { state: 'ended' }],
    ['no lifecycle row', lynkEvent(), null],
    ['in-person event with a companion Lynk', lynkEvent({ location_type: 'physical' }), { state: 'scheduled' }],
    ['event without a Lynk room', lynkEvent({ lynk_room_id: null }), { state: 'scheduled' }],
    ['ticketing off', lynkEvent({ ticketing_enabled: false }), { state: 'scheduled' }],
    ['unreadable start time', lynkEvent({ start_date: 'soon' }), { state: 'scheduled' }],
  ];
  for (const [label, event, lifecycle] of cases) {
    const h = harness(null, null, 'published', { ...sweep, event, lifecycle,
      body: { eventId: 42, system: 'host_no_show', reason: 'because I said so' } });
    const response = await h.run();
    assert.equal(response.status, 409, label);
    assert.equal(h.refunds.length, 0, label);
    assert.equal(h.calls.some(c => c.update || c.insert), false, label);
    assert.equal(h.calls.some(c => ['orders', 'tickets', 'event_waitlist'].includes(c.table)), false, label);
  }
});

test('a no-show refund run resumes, and only a no-show cancellation is resumable', async () => {
  const resumable = lynkEvent({ cancel_reason: NO_SHOW, cancelled_at: ago(10 * MINUTE) });
  const h = harness(null, null, 'cancelled', { ...sweep, event: resumable, lifecycle: { state: 'cancelled' } });
  const response = await h.run(); const body = await response.json();
  assert.deepEqual([response.status, body.resumed, body.refundsIssued], [200, true, 1]);
  assert.equal(h.calls.some(c => c.table === 'events' && c.update), false, 'no second transition');
  for (const [label, event] of [
    ['cancelled by its owner', lynkEvent({ cancel_reason: 'Venue flooded', cancelled_at: ago(10 * MINUTE) })],
    ['no-show cancelled long ago', lynkEvent({ cancel_reason: NO_SHOW, cancelled_at: ago(3 * 60 * MINUTE) })],
  ]) {
    const other = harness(null, null, 'cancelled', { ...sweep, event, lifecycle: { state: 'cancelled' } });
    assert.equal((await other.run()).status, 409, label);
    assert.equal(other.refunds.length, 0, label);
  }
});

test('the sweep path needs the exact cron secret and the no-show marker', async () => {
  const wrong = harness('owner', null, 'published', { headers: { 'x-cron-secret': 'guess' }, body: sweep.body, event: lynkEvent(), lifecycle: { state: 'scheduled' } });
  assert.equal((await wrong.run()).status, 401);
  assert.equal(wrong.calls.length, 0, 'a wrong secret is rejected even with a valid owner session');
  const unmarked = harness(null, null, 'published', { headers: sweep.headers, body: { eventId: 42 }, event: lynkEvent(), lifecycle: { state: 'scheduled' } });
  assert.equal((await unmarked.run()).status, 400);
  assert.equal(unmarked.refunds.length, 0);
  const user = harness('staff', null, 'published', { body: sweep.body, event: lynkEvent(), lifecycle: { state: 'scheduled' } });
  assert.equal((await user.run()).status, 403, 'a signed-in user cannot claim the system path');
  assert.equal(user.refunds.length, 0);
});
