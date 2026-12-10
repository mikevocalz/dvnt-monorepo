const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { liveNoticeRecord } = require('../_shared/__fixtures__/event-lynk-live-notice-record.cjs');

// Same loader shape as event-lynk-invite/index.test.cjs, except the two
// _shared modules that decide access are the real ones, transpiled the same
// way, so these tests exercise the production host and admission rules.
const SHARED = path.join(__dirname, '../_shared');
function transpile(file, source) {
  return ts.transpileModule(source ?? fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
// Push requests the shared modules make. Nothing here reaches the network.
const pushRequests = [];
function loadShared(name) {
  const exports = {};
  vm.runInNewContext(transpile(path.join(SHARED, name)), {
    require: (name) => loadShared(path.basename(name)),
    exports, Date, Promise, Number, String, Error, Math, AbortSignal, console: { log() {}, warn() {}, error() {} },
    fetch: async (url, init) => { pushRequests.push({ url, messages: JSON.parse(init.body) }); return { ok: true, status: 200 }; },
  });
  return exports;
}

const HOUR = 60 * 60 * 1000;

// In-memory PostgREST stand-in: eq / in / is / gte / limit filters, update
// and upsert that write back. Atomic start is a synthetic RPC boundary here;
// test-event-lynk-terminal-start.cjs executes the real SQL separately.
function harness({ actor = 'host-auth', failTables = [], event = {}, room = {}, coOrganizers = [], admission = { state: 'allowed' }, standing = { state: 'allowed' }, handlerSource } = {}) {
  let handler;
  const tables = {
    events: [{
      id: 9, host_id: 'host-auth', visibility: 'private', status: 'active', ticketing_enabled: true,
      start_date: new Date(Date.now() + 2 * HOUR).toISOString(),
      end_date: new Date(Date.now() + 5 * HOUR).toISOString(),
      lynk_room_id: 'room-uuid', title: 'Basement Set', ...event,
    }],
    event_co_organizers: coOrganizers,
    tickets: ['ann', 'bo', 'cy', 'late'].map((u) => ({ event_id: 9, user_id: `${u}-auth`, status: 'active', category: 'admission' })),
    event_invites: [],
    event_lynk_lifecycle: [],
    event_lynk_waiting: [],
    video_rooms: [{ uuid: 'room-uuid', status: 'open', ...room }],
    video_room_members: [],
    users: [
      { id: 1, auth_id: 'ann-auth', username: 'ann', first_name: 'Ann', last_name: 'Lee', avatar: { url: 'a.png' } },
      { id: 2, auth_id: 'bo-auth', username: 'bo', first_name: null, last_name: null, avatar: null },
      { id: 3, auth_id: 'cy-auth', username: 'cy' },
      { id: 4, auth_id: 'late-auth', username: 'late' },
      { id: 5, auth_id: 'host-auth', username: 'host' },
    ],
    push_tokens: [{ user_id: 1, token: 'ann-phone' }, { user_id: 5, token: 'host-phone' }],
    notifications: [],
  };
  pushRequests.length = 0;
  const writes = [];
  const noticeRecord = liveNoticeRecord({ tables,
    isLive: (eventId) => tables.event_lynk_lifecycle.some((row) => row.event_id === eventId && row.state === 'live') });
  const client = {
    rpc: async (name, args) => {
      if (name === 'issue_rsvp_ticket') {
        // SQL issuance is simulated; both HTTP handlers and shared access gates
        // below are production code. The SQL owns $0 order + ticket atomicity.
        const existing = tables.tickets.find((r) => r.event_id === args.p_event_id && r.user_id === args.p_user_auth_id && r.status === 'active');
        if (!existing) tables.tickets.push({ event_id: args.p_event_id, user_id: args.p_user_auth_id, status: 'active', category: 'admission' });
        writes.push({ table: 'tickets', kind: 'rpc', value: args });
        return { data: { id: 'rsvp-ticket', already_existed: !!existing }, error: null };
      }
      // The notice record (20261203110000) is simulated like the start: its
      // SQL runs in scripts/test-event-lynk-live-notice-delivery.cjs.
      if (noticeRecord[name]) {
        if (failTables.includes(name)) return { data: null, error: { message: `${name} offline` } };
        return { data: noticeRecord[name](args), error: null };
      }
      // The paid-room rule is SQL (apply_paid_event_lynk_limits), exercised in
      // scripts/test-sneaky-lynk-event-seats.cjs. These events keep plan limits.
      if (name === 'apply_paid_event_lynk_limits') {
        if (failTables.includes(name)) return { data: null, error: { message: `${name} offline` } };
        return { data: null, error: null };
      }
      if (name !== 'start_event_lynk_atomic') throw new Error(`unexpected rpc ${name}`);
      if (['events', 'video_rooms', 'event_lynk_lifecycle'].some(table => failTables.includes(table))) {
        return { data: null, error: { message: 'start unavailable' } };
      }
      const ev = tables.events.find(row => row.id === args.p_event_id);
      const room = tables.video_rooms.find(row => row.uuid === ev?.lynk_room_id);
      let lifecycle = tables.event_lynk_lifecycle.find(row => row.event_id === args.p_event_id);
      if (!ev) return { data: { ok: false, reason: 'event_unavailable', message: 'Event not found' } };
      if (tables.events.filter(row => row.lynk_room_id === ev.lynk_room_id).length > 1)
        return { data: { ok: false, reason: 'event_link_ambiguous', message: 'Linked room is ambiguous' } };
      if (!await shared['event-lynk-host.ts'].isEventLynkHost(client, ev, args.p_actor))
        return { data: { ok: false, reason: 'not_host', message: 'Only a host can do this' } };
      const decision = shared['event-access.ts'].decideEventRoomAccess(ev,
        { organizer: true, ticket: false, invited: false }, room ?? { status: 'ended' },
        Date.now(), lifecycle?.state === 'live', lifecycle?.state);
      if (!decision.ok) return { data: { ok: false, reason: decision.detail.reason, message: decision.message,
        ...(decision.detail.opensAt ? { opensAt: decision.detail.opensAt } : {}) } };
      const started = lifecycle?.state !== 'live';
      if (!lifecycle) { lifecycle = { event_id: ev.id, state: 'scheduled' }; tables.event_lynk_lifecycle.push(lifecycle); }
      lifecycle.state = 'live';
      writes.push({ table: 'event_lynk_lifecycle', kind: 'update', value: { state: 'live' }, count: started ? 1 : 0 });
      const waiting = tables.event_lynk_waiting.filter(row => row.event_id === ev.id && !row.admitted_at);
      waiting.forEach(row => { row.admitted_at = new Date().toISOString(); });
      writes.push({ table: 'event_lynk_waiting', kind: 'update', count: waiting.length });
      return { data: { ok: true, started, admitted: waiting.length }, error: null };
    },
    from: (table) => {
      const filters = [];
      let lim = Infinity;
      let op = null;
      const match = () => (tables[table] || []).filter((r) => filters.every((f) => f(r)));
      const run = () => {
        if (failTables.includes(table)) return { data: null, error: { message: `${table} offline` } };
        if (op?.kind === 'update') {
          const rows = match();
          rows.forEach((r) => Object.assign(r, op.value));
          writes.push({ table, kind: 'update', value: op.value, count: rows.length });
          return { data: rows.map((r) => ({ ...r })), error: null };
        }
        if (op?.kind === 'insert') {
          tables[table].push(...op.value);
          writes.push({ table, kind: 'insert', count: op.value.length });
          return { data: null, error: null };
        }
        if (op?.kind === 'upsert') {
          const v = op.value;
          const existing = tables[table].find((r) => r.event_id === v.event_id && r.user_id === v.user_id);
          if (existing) Object.assign(existing, v);
          else tables[table].push({ joined_at: v.last_seen_at, admitted_at: null, ...v });
          writes.push({ table, kind: 'upsert', value: v });
          return { data: null, error: null };
        }
        return { data: match().slice(0, lim), error: null };
      };
      const q = {
        select: () => q,
        order: () => q,
        eq: (k, v) => { filters.push((r) => String(r[k]) === String(v)); return q; },
        in: (k, v) => { filters.push((r) => v.map(String).includes(String(r[k]))); return q; },
        is: (k, v) => { filters.push((r) => (r[k] ?? null) === v); return q; },
        gte: (k, v) => { filters.push((r) => String(r[k]) >= String(v)); return q; },
        limit: (n) => { lim = n; return q; },
        update: (value) => { op = { kind: 'update', value }; return q; },
        upsert: (value) => { op = { kind: 'upsert', value }; return q; },
        insert: (value) => { op = { kind: 'insert', value: [].concat(value) }; return q; },
        maybeSingle: async () => {
          const res = run();
          return res.error ? res : { data: (res.data || [])[0] ?? null, error: null };
        },
        then: (ok, fail) => Promise.resolve(run()).then(ok, fail),
      };
      return q;
    },
  };
  const shared = {
    'sales-cutoff.ts': loadShared('sales-cutoff.ts'),
    'checkout-profile-fields.ts': loadShared('checkout-profile-fields.ts'),
    'event-access.ts': loadShared('event-access.ts'),
    'event-lynk-host.ts': loadShared('event-lynk-host.ts'),
    'event-lynk-start.ts': loadShared('event-lynk-start.ts'),
  };
  let who = actor;
  const loadHandler = (file) => {
  vm.runInNewContext(transpile(file, path.dirname(file) === __dirname ? handlerSource : undefined), {
    exports: {}, console: { log() {}, warn() {}, error() {} }, Response, Date,
    Deno: { env: { get: () => 'test' }, serve: (fn) => { handler = fn; } },
    require: (name) => {
      if (name.includes('supabase-js')) return { createClient: () => client };
      const base = path.basename(name);
      if (shared[base]) return shared[base];
      if (base === 'verified-admission.ts') return {
        resolveVerifiedAdmission: async () => admission,
        admissionRefusal: () => ({ message: 'Complete account verification before joining', reason: admission.reason }),
      };
      if (base === 'creator-standing.ts') return {
        resolveCreatorStanding: async () => standing,
        creatorStandingRefusal: () => ({ message: 'Your creator hosting is suspended', reason: standing.reason }),
      };
      return {
        checkRateLimit: () => ({ allowed: true }),
        verifySession: async () => who,
        corsHeaders: () => ({}),
        optionsResponse: () => new Response(null, { status: 204 }),
      };
    },
  });
  return handler;
  };
  const lynkHandler = loadHandler(path.join(__dirname, 'index.ts'));
  const rsvpHandler = loadHandler(path.join(__dirname, '../rsvp-issue-ticket/index.ts'));
  const call = async (as, body, handler = lynkHandler) => {
    who = as;
    const res = await handler(new Request('http://test', { method: 'POST', body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  return {
    tables, writes, pushes: pushRequests, call,
    rsvp: (as, extra = {}) => call(as, { eventId: 9, ...extra }, rsvpHandler),
    wait: (as) => call(as, { action: 'wait', room_id: 'room-uuid' }),
    list: (as = 'host-auth') => call(as, { action: 'list', event_id: 9 }),
    boundStart: (extra = {}) => call('host-auth', { action: 'start_bound', event_id: 9, ...extra }),
    start: (as = 'host-auth', extra = {}) => call(as, { action: 'start', event_id: 9, ...extra }),
    state: () => tables.event_lynk_lifecycle.find((r) => r.event_id === 9)?.state ?? null,
  };
}

test('a ticket holder who opens the room before the host starts waits, and the host sees them', async () => {
  const h = harness();
  const got = await h.wait('ann-auth');
  assert.equal(got.status, 200);
  assert.equal(got.body.admitted, false);
  assert.equal(got.body.state, 'scheduled');
  assert.deepEqual(h.tables.event_lynk_waiting.map((r) => r.user_id), ['ann-auth']);
  const listed = await h.list();
  assert.equal(listed.status, 200);
  assert.equal(listed.body.count, 1);
  assert.deepEqual(listed.body.waiting.map((w) => [w.username, w.displayName, w.avatar]), [[null, null, null]]);
});

test('the waiting answer says whether this is a ticketed Sneaky Lynk event; the server decides, not the caller', async () => {
  const cases = [
    [{ location_type: 'virtual' }, true, true],
    [{ location_type: 'virtual', ticketing_enabled: false, visibility: 'public' }, true, false],
    [{ location_type: 'physical' }, false, true],
    [{}, false, true],
  ];
  for (const [event, sneakyLynkEvent, ticketed] of cases) {
    const h = harness({ event });
    const res = await h.call('ann-auth', { action: 'wait', room_id: 'room-uuid', sneakyLynkEvent: !sneakyLynkEvent, ticketed: !ticketed });
    assert.equal(res.status, 200, JSON.stringify(event));
    assert.equal(res.body.admitted, false);
    assert.equal(res.body.sneakyLynkEvent, sneakyLynkEvent, JSON.stringify(event));
    assert.equal(res.body.ticketed, ticketed, JSON.stringify(event));
    assert.equal(res.body.startsAt, h.tables.events[0].start_date);
  }
  // The harness ignores select lists, so pin the column the flag is read from.
  const source = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8');
  assert.match(source, /const EVENT_COLUMNS =\s*"[^"]*\blocation_type\b[^"]*"/);
  assert.match(source, /sneakyLynkEvent: isSneakyLynkEvent\(event\)/);
});

test('a refused caller learns nothing about the event kind', async () => {
  const h = harness({ event: { location_type: 'virtual' } });
  const res = await h.wait('nobody-auth');
  assert.equal(res.status, 403);
  assert.equal(res.body.reason, 'event_ticket_required');
  assert.equal('sneakyLynkEvent' in res.body, false);
  assert.equal('ticketed' in res.body, false);
});

test('the clock alone never admits a guest: past start_date with no host start still waits', async () => {
  const h = harness({ event: { start_date: new Date(Date.now() - HOUR).toISOString() } });
  const got = await h.wait('ann-auth');
  assert.equal(got.body.admitted, false);
});

test('a guest with no ticket is refused, not parked in the waiting room', async () => {
  const h = harness();
  const got = await h.wait('stranger-auth');
  assert.equal(got.status, 403);
  assert.equal(got.body.reason, 'event_ticket_required');
  assert.equal(h.tables.event_lynk_waiting.length, 0);
});

test('host start admits everyone waiting and makes the room live', async () => {
  const h = harness();
  await h.wait('ann-auth');
  await h.wait('bo-auth');
  const started = await h.start();
  assert.equal(started.status, 200);
  assert.equal(started.body.started, true);
  assert.equal(started.body.admitted, 2);
  assert.equal(h.state(), 'live');
  for (const u of ['ann-auth', 'bo-auth']) {
    const again = await h.wait(u);
    assert.equal(again.body.admitted, true, `${u} should be admitted`);
  }
  assert.equal((await h.list()).body.count, 0);
});

test('a host may start well before start_date', async () => {
  const h = harness({ event: { start_date: new Date(Date.now() + 3 * 24 * HOUR).toISOString(), end_date: null } });
  const started = await h.start();
  assert.equal(started.status, 200);
  assert.equal(h.state(), 'live');
});

test('a guest who arrives after the start goes straight in', async () => {
  const h = harness();
  await h.start();
  const got = await h.wait('late-auth');
  assert.equal(got.body.admitted, true);
  assert.equal(h.tables.event_lynk_waiting.length, 0);
});

test('starting twice is idempotent', async () => {
  const h = harness();
  await h.start();
  const again = await h.start();
  assert.equal(again.status, 200);
  assert.equal(again.body.started, false);
  assert.equal(h.state(), 'live');
});

test('a non-host cannot start or list, including a pending or scanner co-organizer', async () => {
  const h = harness({
    coOrganizers: [
      { event_id: 9, user_id: 'pending-auth', role: 'admin', accepted: false },
      { event_id: 9, user_id: 'scanner-auth', role: 'scanner', accepted: true },
    ],
  });
  for (const who of ['ann-auth', 'pending-auth', 'scanner-auth']) {
    const got = await h.start(who);
    assert.equal(got.status, 403, who);
    assert.equal((await h.list(who)).status, 403, who);
  }
  assert.equal(h.state(), null);
});

test('an accepted editor co-organizer can start', async () => {
  const h = harness({ coOrganizers: [{ event_id: 9, user_id: 'ed-auth', role: 'editor', accepted: true }] });
  const got = await h.start('ed-auth');
  assert.equal(got.status, 200);
  assert.equal(h.state(), 'live');
});

test('start is refused for a cancelled event, an ended event and an ended room', async () => {
  const cancelled = harness({ event: { status: 'cancelled' } });
  assert.equal((await cancelled.start()).status, 409);
  const ended = harness({ event: { start_date: new Date(Date.now() - 5 * HOUR).toISOString(), end_date: new Date(Date.now() - HOUR).toISOString() } });
  assert.equal((await ended.start()).status, 409);
  const roomGone = harness({ room: { status: 'ended' } });
  assert.equal((await roomGone.start()).body.reason, 'room_ended');
  for (const h of [cancelled, ended, roomGone]) assert.notEqual(h.state(), 'live');
});

test('read errors fail closed', async () => {
  const coFail = harness({ failTables: ['event_co_organizers'] });
  const got = await coFail.start('ed-auth');
  assert.equal(got.status, 500);
  assert.equal(coFail.state(), null);

  const lifecycleFail = harness({ failTables: ['event_lynk_lifecycle'] });
  const waited = await lifecycleFail.wait('ann-auth');
  assert.equal(waited.status, 500);
  assert.equal(lifecycleFail.tables.event_lynk_waiting.length, 0);

  const ticketsFail = harness({ failTables: ['tickets'] });
  assert.equal((await ticketsFail.wait('ann-auth')).status, 500);
});

test('mass admit does not bypass capacity: start writes no room membership', async () => {
  const h = harness();
  for (const u of ['ann-auth', 'bo-auth', 'cy-auth']) await h.wait(u);
  await h.start();
  // Only lifecycle and waiting rows change. Seats are taken one by one in
  // video_join_room, which each admitted client calls next.
  assert.deepEqual([...new Set(h.writes.map((w) => w.table))].sort(), ['event_lynk_lifecycle', 'event_lynk_waiting']);
  assert.equal(h.tables.video_room_members.length, 0);

  // The admission guard is still after event ticket/private checks, but the
  // seat check and insert now happen together in a row-locked SQL RPC. Do not
  // regress to a racy client count + separate member insert.
  const join = fs.readFileSync(path.join(__dirname, '../video_join_room/index.ts'), 'utf8');
  const access = join.indexOf('resolveEventRoomAccess(supabase, room, userId)');
  // Admission goes through admitWithSeatRecovery, which calls the row-locked
  // lynk_admit_member_atomic RPC (and only that RPC) to take a seat.
  const atomic = join.indexOf('admitWithSeatRecovery(');
  const recovery = fs.readFileSync(path.join(__dirname, '../_shared/lynk-seat-recovery.ts'), 'utf8');
  assert.ok(recovery.includes('db.rpc("lynk_admit_member_atomic", args)'));
  assert.ok(!/\.from\(|\.insert\(/.test(recovery), 'seat recovery never writes members directly');
  assert.ok(access > 0 && atomic > access, 'atomic seat admission must follow the event access gate');
  assert.ok(!join.includes('participantCount >= room.max_participants'), 'racy pre-insert capacity checks are forbidden');
  const migration = fs.readFileSync(path.join(__dirname, '../../migrations/20261015031100_lynk_atomic_member_admission.sql'), 'utf8');
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /v_current >= v_room\.max_participants/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.lynk_admit_member_atomic/);
});

test('the lifecycle migration never makes a room live on its own', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../migrations/20261002210000_event_lynk_lifecycle.sql'), 'utf8');
  const fnStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.sync_event_lynk_lifecycle');
  const fn = sql.slice(fnStart, sql.indexOf('$$;', fnStart));
  // 'live' only appears as "keep what is there", never as an assigned value.
  assert.doesNotMatch(fn, /THEN 'live'/);
  assert.match(fn, /ELSE event_lynk_lifecycle\.state END/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.event_lynk_waiting/);
  assert.match(sql, /ALTER TABLE public\.event_lynk_waiting ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\.event_lynk_waiting FROM PUBLIC, anon, authenticated/);
});

// A host joining their own room starts it, as Zoom does. Same host rule as
// the Start button; a scanner or a ticket holder joining changes nothing.
test('a host joining their own room starts it and admits whoever was waiting', async () => {
  const h = harness();
  await h.wait('ann-auth');
  const joined = await h.wait('host-auth');
  assert.equal(joined.status, 200);
  assert.equal(joined.body.admitted, true);
  assert.equal(joined.body.state, 'live');
  assert.equal(h.state(), 'live');
  assert.equal((await h.wait('ann-auth')).body.admitted, true);
});

test('an accepted editor co-organizer joining starts the room too', async () => {
  const h = harness({ coOrganizers: [{ event_id: 9, user_id: 'ed-auth', role: 'editor', accepted: true }] });
  await h.wait('ed-auth');
  assert.equal(h.state(), 'live');
});

test('a non-host join waits: a ticket holder and a scanner co-organizer never start the room', async () => {
  const h = harness({ coOrganizers: [{ event_id: 9, user_id: 'scanner-auth', role: 'scanner', accepted: true }] });
  const guest = await h.wait('ann-auth');
  assert.equal(guest.body.admitted, false);
  // A scanner is staff (organizer access) and gets in, but is not a host.
  const scanner = await h.wait('scanner-auth');
  assert.equal(scanner.status, 200);
  assert.notEqual(h.state(), 'live');
  assert.equal((await h.wait('ann-auth')).body.admitted, false);
});

test('a host joining twice is idempotent', async () => {
  const h = harness();
  await h.wait('host-auth');
  const again = await h.wait('host-auth');
  assert.equal(again.body.admitted, true);
  assert.equal(h.state(), 'live');
  assert.equal(h.writes.filter((w) => w.table === 'event_lynk_lifecycle' && w.value.state === 'live' && w.count > 0).length, 1);
});

test('a host joining a cancelled event does not start it', async () => {
  const h = harness({ event: { status: 'cancelled' } });
  const got = await h.wait('host-auth');
  assert.equal(got.status, 409);
  assert.notEqual(h.state(), 'live');
});

test('video_join_room starts the room when a host joins, after the join succeeds', () => {
  const join = fs.readFileSync(path.join(__dirname, '../video_join_room/index.ts'), 'utf8');
  assert.match(join, /from "\.\.\/_shared\/event-lynk-start\.ts"/);
  assert.match(join, /from "\.\.\/_shared\/event-lynk-host\.ts"/);
  const tokenStored = join.indexOf('.from("video_room_tokens")');
  const hostCheck = join.indexOf('isEventLynkHost(supabase,');
  const start = join.indexOf('startEventLynk(supabase,');
  const standing = join.indexOf('resolveCreatorStanding(supabase, userId)');
  assert.ok(hostCheck > 0 && standing > hostCheck && tokenStored > standing && start > tokenStored,
    'host standing is checked before media; automatic start waits until the peer token exists');
});

test('the migration marks events already in progress live and leaves future ones scheduled', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../migrations/20261002210000_event_lynk_lifecycle.sql'), 'utf8');
  const backfill = sql.slice(sql.indexOf('-- Backfill'));
  assert.ok(sql.indexOf('-- Backfill') > sql.indexOf('$$;'), 'backfill runs after the function exists');
  assert.match(backfill, /'live'/);
  assert.match(backfill, /e\.start_date <= now\(\)/);
  assert.match(backfill, /now\(\) < COALESCE\(e\.end_date, e\.start_date \+ interval '6 hours'\)/);
  // Only active events go live; draft, postponed, suspended and cancelled stay scheduled.
  assert.match(backfill, /e\.status = 'active'/);
  assert.doesNotMatch(backfill, /NOT IN \('cancelled','deleted'\)/);
  assert.match(backfill, /ON CONFLICT \(event_id\) DO UPDATE/);
});

test('free public RSVP admission waits, then joins without a payment or room replacement', async () => {
  const h = harness({ event: { ticketing_enabled: false, visibility: 'public' } });
  assert.equal((await h.wait('ann-auth')).body.reason, undefined);
  assert.equal((await h.wait('ann-auth')).body.admitted, false);
  assert.equal((await h.start()).status, 200);
  assert.equal((await h.wait('ann-auth')).body.admitted, true);
  assert.equal(h.tables.video_rooms.length, 1);
  assert.equal(h.tables.events[0].lynk_room_id, 'room-uuid');
});

test('past events refuse waiting guests even when no host ever started', async () => {
  for (const end_date of [null, new Date(Date.now() - HOUR).toISOString()]) {
    const h = harness({ event: { start_date: new Date(Date.now() - 8 * HOUR).toISOString(), end_date } });
    const result = await h.wait('ann-auth');
    assert.equal(result.status, 409);
    assert.equal(result.body.reason, 'session_expired');
    assert.equal(h.tables.event_lynk_waiting.length, 0);
  }
});

test('wait refuses ended or missing rooms, including a stale live lifecycle', async () => {
  for (const missing of [false, true]) {
    const h = harness({ room: { status: 'ended' } });
    h.tables.event_lynk_lifecycle.push({ event_id: 9, state: 'live' });
    if (missing) h.tables.video_rooms.length = 0;
    const result = await h.wait('ann-auth');
    assert.equal(result.status, 409);
    assert.equal(result.body.reason, 'room_ended');
    assert.equal(h.tables.event_lynk_waiting.length, 0);
  }
});

test('terminal lifecycle cannot be mistaken for waiting for a host', async () => {
  for (const state of ['ended', 'cancelled']) {
    const h = harness();
    h.tables.event_lynk_lifecycle.push({ event_id: 9, state });
    const result = await h.wait('ann-auth');
    assert.equal(result.status, 409);
    assert.equal(result.body.reason, 'room_ended');
    assert.equal(h.tables.event_lynk_waiting.length, 0);
  }
});

test('room metadata read failures fail closed without queueing or admission', async () => {
  const h = harness({ failTables: ['video_rooms'] });
  assert.equal((await h.wait('ann-auth')).status, 500);
  assert.equal(h.tables.event_lynk_waiting.length, 0);
});

test('invalid schedules cannot be started by a host', async () => {
  for (const start_date of [null, 'not-a-date']) {
    const h = harness({ event: { start_date } });
    const result = await h.start();
    assert.equal(result.status, 409);
    assert.equal(result.body.reason, 'event_schedule_missing');
    assert.notEqual(h.state(), 'live');
  }
});


test('host start and wait enforce the same expired hosting-plan window as join', async () => {
  const start = Date.now() - HOUR;
  const h = harness({
    event: { start_date: new Date(start).toISOString() },
    room: { created_at: new Date(start - HOUR).toISOString(), ends_at: new Date(start - HOUR + 300_000).toISOString() },
  });
  const started = await h.start();
  assert.equal(started.status, 409);
  assert.equal(started.body.reason, 'session_expired');
  assert.equal((await h.wait('ann-auth')).body.reason, 'session_expired');
  assert.notEqual(h.state(), 'live');
});


test('free RSVP HTTP issuance admits the authenticated account, never a supplied account', async () => {
  const h = harness({ event: { ticketing_enabled: false, visibility: 'public' } });
  assert.equal((await h.wait('new-auth')).status, 403);
  const issued = await h.rsvp('new-auth', { userId: 'spoofed-auth' });
  assert.equal(issued.body.ok, true);
  assert.equal((await h.rsvp('new-auth')).body.data.already_existed, true);
  assert.equal(h.tables.tickets.filter((t) => t.user_id === 'new-auth').length, 1);
  assert.equal((await h.wait('new-auth')).body.admitted, false);
  await h.start();
  assert.equal((await h.wait('new-auth')).body.admitted, true);
  assert.equal((await h.wait('spoofed-auth')).status, 403);
});

test('RSVP HTTP issuance cannot bypass paid-event, private invite or ended-event gates', async () => {
  for (const event of [
    { ticketing_enabled: true, visibility: 'public' },
    { ticketing_enabled: false, visibility: 'private' },
    { ticketing_enabled: false, visibility: 'public', end_date: new Date(Date.now() - HOUR).toISOString() },
  ]) {
    const h = harness({ event });
    assert.equal((await h.rsvp('new-auth')).body.ok, false);
    assert.equal(h.tables.tickets.some((t) => t.user_id === 'new-auth'), false);
  }
});


test('host list normalizes terminal rooms/events without returning stale waiting identities', async () => {
  for (const kind of ['room-ended', 'room-missing', 'event-ended', 'event-cancelled', 'plan-expired', 'lifecycle-ended']) {
    const h = harness();
    await h.wait('ann-auth');
    h.tables.event_lynk_lifecycle.push({ event_id: 9, state: 'live' });
    if (kind === 'room-ended') h.tables.video_rooms[0].status = 'ended';
    if (kind === 'room-missing') h.tables.video_rooms.length = 0;
    if (kind === 'event-ended') h.tables.events[0].end_date = new Date(Date.now() - HOUR).toISOString();
    if (kind === 'event-cancelled') h.tables.events[0].status = 'cancelled';
    if (kind === 'lifecycle-ended') h.tables.event_lynk_lifecycle[0].state = 'ended';
    if (kind === 'plan-expired') {
      h.tables.events[0].start_date = new Date(Date.now() - HOUR).toISOString();
      Object.assign(h.tables.video_rooms[0], {
        created_at: new Date(Date.now() - 2 * HOUR).toISOString(),
        ends_at: new Date(Date.now() - 2 * HOUR + 300_000).toISOString(),
      });
    }
    const writesBefore = h.writes.length;
    const result = await h.list();
    assert.equal(result.status, 200, kind);
    assert.equal(result.body.state, kind === 'event-cancelled' ? 'cancelled' : 'ended', kind);
    assert.equal(result.body.count, 0, kind);
    assert.deepEqual(result.body.waiting, [], kind);
    assert.equal(h.writes.length, writesBefore, 'effective state must not mutate lifecycle');
  }
});

test('host list fails closed if room metadata cannot be verified', async () => {
  const h = harness({ failTables: ['video_rooms'] });
  assert.equal((await h.list()).status, 500);
});


test('signed-out callers cannot wait, start, or read the host list', async () => {
  const h = harness();
  for (const call of [h.wait, h.start, h.list]) assert.equal((await call(null)).status, 401);
  assert.equal(h.writes.length, 0);
});

test('verification and adult admission are checked before starting or joining the waiting list', async () => {
  for (const reason of ['verification_required', 'underage', 'profile_photo_required', 'first_post_required']) {
    const h = harness({ admission: { state: 'blocked', reason } });
    for (const [action, who] of [['start', 'host-auth'], ['wait', 'host-auth'], ['wait', 'ann-auth']]) {
      const result = await h[action](who);
      assert.equal(result.status, 403, `${reason}: ${action}`);
      assert.equal(result.body.reason, reason);
    }
    assert.equal(h.writes.length, 0, 'no lifecycle or waiting presence written');
    assert.equal((await h.list()).status, 200, 'read-only event management is still available');
  }
});

test('current creator standing closes both explicit start and host wait auto-start, including editor cohosts', async () => {
  for (const who of ['host-auth', 'editor-auth']) {
    const h = harness({ standing: { state: 'refused', reason: 'suspended' },
      coOrganizers: [{ event_id: 9, user_id: 'editor-auth', role: 'editor', accepted: true }] });
    for (const action of ['start', 'wait']) {
      const result = await h[action](who);
      assert.equal(result.status, 403);
      assert.equal(result.body.reason, 'suspended');
    }
    assert.equal(h.writes.length, 0);
    assert.equal(h.state(), null);
  }
  const guest = harness({ standing: { state: 'refused', reason: 'suspended' } });
  assert.equal((await guest.wait('ann-auth')).body.admitted, false, 'hosting suspension does not remove ordinary guest eligibility');
});


test('transient creator-standing reads are retryable without starting the event', async () => {
  const h = harness({ standing: { state: 'refused', reason: 'standing_unavailable' } });
  for (const action of ['start', 'wait']) assert.equal((await h[action]('host-auth')).status, 503);
  assert.equal(h.writes.length, 0);
});

test('explicit start cannot revive terminal lifecycle or start a duplicate room link', async () => {
  for (const state of ['ended', 'cancelled']) {
    const h = harness();
    h.tables.event_lynk_lifecycle.push({ event_id: 9, state });
    assert.equal((await h.start()).status, 409);
    assert.equal(h.state(), state);
    assert.equal(h.writes.length, 0);
  }
  const duplicate = harness();
  duplicate.tables.events.push({ ...duplicate.tables.events[0], id: 10 });
  assert.equal((await duplicate.start()).body.reason, 'event_link_ambiguous');
  assert.equal(duplicate.writes.length, 0);
});


test('expected-room start rejects relinked intent without writes and confirms correct/legacy room', async () => {
  const h = harness();
  const stale = await h.boundStart({ expected_room_id: 'previous-room' });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.reason, 'event_link_changed');
  assert.equal(h.writes.length, 0);
  const correct = await h.boundStart({ expected_room_id: 'room-uuid' });
  assert.equal(correct.status, 200);
  assert.equal(correct.body.roomId, 'room-uuid');
  const legacy = await h.start();
  assert.equal(legacy.status, 200);
  assert.equal(legacy.body.roomId, 'room-uuid');
  assert.equal(legacy.body.started, false);
});

test('start rejects malformed room and event identifiers without writes', async () => {
  for (const expected_room_id of [null, 9, {}, '', ' ', '../room', 'room?other', 'x'.repeat(129)]) {
    const h = harness();
    assert.equal((await h.boundStart({ expected_room_id })).status, 400);
    assert.equal(h.writes.length, 0);
  }
  for (const event_id of [true, {}, [], 0, -1, 1.1, '9x', ' 9 ', Number.MAX_SAFE_INTEGER + 1]) {
    const h = harness();
    assert.equal((await h.start('host-auth', { event_id })).status, 400);
    assert.equal(h.writes.length, 0);
  }
});

test('host roster protects first-time and retained anonymous waiters without profile lookup', async () => {
  const h = harness({ failTables: ['users'] });
  h.tables.video_room_members.push({ room_uuid: 'room-uuid', user_id: 'bo-auth', is_anonymous: true });
  await h.wait('ann-auth');
  await h.wait('bo-auth');
  const listed = await h.list();
  assert.equal(listed.status, 200);
  assert.equal(listed.body.count, 2);
  for (const [index, row] of listed.body.waiting.entries()) {
    assert.deepEqual(row, { userId: `waiting-${index + 1}`, username: null, displayName: null, avatar: null,
      joinedAt: h.tables.event_lynk_waiting[index].joined_at });
  }
  assert.equal((await h.list('ann-auth')).status, 403);
  for (const secret of ['ann-auth', 'bo-auth', 'Ann Lee', 'a.png']) assert.ok(!JSON.stringify(listed.body).includes(secret));
});


test('bound start requires intent and preserves verified admission', async () => {
  const missing = harness();
  assert.equal((await missing.boundStart()).status, 400);
  assert.equal(missing.writes.length, 0);
  const blocked = harness({ admission: { state: 'blocked', reason: 'not_verified' } });
  assert.equal((await blocked.boundStart({ expected_room_id: 'room-uuid' })).status, 403);
  assert.equal(blocked.writes.length, 0);
});


test('released handler rejects new bound action without mutation during rollout', async () => {
  const source = fs.readFileSync(path.join(__dirname, '__fixtures__/released-0cec75d3.ts'), 'utf8');
  const h = harness({ handlerSource: source });
  const result = await h.boundStart({ expected_room_id: 'previous-room' });
  assert.equal(result.status, 400);
  assert.equal(h.writes.length, 0);
  assert.equal(h.state(), null);
});

test('new start API uses only bound action and never falls back on old backend refusal', async () => {
  const calls = [];
  const exports = {};
  vm.runInNewContext(transpile(path.resolve(__dirname, '../../../../../packages/app/lib/api/event-lynk.ts')), {
    exports, require: () => ({ invokeEdge: async (name, body) => {
      calls.push({ name, body }); return { data: null, error: { message: 'Unknown action', status: 400 } };
    } }),
  });
  await assert.rejects(exports.eventLynkApi.start(9, 'room-uuid'), /Unknown action/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.action, 'start_bound');
  assert.equal(calls[0].body.expected_room_id, 'room-uuid');
  assert.equal(calls[0].body.event_id, 9);
});

// A Sneaky Lynk event is virtual and held in its room. The fixture's default
// event has no location type, so every test above also covers "no notice".
// It starts in ten minutes: inside the 15-minute window a host may start in.
const sneaky = { event: { location_type: 'virtual', start_date: new Date(Date.now() + 10 * 60 * 1000).toISOString() } };
const liveNotices = (h) => h.tables.notifications.map((n) => n.recipient_id).sort();

test('the host starting a Sneaky Lynk event tells every ticket holder once, through the real handler', async () => {
  const h = harness(sneaky);
  h.tables.tickets.push({ event_id: 9, user_id: 'host-auth', status: 'active', category: 'admission' });
  const first = await h.start();
  assert.deepEqual([first.status, first.body.started], [200, true]);
  assert.deepEqual(liveNotices(h), [1, 2, 3, 4], 'ann, bo, cy and late; never the host');
  assert.ok(h.tables.notifications.every((n) => n.type === 'event_broadcast' && n.entity_type === 'event' && n.entity_id === '9' && n.actor_id === 5));
  assert.deepEqual(h.pushes.map((p) => p.messages.map((m) => m.to)), [['ann-phone']]);
  assert.equal(h.pushes[0].messages[0].data.url, 'https://dvntapp.live/e/9');

  const again = await h.start();
  assert.deepEqual([again.status, again.body.started], [200, false]);
  await h.wait('host-auth');
  assert.equal(h.tables.notifications.length, 4, 'a repeated start and a host re-entering send nothing');
  assert.equal(h.pushes.length, 1);
});

test('a host opening their own Sneaky Lynk room ("wait") is a start and sends the same single notice', async () => {
  const h = harness(sneaky);
  assert.equal((await h.wait('host-auth')).body.started, true);
  assert.deepEqual(liveNotices(h), [1, 2, 3, 4]);
  await h.start();
  assert.equal(h.tables.notifications.length, 4);
});

test('an in-person event with a companion Lynk and an unlinked start send no live notice', async () => {
  for (const event of [{ location_type: 'physical' }, {}]) {
    const h = harness({ event });
    assert.equal((await h.start()).body.started, true);
    assert.deepEqual(h.tables.notifications, []);
    assert.deepEqual(h.pushes, []);
  }
});

test('a refused start sends no live notice', async () => {
  const h = harness({ event: { location_type: 'virtual', status: 'cancelled' } });
  assert.equal((await h.start()).status, 409);
  assert.deepEqual(h.tables.notifications, []);
});

test('a live notice that cannot be delivered still starts the room', async () => {
  for (const failTables of [['tickets'], ['users'], ['push_tokens'], ['begin_event_lynk_live_notice'],
    ['deliver_event_lynk_live_in_app'], ['claim_event_lynk_live_pushes'], ['settle_event_lynk_live_notice']]) {
    const h = harness({ ...sneaky, failTables });
    const got = await h.start();
    assert.deepEqual([got.status, got.body.started, h.state()], [200, true, 'live'], failTables[0]);
  }
});

test('a Sneaky Lynk event cannot be started, or its room opened by a host, before the 15-minute window', async () => {
  const h = harness({ event: { location_type: 'virtual' } });
  const early = await h.start();
  assert.equal(early.status, 409);
  assert.equal(early.body.reason, 'too_early');
  assert.ok(Date.parse(early.body.opensAt) > Date.now(), 'opensAt tells the host when');
  const wait = await h.wait('host-auth');
  assert.equal(wait.status, 409);
  assert.equal(wait.body.reason, 'too_early');
  assert.equal(h.tables.event_lynk_lifecycle.some((r) => r.state === 'live'), false);
  const list = await h.list();
  assert.deepEqual([list.status, list.body.state, list.body.count], [200, 'scheduled', 0], 'the host list reads scheduled, not ended');
  // An in-person event with a companion Lynk keeps starting any time.
  const companion = harness({ event: { location_type: 'physical' } });
  assert.equal((await companion.start()).status, 200);
});

test('status reports lifecycle to anyone who can view the event, and an ended room wins over a stale live row', async () => {
  const h = harness({ event: { location_type: 'virtual', visibility: 'public' } });
  const scheduled = await h.call('ann-auth', { action: 'status', event_id: 9 });
  assert.equal(scheduled.status, 200);
  assert.equal(scheduled.body.state, 'scheduled');
  assert.equal(Date.parse(scheduled.body.startsAt) - Date.parse(scheduled.body.opensAt), 15 * 60 * 1000);
  h.tables.event_lynk_lifecycle.push({ event_id: 9, room_uuid: 'room-uuid', state: 'live', live_at: new Date().toISOString(), host_left_at: null });
  const live = await h.call('ann-auth', { action: 'status', event_id: 9 });
  assert.deepEqual([live.body.state, live.body.hostPresent], ['live', true]);
  h.tables.video_rooms[0].status = 'ended';
  assert.equal((await h.call('ann-auth', { action: 'status', event_id: 9 })).body.state, 'ended');
  h.tables.events[0].status = 'cancelled';
  const cancelled = await h.call('ann-auth', { action: 'status', event_id: 9 });
  assert.equal(cancelled.status, 404, 'a cancelled event is not viewable through this read');
  const hidden = harness({ event: { location_type: 'virtual', visibility: 'private' } });
  assert.equal((await hidden.call('stranger-auth', { action: 'status', event_id: 9 })).status, 404);
});
