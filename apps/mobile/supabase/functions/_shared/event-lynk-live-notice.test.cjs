// The "host is live" notice for a Sneaky Lynk event. These run the real start
// helper, notice module and their shared rules against an in-memory query
// fixture; the start RPC and the Expo push endpoint are the only stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { liveNoticeRecord } = require('./__fixtures__/event-lynk-live-notice-record.cjs');

// `failures` makes the first N uses of a table or RPC fail (Infinity: always),
// or `count` uses after the first `after`.
// `push` is the answer to each Expo request in turn; the last one repeats.
function harness({ tables: overrides = {}, failTables = [], failures: failureCounts = {}, push = 'ok', edgeRuntime, siteUrl } = {}) {
  const tables = {
    events: [{ id: 9, host_id: 'host-auth', title: 'Basement Set', status: 'active', ticketing_enabled: true,
      start_date: '2026-12-03T20:00:00Z', location_type: 'virtual', lynk_room_id: 'room-9' }],
    tickets: [
      ...['ann', 'bo', 'cy'].map((name, i) => ({ id: i + 1, event_id: 9, user_id: `${name}-auth`, status: 'active', category: 'admission' })),
      { id: 4, event_id: 9, user_id: 'ann-auth', status: 'active', category: 'admission' },
      { id: 5, event_id: 9, user_id: 'host-auth', status: 'active', category: 'admission' },
      { id: 6, event_id: 9, user_id: 'gone-auth', status: 'refunded', category: 'admission' },
      { id: 7, event_id: 9, user_id: 'coat-auth', status: 'active', category: 'coat_check' },
      { id: 8, event_id: 9, user_id: null, guest_email: 'guest@example.test', status: 'active', category: 'admission' },
      { id: 9, event_id: 10, user_id: 'other-auth', status: 'active', category: 'admission' },
    ],
    users: ['ann', 'bo', 'cy', 'host', 'gone', 'coat', 'other', 'cohost'].map((name, i) => ({ id: i + 1, auth_id: `${name}-auth` })),
    push_tokens: [{ user_id: 1, token: 'ann-phone' }, { user_id: 1, token: 'ann-watch' }, { user_id: 3, token: 'cy-phone' },
      { user_id: 4, token: 'host-phone' }, { user_id: 7, token: 'other-phone' }],
    notifications: [], ticket_types: [], organizer_accounts: [], video_rooms: [],
    ...overrides,
  };
  const queries = [];
  const errors = [];
  const pushes = [];
  const background = [];
  const waits = [];
  const failures = { ...Object.fromEntries(failTables.map((table) => [table, Infinity])), ...failureCounts };
  const skips = {};
  const fails = (name) => {
    const spec = failures[name];
    if (spec && typeof spec === 'object') {
      skips[name] = (skips[name] ?? 0) + 1;
      if (skips[name] <= spec.after || skips[name] > spec.after + spec.count) return false;
      return true;
    }
    if (!(spec > 0)) return false;
    failures[name] -= 1;
    return true;
  };
  const pushAnswers = [].concat(push);
  let live = false;
  let clock = Date.parse('2026-12-03T20:00:00Z');

  const record = liveNoticeRecord({ tables, isLive: () => live, now: () => clock });
  const notice = (eventId) => tables.event_lynk_live_notices.find((row) => row.event_id === eventId);
  const db = {
    async rpc(name, args) {
      // Paid room limits (apply_paid_event_lynk_limits) are tested against
      // real migrations in scripts/test-sneaky-lynk-event-seats.cjs.
      if (name === 'apply_paid_event_lynk_limits') return { data: null, error: null };
      if (name === 'start_event_lynk_atomic') {
        const started = !live;
        live = true;
        return { data: { ok: true, started, admitted: 0 }, error: null };
      }
      assert.ok(record[name], `unexpected rpc ${name}`);
      queries.push(`rpc:${name}`);
      if (fails(name)) return { data: null, error: { message: `${name} offline` } };
      return { data: record[name](args), error: null };
    },
    from(table) {
      const filters = [];
      let limit = Infinity;
      const run = () => {
        queries.push(table);
        if (fails(table)) return { data: null, error: { message: `${table} offline` } };
        return { data: tables[table].filter((row) => filters.every((f) => f(row))).slice(0, limit), error: null };
      };
      const q = {
        select: () => q,
        eq: (key, value) => { filters.push((row) => row[key] === value); return q; },
        in: (key, values) => { filters.push((row) => values.includes(row[key])); return q; },
        lt: (key, value) => { filters.push((row) => row[key] < Date.parse(value)); return q; },
        order: () => q,
        limit: (n) => { limit = n; return q; },
        insert: () => { throw new Error(`${table} is written through the notice record, not inserted directly`); },
        update: () => q,
        maybeSingle: async () => { const res = run(); return res.error ? res : { data: res.data[0] ?? null, error: null }; },
        then: (ok, fail) => Promise.resolve().then(run).then(ok, fail),
      };
      return q;
    },
  };
  const scope = {
    console: { log() {}, warn() {}, error: (...args) => errors.push(args.map(String).join(' ')) },
    fetch: async (url, init) => {
      assert.equal(url, 'https://exp.host/--/api/v2/push/send');
      assert.ok(init.signal, 'a push request cannot hang the attempt');
      const answer = pushAnswers.length > 1 ? pushAnswers.shift() : pushAnswers[0];
      if (answer === 'throws') throw new Error('network down');
      pushes.push({ answer, messages: JSON.parse(init.body) });
      return answer === 'ok' ? { ok: true, status: 200 } : { ok: false, status: answer === 'rejected' ? 503 : answer };
    },
    setTimeout: (resolve, ms) => { waits.push(ms); resolve(); },
    Deno: { env: { get: (key) => (key === 'PUBLIC_SITE_URL' ? siteUrl : undefined) } },
    globalThis: edgeRuntime ? { EdgeRuntime: { waitUntil: (work) => background.push(work) } } : {},
  };
  const modules = {};
  const load = (file) => {
    if (modules[file]) return modules[file];
    const exports = modules[file] = {};
    const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('exports', 'require', ...Object.keys(scope), source)(exports, (name) => load(path.basename(name)), ...Object.values(scope));
    return exports;
  };
  const { startEventLynk } = load('event-lynk-start.ts');
  const module = load('event-lynk-live-notice.ts');
  const accepted = () => pushes.filter((request) => request.answer === 'ok').flatMap((request) => request.messages);
  return {
    tables, queries, errors, background, waits, notice: module,
    get pushes() { return pushes.map((request) => request.messages); },
    start: (actor = 'host-auth') => startEventLynk(db, { id: 9, lynk_room_id: 'room-9' }, actor),
    // A direct attempt, as if the room had just been started.
    send: (actor = 'host-auth') => { live = true; return module.sendEventLynkLiveNotice(db, 9, actor); },
    resume: () => module.resumeEventLynkLiveNotice(db, 9),
    unfinished: () => module.unfinishedEventLynkLiveNotices(db, clock),
    settled: async () => { await Promise.all(background); },
    advance: (ms) => { clock += ms; },
    endRoom: () => { live = false; },
    record: () => notice(9),
    pushStates: () => Object.fromEntries(tables.event_lynk_live_notice_deliveries.map((row) => [row.recipient_id, row.push_state])),
    recipients: () => tables.notifications.map((row) => row.recipient_id).sort((a, b) => a - b),
    devices: () => accepted().map((message) => message.to).sort(),
    attempted: () => pushes.flatMap((request) => request.messages).map((message) => message.to).sort(),
  };
}
const TAGGED = /^\[event-lynk-live-notice\] event 9 /;

test('the first start tells each admission ticket holder exactly once, and never the host', async () => {
  const h = harness();
  assert.deepEqual(await h.start(), { ok: true, started: true, admitted: 0 });
  assert.deepEqual(h.recipients(), [1, 2, 3], 'ann once despite two tickets, bo, cy; not the host, a refund, an add-on, a guest or another event');
  assert.deepEqual(h.tables.notifications[0], {
    recipient_id: 1, actor_id: 4, type: 'event_broadcast', entity_type: 'event', entity_id: '9',
    entity_payload: { title: 'Basement Set', body: 'The host is live. Open the event to join.' },
  });
  assert.deepEqual(h.devices(), ['ann-phone', 'ann-watch', 'cy-phone']);
  assert.deepEqual(h.errors, []);
  assert.equal(h.record().state, 'sent');
  assert.deepEqual(h.pushStates(), { 1: 'sent', 2: 'no_device', 3: 'sent' });
});

test('the push opens the event page, not the room', async () => {
  const h = harness({ siteUrl: 'https://staging.example.test/' });
  await h.start();
  const message = h.pushes[0][0];
  assert.equal(message.title, 'Basement Set is live');
  assert.equal(message.body, 'The host just started. Open the event to join.');
  assert.deepEqual(
    { type: message.data.type, eventId: message.data.eventId, entityType: message.data.entityType, entityId: message.data.entityId, url: message.data.url },
    { type: 'event_broadcast', eventId: '9', entityType: 'event', entityId: '9', url: 'https://staging.example.test/e/9' },
  );
  assert.ok(!JSON.stringify(h.pushes).includes('room-9'), 'the room id is never sent to a device');
  const fallback = harness();
  await fallback.start();
  assert.equal(fallback.pushes[0][0].data.url, 'https://dvntapp.live/e/9');
});

test('a repeated start sends nothing', async () => {
  const h = harness();
  await h.start();
  const queriesAfterFirst = h.queries.length;
  assert.deepEqual(await h.start(), { ok: true, started: false, admitted: 0 });
  assert.deepEqual(await h.start('cohost-auth'), { ok: true, started: false, admitted: 0 });
  assert.equal(h.tables.notifications.length, 3);
  assert.equal(h.pushes.length, 1);
  assert.deepEqual(h.queries.slice(queriesAfterFirst).filter((query) => ['tickets', 'users', 'notifications', 'push_tokens'].includes(query) || query.startsWith('rpc:')), [],
    'no ticket, user, notification, token or notice-record query on a repeat');
});

test('an event that is not a Sneaky Lynk event sends nothing', async () => {
  const base = { id: 9, host_id: 'host-auth', title: 'Rooftop', status: 'active', ticketing_enabled: true, lynk_room_id: 'room-9' };
  for (const event of [{ ...base, location_type: 'physical' }, { ...base, location_type: null },
    { ...base, location_type: 'virtual', lynk_room_id: null }, { ...base, location_type: 'virtual', status: 'cancelled' }]) {
    const h = harness({ tables: { events: [event] } });
    assert.equal((await h.start()).started, true);
    assert.deepEqual(h.tables.notifications, []);
    assert.deepEqual(h.pushes, []);
    assert.ok(!h.queries.includes('tickets'), 'tickets are not even read');
    assert.equal(h.record(), undefined, 'and no notice is recorded for it');
  }
});

test('a delivery failure is logged with its event and does not fail the start', async () => {
  for (const failTables of [['tickets'], ['users'], ['deliver_event_lynk_live_in_app'], ['push_tokens'],
    ['begin_event_lynk_live_notice'], ['claim_event_lynk_live_pushes'], ['settle_event_lynk_live_notice']]) {
    const h = harness({ failTables });
    assert.deepEqual(await h.start(), { ok: true, started: true, admitted: 0 }, failTables[0]);
    assert.ok(h.errors.length >= 1, failTables[0]);
    for (const line of h.errors) assert.match(line, TAGGED);
  }
  for (const push of ['throws', 'rejected', 502]) {
    const h = harness({ push });
    assert.deepEqual(await h.start(), { ok: true, started: true, admitted: 0 }, push);
    assert.match(h.errors[0], /\[event-lynk-live-notice\] event 9 push to 3 device\(s\) failed/);
    assert.deepEqual(h.recipients(), [1, 2, 3], 'the in-app notice does not depend on the push');
  }
});

test('one channel failing does not silence the other', async () => {
  const noFeed = harness({ failTables: ['deliver_event_lynk_live_in_app'] });
  assert.deepEqual(await noFeed.send(), { notified: 0, pushed: 3, state: 'sending' });
  const noTokens = harness({ failTables: ['push_tokens'] });
  assert.deepEqual(await noTokens.send(), { notified: 3, pushed: 0, state: 'sending' });
});

test('a co-host who starts the room is left out along with the owner, and is the notice sender', async () => {
  const h = harness();
  h.tables.tickets.push({ id: 20, event_id: 9, user_id: 'cohost-auth', status: 'active', category: 'admission' });
  await h.start('cohost-auth');
  assert.deepEqual(h.recipients(), [1, 2, 3]);
  assert.ok(h.tables.notifications.every((row) => row.actor_id === 8));
});

test('recipients are read in a fixed number of queries, whatever the ticket count', async () => {
  const holders = Array.from({ length: 49 }, (_, i) => `guest-${i}-auth`);
  const h = harness({ tables: {
    tickets: holders.map((user_id, i) => ({ id: i + 1, event_id: 9, user_id, status: 'active', category: 'admission' })),
    users: [{ id: 1000, auth_id: 'host-auth' }, ...holders.map((auth_id, i) => ({ id: i + 1, auth_id }))],
    push_tokens: holders.map((_, i) => ({ user_id: i + 1, token: `device-${i}` })),
  } });
  assert.deepEqual(await h.send(), { notified: 49, pushed: 49, state: 'sent' });
  assert.deepEqual(h.queries, ['rpc:begin_event_lynk_live_notice', 'events', 'tickets', 'users',
    'rpc:deliver_event_lynk_live_in_app', 'rpc:claim_event_lynk_live_pushes', 'push_tokens',
    'rpc:complete_event_lynk_live_pushes', 'rpc:settle_event_lynk_live_notice']);
  assert.equal(h.pushes.length, 1);
});

test('a ticket list far beyond a room degrades to a capped, chunked send', async () => {
  const holders = Array.from({ length: 700 }, (_, i) => `guest-${i}-auth`);
  const h = harness({ tables: {
    tickets: holders.map((user_id, i) => ({ id: i + 1, event_id: 9, user_id, status: 'active', category: 'admission' })),
    users: holders.map((auth_id, i) => ({ id: i + 1, auth_id })),
    push_tokens: holders.map((_, i) => ({ user_id: i + 1, token: `device-${i}` })),
  } });
  const cap = h.notice.LIVE_NOTICE_MAX_TICKETS;
  assert.deepEqual(await h.send(), { notified: cap, pushed: cap, state: 'sent' });
  assert.ok(h.pushes.every((batch) => batch.length <= 100), 'Expo accepts at most 100 messages a request');
  assert.ok(h.queries.length <= 16, `bounded query count, got ${h.queries.length}`);
  assert.match(h.errors[0], /more than 500 admission tickets/);
});

test('on the edge runtime the notice runs after the response instead of delaying the start', async () => {
  const h = harness({ edgeRuntime: true });
  assert.equal((await h.start()).started, true);
  assert.equal(h.background.length, 1, 'handed to EdgeRuntime.waitUntil');
  await h.settled();
  assert.deepEqual(h.recipients(), [1, 2, 3]);
  assert.deepEqual(h.waits, [], 'a notice that went out is not attempted again');
  const failing = harness({ edgeRuntime: true, failTables: ['tickets'] });
  await failing.start();
  await assert.doesNotReject(failing.settled());
  assert.ok(failing.errors.length >= 1);
});

test('off the edge runtime the start waits for one attempt only and leaves the rest to the sweep', async () => {
  const h = harness({ failTables: ['tickets'] });
  await h.start();
  assert.deepEqual(h.waits, []);
  assert.deepEqual({ state: h.record().state, attempts: h.record().attempts }, { state: 'sending', attempts: 1 });
});

test('a transient failure is retried in the background with backoff until the notice is out', async () => {
  for (const flaky of ['begin_event_lynk_live_notice', 'events', 'tickets', 'users', 'deliver_event_lynk_live_in_app',
    'claim_event_lynk_live_pushes', 'push_tokens', 'settle_event_lynk_live_notice']) {
    // The paid-limits step is one RPC now, so the notice makes the first events read.
    const h = harness({ edgeRuntime: true, failures: { [flaky]: 2 } });
    await h.start();
    await h.settled();
    assert.deepEqual(h.waits, [2000, 6000], flaky);
    assert.deepEqual(h.recipients(), [1, 2, 3], `${flaky}: each holder has exactly one in-app notice`);
    assert.deepEqual(h.devices(), ['ann-phone', 'ann-watch', 'cy-phone'], `${flaky}: each device has exactly one push`);
    assert.equal(h.record().state, 'sent', flaky);
    for (const line of h.errors) assert.match(line, TAGGED);
  }
});

test('the background stops after three attempts and the failure stays on record', async () => {
  const h = harness({ edgeRuntime: true, failTables: ['tickets'] });
  await h.start();
  await h.settled();
  assert.deepEqual(h.waits, [2000, 6000]);
  assert.deepEqual(h.recipients(), []);
  assert.deepEqual(
    { state: h.record().state, attempts: h.record().attempts, last_error: h.record().last_error },
    { state: 'sending', attempts: 3, last_error: "Could not read the event's tickets" },
  );
  assert.equal(h.errors.filter((line) => /notice incomplete, attempt \d: 0 in-app, 0 push; the ticket holders could not be resolved \(Could not read the event's tickets\)/.test(line)).length, 3);
});

test('a push Expo refused is retried; the in-app notice written beside it is not written again', async () => {
  for (const refusal of ['rejected', 429, 400]) {
    const h = harness({ edgeRuntime: true, push: [refusal, 'ok'] });
    await h.start();
    await h.settled();
    assert.deepEqual(h.waits, [2000], refusal);
    assert.deepEqual(h.recipients(), [1, 2, 3], refusal);
    assert.deepEqual(h.devices(), ['ann-phone', 'ann-watch', 'cy-phone'], refusal);
    assert.equal(h.pushes.length, 2);
    assert.deepEqual(h.pushStates(), { 1: 'sent', 2: 'no_device', 3: 'sent' });
    assert.equal(h.record().state, 'sent');
  }
});

test('a push with an unknown outcome is never sent again', async () => {
  for (const push of ['throws', 502, 500, 504]) {
    const h = harness({ edgeRuntime: true, push });
    await h.start();
    await h.settled();
    assert.deepEqual(h.waits, [], `${push}: no second attempt`);
    assert.ok(h.attempted().length <= 3, `${push}: no device is tried twice`);
    assert.deepEqual(h.pushStates(), { 1: 'unconfirmed', 2: 'no_device', 3: 'unconfirmed' });
    assert.deepEqual(h.recipients(), [1, 2, 3]);
    assert.equal(h.record().state, 'sent');
    assert.equal(h.record().last_error, 'push unconfirmed');
    assert.ok(h.errors.some((line) => /2 holder\(s\) have an unconfirmed push that is not retried/.test(line)));
    assert.deepEqual(await h.resume(), { notified: 0, pushed: 0, state: 'sent' });
    assert.ok(h.attempted().length <= 3);
  }
});

test('an in-app failure is retried without pushing a second time', async () => {
  const h = harness({ edgeRuntime: true, failures: { deliver_event_lynk_live_in_app: 1 } });
  await h.start();
  await h.settled();
  assert.deepEqual(h.waits, [2000]);
  assert.deepEqual(h.recipients(), [1, 2, 3]);
  assert.equal(h.pushes.length, 1, 'the push went out on the first attempt and only then');
  assert.deepEqual(h.devices(), ['ann-phone', 'ann-watch', 'cy-phone']);
});

test('a push whose outcome could not be recorded is not sent again', async () => {
  const h = harness({ edgeRuntime: true, failures: { complete_event_lynk_live_pushes: 1 } });
  await h.start();
  await h.settled();
  assert.deepEqual(h.devices(), ['ann-phone', 'ann-watch', 'cy-phone']);
  assert.equal(h.pushes.length, 1);
  assert.equal(h.record().state, 'sent');
  assert.ok(h.errors.some((line) => /push outcome "no_device" for 1 holder\(s\) not recorded/.test(line)));
});

test('a holder whose devices span batches that fared differently is not pushed again', async () => {
  const h = harness({ edgeRuntime: true, push: ['ok', 'rejected', 'ok'], tables: {
    push_tokens: Array.from({ length: 101 }, (_, i) => ({ user_id: 1, token: `ann-device-${i}` })),
  } });
  await h.start();
  await h.settled();
  assert.equal(h.pushes.length, 2, 'one hundred and one devices, two requests, no third');
  assert.equal(new Set(h.attempted()).size, h.attempted().length);
  assert.deepEqual(h.pushStates(), { 1: 'unconfirmed', 2: 'no_device', 3: 'no_device' });
});

test('the sweep finishes a notice the start could not, telling nobody twice', async () => {
  const h = harness({ edgeRuntime: true, failures: { push_tokens: 3 } });
  await h.start();
  await h.settled();
  assert.deepEqual(h.recipients(), [1, 2, 3]);
  assert.deepEqual(h.devices(), []);
  assert.deepEqual(await h.unfinished(), [], 'left alone while the start may still be retrying it');
  h.advance(h.notice.LIVE_NOTICE_RESUME_AFTER_MS + 1);
  assert.deepEqual(await h.unfinished(), [9]);
  assert.deepEqual(await h.resume(), { notified: 0, pushed: 3, state: 'sent' });
  assert.deepEqual(h.recipients(), [1, 2, 3]);
  assert.deepEqual(h.devices(), ['ann-phone', 'ann-watch', 'cy-phone']);
  assert.deepEqual(h.tables.notifications.map((row) => row.actor_id), [4, 4, 4], 'still sent in the name of whoever started the room');
  h.advance(h.notice.LIVE_NOTICE_RESUME_AFTER_MS + 1);
  assert.deepEqual(await h.unfinished(), []);
  assert.deepEqual(await h.resume(), { notified: 0, pushed: 0, state: 'sent' });
  assert.equal(h.pushes.length, 1);
});

test('two attempts at once still tell each holder once', async () => {
  const h = harness();
  const results = await Promise.all([h.send(), h.send(), h.resume()]);
  assert.equal(results.reduce((sum, result) => sum + result.notified, 0), 3);
  assert.equal(results.reduce((sum, result) => sum + result.pushed, 0), 3);
  assert.deepEqual(h.recipients(), [1, 2, 3]);
  assert.deepEqual(h.attempted(), ['ann-phone', 'ann-watch', 'cy-phone']);
});

test('between attempts a refunded holder drops out and a new one is included', async () => {
  const h = harness({ failures: { deliver_event_lynk_live_in_app: 1, push_tokens: 1 } });
  await h.send();
  assert.deepEqual(h.recipients(), []);
  h.tables.tickets.find((ticket) => ticket.user_id === 'bo-auth').status = 'refunded';
  h.tables.tickets.push({ id: 30, event_id: 9, user_id: 'other-auth', status: 'active', category: 'admission' });
  assert.deepEqual(await h.resume(), { notified: 3, pushed: 4, state: 'sent' });
  assert.deepEqual(h.recipients(), [1, 3, 7]);
  assert.deepEqual(h.devices(), ['ann-phone', 'ann-watch', 'cy-phone', 'other-phone']);
});

test('only a start can begin a notice; a resume with nothing on record does nothing', async () => {
  const h = harness();
  assert.deepEqual(await h.resume(), { notified: 0, pushed: 0, state: 'not_applicable' });
  assert.equal(h.record(), undefined);
  assert.deepEqual(h.queries, ['rpc:begin_event_lynk_live_notice']);
});

test('a notice is given up, on record and in the log, once it has had its attempts', async () => {
  const h = harness({ failTables: ['push_tokens'] });
  const max = h.notice.LIVE_NOTICE_MAX_ATTEMPTS;
  await h.send();
  for (let attempt = 2; attempt <= max; attempt++) assert.equal((await h.resume()).state, 'sending');
  const queries = h.queries.length;
  assert.deepEqual(await h.resume(), { notified: 0, pushed: 0, state: 'failed' });
  assert.deepEqual(h.queries.slice(queries), ['rpc:begin_event_lynk_live_notice'], 'giving up reads and sends nothing');
  assert.match(h.errors.at(-1), /event 9 notice given up after 6 attempt\(s\): attempts_exhausted: push token read failed/);
  assert.deepEqual({ state: h.record().state, attempts: h.record().attempts }, { state: 'failed', attempts: max });
  assert.deepEqual(h.recipients(), [1, 2, 3], 'what was delivered stays delivered, once');
  assert.deepEqual(await h.resume(), { notified: 0, pushed: 0, state: 'failed' });
});

test('a notice is given up when it is stale or the room is no longer live', async () => {
  const stale = harness({ failures: { tickets: 1 } });
  await stale.send();
  stale.advance(stale.notice.LIVE_NOTICE_WINDOW_SECONDS * 1000 + 1);
  assert.equal((await stale.resume()).state, 'failed');
  assert.match(stale.errors.at(-1), /given up after 1 attempt\(s\): window_expired/);
  assert.deepEqual(stale.recipients(), []);

  const ended = harness({ failures: { tickets: 1 } });
  await ended.send();
  ended.endRoom();
  assert.equal((await ended.resume()).state, 'failed');
  assert.match(ended.errors.at(-1), /room_no_longer_live/);
  assert.deepEqual(ended.recipients(), []);
  assert.deepEqual(ended.pushes, []);

  const cancelled = harness({ failures: { tickets: 1 } });
  await cancelled.send();
  cancelled.tables.events[0].status = 'cancelled';
  assert.equal((await cancelled.resume()).state, 'failed');
  assert.deepEqual(cancelled.recipients(), []);
});
