// The "host is live" notice for a Sneaky Lynk event. These run the real start
// helper, notice module and their shared rules against an in-memory query
// fixture; the start RPC and the Expo push endpoint are the only stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function harness({ tables: overrides = {}, failTables = [], push = 'ok', edgeRuntime, siteUrl } = {}) {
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
  let live = false;
  const db = {
    async rpc(name) {
      assert.equal(name, 'start_event_lynk_atomic');
      const started = !live;
      live = true;
      return { data: { ok: true, started, admitted: 0 }, error: null };
    },
    from(table) {
      const filters = [];
      let limit = Infinity;
      let inserted = null;
      const run = () => {
        queries.push(table);
        if (failTables.includes(table)) return { data: null, error: { message: `${table} offline` } };
        if (inserted) { tables[table].push(...inserted); return { data: null, error: null }; }
        return { data: tables[table].filter((row) => filters.every((f) => f(row))).slice(0, limit), error: null };
      };
      const q = {
        select: () => q,
        eq: (key, value) => { filters.push((row) => row[key] === value); return q; },
        in: (key, values) => { filters.push((row) => values.includes(row[key])); return q; },
        limit: (n) => { limit = n; return q; },
        insert: (rows) => { inserted = rows; return q; },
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
      if (push === 'throws') throw new Error('network down');
      pushes.push(JSON.parse(init.body));
      return push === 'rejected' ? { ok: false, status: 503 } : { ok: true, status: 200 };
    },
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
  return {
    tables, queries, errors, pushes, background, notice: load('event-lynk-live-notice.ts'),
    start: (actor = 'host-auth') => startEventLynk(db, { id: 9, lynk_room_id: 'room-9' }, actor),
    send: (actor = 'host-auth') => load('event-lynk-live-notice.ts').sendEventLynkLiveNotice(db, 9, actor),
    recipients: () => tables.notifications.map((row) => row.recipient_id).sort((a, b) => a - b),
    devices: () => pushes.flat().map((message) => message.to).sort(),
  };
}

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
});

test('the push opens the event page, not the room', async () => {
  const h = harness({ siteUrl: 'https://staging.example.test/' });
  await h.start();
  const message = h.pushes[0][0];
  assert.equal(message.title, 'Basement Set is live');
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
  assert.deepEqual(h.queries.slice(queriesAfterFirst).filter((table) => ['tickets', 'users', 'notifications', 'push_tokens'].includes(table)), [],
    'no ticket, user, notification or token query on a repeat');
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
  }
});

test('a delivery failure is logged with its event and does not fail the start', async () => {
  for (const failTables of [['tickets'], ['users'], ['notifications'], ['push_tokens']]) {
    const h = harness({ failTables });
    assert.deepEqual(await h.start(), { ok: true, started: true, admitted: 0 }, failTables[0]);
    assert.equal(h.errors.length, 1, failTables[0]);
    assert.match(h.errors[0], /\[event-lynk-live-notice\] event 9 /);
  }
  for (const push of ['throws', 'rejected']) {
    const h = harness({ push });
    assert.deepEqual(await h.start(), { ok: true, started: true, admitted: 0 }, push);
    assert.match(h.errors[0], /\[event-lynk-live-notice\] event 9 push to 3 device\(s\) failed/);
    assert.deepEqual(h.recipients(), [1, 2, 3], 'the in-app notice does not depend on the push');
  }
});

test('one channel failing does not silence the other', async () => {
  const noFeed = harness({ failTables: ['notifications'] });
  assert.deepEqual(await noFeed.send(), { notified: 0, pushed: 3 });
  const noTokens = harness({ failTables: ['push_tokens'] });
  assert.deepEqual(await noTokens.send(), { notified: 3, pushed: 0 });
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
  assert.deepEqual(await h.send(), { notified: 49, pushed: 49 });
  assert.deepEqual(h.queries, ['events', 'tickets', 'users', 'notifications', 'push_tokens']);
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
  assert.deepEqual(await h.send(), { notified: cap, pushed: cap });
  assert.ok(h.pushes.every((batch) => batch.length <= 100), 'Expo accepts at most 100 messages a request');
  assert.ok(h.queries.length <= 12, `bounded query count, got ${h.queries.length}`);
  assert.match(h.errors[0], /more than 500 admission tickets/);
});

test('on the edge runtime the notice runs after the response instead of delaying the start', async () => {
  const h = harness({ edgeRuntime: true });
  assert.equal((await h.start()).started, true);
  assert.equal(h.background.length, 1, 'handed to EdgeRuntime.waitUntil');
  await Promise.all(h.background);
  assert.deepEqual(h.recipients(), [1, 2, 3]);
  const failing = harness({ edgeRuntime: true, failTables: ['tickets'] });
  await failing.start();
  await assert.doesNotReject(Promise.all(failing.background));
  assert.equal(failing.errors.length, 1);
});
