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
const entitlement = load('event-lynk-entitlement.ts', { './event-access.ts': load('event-access.ts') });
// The "host is live" notice has its own tests (event-lynk-live-notice.test.cjs);
// here it only has to be asked for once the room has started.
const announced = [];
const { startEventLynk } = load('event-lynk-start.ts', {
  './event-lynk-entitlement.ts': entitlement,
  './event-lynk-live-notice.ts': { announceEventLynkLive: async (_db, eventId, actor) => { announced.push([eventId, actor]); } },
});
const { paidEventLynkSeats, applyPaidEventLynkLimits, EVENT_LYNK_MAX_SEATS } = entitlement;

const organizer = { stripe_account_id: 'acct_fixture', charges_enabled: true };
const lynkEvent = { ticketing_enabled: true, location_type: 'virtual', lynk_room_id: 'room-9' };
const paid = (quantity, price = 1500) => ({ category: 'admission', price_cents: price, quantity_total: quantity, is_active: true });

test('a paid event seats its ticket inventory plus the host, whatever the host plan', () => {
  assert.equal(paidEventLynkSeats(lynkEvent, [paid(6)], organizer), 7);
  assert.equal(paidEventLynkSeats(lynkEvent, [paid(10), paid(20, 4000)], organizer), 31);
});

test('seats never exceed what one room can hold', () => {
  assert.equal(paidEventLynkSeats(lynkEvent, [paid(200)], organizer), EVENT_LYNK_MAX_SEATS);
  assert.equal(paidEventLynkSeats(lynkEvent, [paid(null)], organizer), EVENT_LYNK_MAX_SEATS);
  assert.equal(paidEventLynkSeats(lynkEvent, [paid(40), paid(0)], organizer), EVENT_LYNK_MAX_SEATS);
});

test('the host plan still applies unless guests actually pay through an onboarded organizer', () => {
  const cases = [
    [{ ...lynkEvent, ticketing_enabled: false }, [paid(6)], organizer, 'ticketing off'],
    [{ ...lynkEvent, location_type: 'physical' }, [paid(6)], organizer, 'in-person event with a companion Lynk'],
    [{ ticketing_enabled: true, lynk_room_id: 'room-9' }, [paid(6)], organizer, 'no location type'],
    [{ ...lynkEvent, lynk_room_id: null }, [paid(6)], organizer, 'virtual event without a Lynk room'],
    [lynkEvent, [paid(6, 0)], organizer, 'free tickets only'],
    [lynkEvent, [], organizer, 'no tiers'],
    [lynkEvent, [{ ...paid(6), category: 'coat_check' }], organizer, 'only an add-on is priced'],
    [lynkEvent, [{ ...paid(6), is_active: false }], organizer, 'paid tier switched off'],
    [lynkEvent, [paid(6)], null, 'no organizer account'],
    [lynkEvent, [paid(6)], { stripe_account_id: 'acct_fixture', charges_enabled: false }, 'onboarding unfinished'],
    [lynkEvent, [paid(6)], { stripe_account_id: null, charges_enabled: true }, 'no connected account'],
  ];
  for (const [event, tiers, account, label] of cases) {
    assert.equal(paidEventLynkSeats(event, tiers, account), null, label);
  }
});

test('free tiers beside a paid one count toward seats; add-ons do not', () => {
  const tiers = [paid(4), paid(3, 0), { ...paid(100), category: 'product' }];
  assert.equal(paidEventLynkSeats(lynkEvent, tiers, organizer), 8);
});

function fixture(tables, failures = {}) {
  const writes = [];
  const calls = [];
  const db = {
    writes, calls,
    from(table) {
      const filters = [];
      let patch = null;
      const rows = () => (tables[table] || []).filter((row) => filters.every(([key, value]) => row[key] === value));
      const query = {
        select: () => query,
        update(values) { patch = values; return query; },
        eq(key, value) { filters.push([key, value]); return query; },
        maybeSingle: async () => failures[table] ? { data: null, error: failures[table] } : { data: rows()[0] ?? null, error: null },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            if (failures[table]) return { data: null, error: failures[table] };
            if (patch) { for (const row of rows()) Object.assign(row, patch); writes.push({ table, patch, filters }); return { data: null, error: null }; }
            return { data: rows(), error: null };
          }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name, args) {
      calls.push({ name, args, room: { ...tables.video_rooms[0] } });
      return { data: { ok: true, started: true, admitted: 0 }, error: null };
    },
  };
  return db;
}
const world = (overrides = {}) => ({
  events: [{ id: 9, host_id: 'host', ticketing_enabled: true, location_type: 'virtual', lynk_room_id: 'room-9' }],
  ticket_types: [{ event_id: 9, ...paid(6) }],
  organizer_accounts: [{ host_id: 'host', ...organizer }],
  video_rooms: [{ uuid: 'room-9', status: 'open', max_participants: 5, ends_at: '2026-12-02T18:05:00Z' }],
  ...overrides,
});
const event = { id: 9, lynk_room_id: 'room-9' };

test('starting a paid event Lynk lifts the free plan to seven seats and no time limit before the room is read', async () => {
  const tables = world();
  const db = fixture(tables);
  const result = await startEventLynk(db, event, 'host');
  assert.deepEqual(result, { ok: true, started: true, admitted: 0 });
  assert.deepEqual(tables.video_rooms[0], { uuid: 'room-9', status: 'open', max_participants: 7, ends_at: null });
  assert.equal(db.calls[0].name, 'start_event_lynk_atomic');
  assert.deepEqual([db.calls[0].room.max_participants, db.calls[0].room.ends_at], [7, null], 'the start RPC sees the event limits');
  assert.deepEqual(announced, [[9, 'host']], 'the start that opened the room announces it');
});

test('a free event Lynk keeps the host plan limits', async () => {
  const tables = world({ ticket_types: [{ event_id: 9, ...paid(6, 0) }] });
  const db = fixture(tables);
  await startEventLynk(db, event, 'host');
  assert.equal(db.writes.length, 0);
  assert.deepEqual([tables.video_rooms[0].max_participants, tables.video_rooms[0].ends_at], [5, '2026-12-02T18:05:00Z']);
});

test('an in-person paid event with a companion Lynk keeps the host plan limits', async () => {
  const tables = world({ events: [{ id: 9, host_id: 'host', ticketing_enabled: true, location_type: 'physical', lynk_room_id: 'room-9' }] });
  const db = fixture(tables);
  await startEventLynk(db, event, 'host');
  assert.equal(db.writes.length, 0);
  assert.deepEqual([tables.video_rooms[0].max_participants, tables.video_rooms[0].ends_at], [5, '2026-12-02T18:05:00Z']);
});

test('only this event and its open room are touched', async () => {
  const tables = world({
    ticket_types: [{ event_id: 9, ...paid(6) }, { event_id: 10, ...paid(40) }],
    video_rooms: [
      { uuid: 'room-9', status: 'open', max_participants: 5, ends_at: 'x' },
      { uuid: 'room-10', status: 'open', max_participants: 5, ends_at: 'y' },
    ],
  });
  assert.deepEqual(await applyPaidEventLynkLimits(fixture(tables), event), { applied: true, seats: 7 });
  assert.deepEqual(tables.video_rooms[1], { uuid: 'room-10', status: 'open', max_participants: 5, ends_at: 'y' });
  const ended = world({ video_rooms: [{ uuid: 'room-9', status: 'ended', max_participants: 5, ends_at: 'x' }] });
  await applyPaidEventLynkLimits(fixture(ended), event);
  assert.equal(ended.video_rooms[0].max_participants, 5, 'an ended room is not rewritten');
});

test('a failed ticketing read stops the start instead of opening a paid room at five seats', async () => {
  for (const table of ['events', 'ticket_types', 'organizer_accounts', 'video_rooms']) {
    const db = fixture(world(), { [table]: new Error('offline') });
    await assert.rejects(startEventLynk(db, event, 'host'), `${table} failure`);
    assert.equal(db.calls.length, 0, `${table}: the room was not started`);
  }
});
