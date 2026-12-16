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
    verified_admission_policy: [{ id: 1, denylist: [] }],
    identity_verifications: ['ann','bo','cy','late','new','scanner'].map(name => ({user_id: name + '-auth', status:'passed', date_of_birth:'1990-01-01'})),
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
      if (name === 'event_lynk_deadlines') {
        return {data:args.p_event_ids.map(event_id=>{
          const event=tables.events.find(row=>row.id===event_id);
          const room=tables.video_rooms.find(row=>row.uuid===event?.lynk_room_id);
          const time=shared['event-access.ts'].eventRoomDeadline(event,room??{});
          return {event_id,room_uuid:event.lynk_room_id,deadline:time===null?null:new Date(time).toISOString()};
        }),error:null};
      }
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
      let columns = null;
      const match = () => (tables[table] || []).filter((r) => filters.every((f) => f(r)));
      // A plain column list is honoured the way PostgREST does: a column the
      // handler does not select is absent from the row it gets back.
      const project = (row) => {
        const names = typeof columns === 'string' ? columns.split(',').map((c) => c.trim()) : null;
        if (!names || !names.every((c) => /^\w+$/.test(c))) return row;
        return Object.fromEntries(names.filter((c) => c in row).map((c) => [c, row[c]]));
      };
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
        return { data: match().slice(0, lim).map(project), error: null };
      };
      const q = {
        select: (cols) => { columns = cols; return q; },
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

// video_join_room, run for real. The fake client records every read, write
// and RPC in one ordered log so the tests below can check what happened and
// in what order. Event access, verified admission, creator standing and the
// Lynk start are boundaries; the host rule and seat recovery are the real
// _shared modules.
const JOIN_ROOM = '00000000-0000-4000-8000-000000000009';
function joinHarness({
  actor = 'ed-auth', access = 'allowed', coOrganizers = [{ event_id: 9, user_id: 'ed-auth', role: 'editor', accepted: true }],
  hostReadFails = false, standing = 'allowed', members = [], maxParticipants = 2, admissions = [{ ok: true, memberRole: 'participant' }],
  released = 0, peerStatus = 201, privacyReady = true,
} = {}) {
  const log = [];
  let handler;
  const tables = {
    // Every Sneaky Lynk runs on the Fishjam conference (docs/adr/005).
    video_rooms: [{ id: 3, uuid: JOIN_ROOM, created_by: 'room-creator', status: 'open', room_kind: 'lynk', is_public: false, max_participants: maxParticipants, fishjam_room_id: 'fj-room', media_transport: 'fishjam-webrtc', title: 'Basement Set' }],
    event_co_organizers: coOrganizers,
    video_room_members: members,
    video_room_tokens: [],
    video_room_events: [],
    users: [{ auth_id: actor, username: 'fixture' }],
  };
  const admissionAnswers = [...admissions];
  // The conference peer the handler committed for this account: the stored
  // grant, where the MoQ-era path wrote video_room_tokens.
  const commits = [];
  const admitCalls = [];
  let admittedRole = 'participant';
  const answer = (name, args) => {
    log.push(`rpc:${name}`);
    if (name === 'check_rate_limit') return { data: true, error: null };
    if (name === 'event_lynk_uses_room_id') {
      assert.equal(args.p_room_id, 3);
      return {data:privacyReady,error:null};
    }
    if (name === 'is_user_banned_from_room') return { data: false, error: null };
    // An accepted admin/editor co-organizer who did not create the room takes
    // the held co-host seat (lynk_admit_event_cohost_atomic); everyone else
    // goes through ordinary admission. Both answer from the same queue.
    if (name === 'lynk_admit_member_atomic' || name === 'lynk_admit_event_cohost_atomic') {
      admitCalls.push([name, args]);
      const admitted = admissionAnswers.shift() ?? { ok: false, reason: 'room_full', current: maxParticipants, max: maxParticipants };
      if (admitted.ok && admitted.memberRole) admittedRole = admitted.memberRole;
      return { data: admitted.ok && args.p_anonymous === true
        ? { ...admitted, isAnonymous: true, anonLabel: "Alias fixture" } : admitted, error: null };
    }
    if (name === 'release_stale_lynk_seats') return { data: released, error: null };
    if (name === 'claim_lynk_rtc_media') return { data: { ok: true, role: admittedRole, roomId: 'fj-room' }, error: null };
    if (name === 'commit_lynk_rtc_peer') { commits.push({ user_id: args.p_user_id, peer_id: args.p_peer_id }); return { data: admittedRole, error: null }; }
    return { data: null, error: null };
  };
  const db = {
    rpc: (name, args) => {
      const result = Promise.resolve(answer(name, args));
      return Object.assign(result, { abortSignal: () => result });
    },
    from: (table) => {
      const filters = [];
      let op = 'read';
      let payload;
      let head = false;
      const run = () => {
        log.push(`${op}:${table}`);
        if (table === 'event_co_organizers' && hostReadFails) return { data: null, error: { message: 'unavailable' } };
        const rows = (tables[table] || []).filter((row) => filters.every((f) => f(row)));
        if (op === 'insert') { tables[table].push(payload); return { data: null, error: null }; }
        if (op === 'update') { rows.forEach((row) => Object.assign(row, payload)); return { data: null, error: null }; }
        return { data: head ? null : rows, count: rows.length, error: null };
      };
      const first = () => { const res = run(); return { ...res, data: Array.isArray(res.data) ? res.data[0] ?? null : res.data }; };
      const q = {
        select: (_cols, opts) => { head = !!opts?.head; return q; },
        eq: (k, v) => { filters.push((row) => row[k] === v); return q; },
        in: (k, v) => { filters.push((row) => v.includes(row[k])); return q; },
        is: (k, v) => { filters.push((row) => (row[k] ?? null) === v); return q; },
        limit: () => q,
        insert: (value) => { op = 'insert'; payload = value; return q; },
        update: (value) => { op = 'update'; payload = value; return q; },
        single: async () => first(),
        maybeSingle: async () => first(),
        then: (ok, fail) => Promise.resolve(run()).then(ok, fail),
      };
      return q;
    },
  };
  const zodChain = { uuid() { return this; }, optional() { return this; }, default() { return this; }, max() { return this; } };
  const event = { id: 9, host_id: 'host-auth', lynk_room_id: JOIN_ROOM };
  // The Fishjam provider, as video_join_room and lynk-rtc-media.ts both reach it.
  const providerFetch = async (url, init) => {
      const kind = url.endsWith('/peer') ? 'peer' : init?.method === 'DELETE' ? 'delete-room' : 'create-room';
      log.push(`fishjam:${kind}`);
      if (kind === 'peer') {
        return peerStatus === 201
          ? Response.json({ data: { peer: { id: 'peer-1' }, token: 'peer-token' } }, { status: 201 })
          : new Response('fixture media failure', { status: peerStatus });
      }
      return kind === 'create-room' ? new Response('fixture media failure', { status: 503 }) : new Response(null, { status: 204 });
  };
  // lynk-rtc-media.ts needs crypto (lease ids) and the provider above.
  const rtcMedia = {};
  vm.runInNewContext(transpile(path.join(SHARED, 'lynk-rtc-media.ts')), {
    exports: rtcMedia, require: (name) => loadShared(path.basename(name)), crypto, Date, Promise, Number, String, Error, Math,
    AbortSignal, setTimeout, console: { log() {}, warn() {}, error() {} }, fetch: providerFetch,
  });
  const boundaries = {
    'verify-session.ts': { verifySessionDetailed: async () => ({ ok: true, userId: actor }) },
    'verified-admission.ts': { resolveVerifiedAdmission: async () => ({ state: 'allowed' }), admissionRefusal: () => ({}) },
    'event-access.ts': { resolveEventRoomAccess: async () => {
      log.push('access');
      return access === 'allowed'
        ? { ok: true, linked: true, endsAt: null, event }
        : { ok: false, code: 'forbidden', message: 'Ticket required', detail: { reason: 'event_ticket_required' } };
    } },
    'creator-standing.ts': {
      resolveCreatorStanding: async () => { log.push('standing'); return { state: standing }; },
      creatorStandingRefusal: () => ({ reason: 'suspended', message: 'Your creator hosting is suspended', code: 'creator_suspended' }),
    },
    'event-lynk-start.ts': { startEventLynk: async (_db, startedEvent, by) => {
      log.push(`start:${startedEvent.id}:${by}`);
      return { ok: true, started: true, admitted: 0 };
    } },
    'call-media.ts': { provisionCallMedia: async () => { throw new Error('a Lynk join never provisions call media'); } },
    'event-lynk-host.ts': loadShared('event-lynk-host.ts'),
    // The join handler imports the same paid capacity helper as direct Start.
    // This fixture exercises a bound conference, so it must not resize it.
    'event-lynk-entitlement.ts': loadShared('event-lynk-entitlement.ts'),
    'lynk-seat-recovery.ts': loadShared('lynk-seat-recovery.ts'),
    'lynk-rtc-media.ts': rtcMedia,
    'call-capacity.ts': loadShared('call-capacity.ts'),
  };
  vm.runInNewContext(transpile(path.join(__dirname, '../video_join_room/index.ts')), {
    exports: {}, console: { log() {}, warn() {}, error() {} }, Response, Request, Date, crypto, AbortSignal,
    Deno: { env: { get: () => 'fixture' }, serve: (fn) => { handler = fn; } },
    fetch: providerFetch,
    require: (name) => {
      if (name.includes('supabase-js')) return { createClient: () => db };
      if (name.includes('/zod@')) return { z: { string: () => zodChain, boolean: () => zodChain, literal: () => zodChain, object: () => ({ safeParse: (data) => ({ success: true, data }) }) } };
      const stub = boundaries[path.basename(name)];
      if (!stub) throw new Error(`video_join_room imported an unexpected module: ${name}`);
      return stub;
    },
  });
  return {
    log, tables, commits, admitCalls,
    join: async () => (await handler(new Request('http://fixture/video_join_room', {
      method: 'POST', headers: { Authorization: 'Bearer fixture' }, body: JSON.stringify({ roomId: JOIN_ROOM, platform: 'ios', mediaTransportVersion: 1 }),
    }))).json(),
    at: (entry) => log.indexOf(entry),
  };
}
const SEAT_AND_MEDIA = ['rpc:lynk_admit_member_atomic', 'rpc:lynk_admit_event_cohost_atomic', 'rpc:commit_lynk_rtc_peer', 'fishjam:peer'];

test('a host join takes a seat, stores the token, then starts the room, in that order', async () => {
  const h = joinHarness();
  const res = await h.join();
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.data.token, 'peer-token');
  assert.equal(res.data.room.maxParticipants, 2, 'the client sizes its room from the stored seats');
  // ed-auth is an accepted editor co-organizer, not the room's creator, so the
  // seat comes from the held co-host seat.
  const order = ['access', 'read:event_co_organizers', 'standing', 'rpc:lynk_admit_event_cohost_atomic',
    'fishjam:peer', 'rpc:commit_lynk_rtc_peer', 'start:9:ed-auth'].map(h.at);
  assert.equal(h.at('rpc:lynk_admit_member_atomic'), -1, 'a co-organizer host does not take a guest seat');
  assert.equal(JSON.stringify(h.admitCalls), JSON.stringify([['lynk_admit_event_cohost_atomic', { p_room_id: 3, p_user_id: 'ed-auth' }]]));
  assert.ok(order.every((i) => i >= 0), JSON.stringify(h.log));
  assert.deepEqual([...order].sort((a, b) => a - b), order, `out of order: ${JSON.stringify(h.log)}`);
  assert.deepEqual(h.commits.map((t) => t.user_id), ['ed-auth']);
});

test('a host whose host check cannot be read gets no seat, no token and no start', async () => {
  const h = joinHarness({ hostReadFails: true });
  const res = await h.join();
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'internal_error');
  for (const step of [...SEAT_AND_MEDIA, 'standing']) assert.equal(h.at(step), -1, `${step} ran: ${JSON.stringify(h.log)}`);
  assert.equal(h.log.some((e) => e.startsWith('start:')), false);
  assert.equal(h.commits.length, 0);
});

test('a host refused on creator standing gets no seat, no token and no start', async () => {
  for (const actor of ['ed-auth', 'host-auth']) {
    const h = joinHarness({ actor, standing: 'refused' });
    const res = await h.join();
    assert.equal(res.error.detail.reason, 'suspended', actor);
    assert.ok(h.at('standing') > h.at('access'), actor);
    for (const step of SEAT_AND_MEDIA) assert.equal(h.at(step), -1, `${actor}: ${step} ran`);
    assert.equal(h.log.some((e) => e.startsWith('start:')), false, actor);
    assert.equal(h.commits.length, 0, actor);
  }
});

test('a guest who loses event access is refused before the host check, the seat and the token', async () => {
  const h = joinHarness({ actor: 'ann-auth', access: 'refused' });
  const res = await h.join();
  assert.equal(res.error.detail.reason, 'event_ticket_required');
  assert.deepEqual(h.log.filter((e) => !e.startsWith('rpc:check_rate_limit') && !e.startsWith('rpc:record_rate_limit') && e !== 'read:video_rooms'), ['access']);
  assert.equal(h.commits.length, 0);
});

test('a ticket holder joining takes a seat and a token but never starts the room or reads standing', async () => {
  const h = joinHarness({ actor: 'ann-auth' });
  const res = await h.join();
  assert.equal(res.ok, true);
  assert.equal(h.at('standing'), -1);
  assert.equal(h.log.some((e) => e.startsWith('start:')), false);
  assert.ok(h.at('rpc:lynk_admit_member_atomic') > h.at('access'));
  assert.deepEqual(h.commits.map((t) => t.user_id), ['ann-auth']);
});

test('a host join whose media fails stores no token and does not start the room', async () => {
  const h = joinHarness({ peerStatus: 500 });
  const res = await h.join();
  assert.equal(res.ok, false);
  assert.deepEqual([res.error.code, res.error.detail?.reason], ['conflict', 'media_unavailable']);
  assert.equal(h.commits.length, 0);
  assert.equal(h.log.some((e) => e.startsWith('start:')), false);
});

test('the database allocator alone decides capacity: no member count of its own, no seat past a refusal', async () => {
  // Five active rows against two seats. A handler that counted members itself
  // would refuse; only the atomic RPC's answer may decide.
  const crowded = Array.from({ length: 5 }, (_, i) => ({ room_id: 3, user_id: `m${i}`, status: 'active', role: 'participant' }));
  const admitted = joinHarness({ actor: 'ann-auth', members: crowded });
  assert.equal((await admitted.join()).ok, true);
  assert.equal(admitted.log.filter((e) => e === 'read:video_room_members').length, 1, 'only the caller\'s own membership row is read');
  assert.equal(admitted.log.some((e) => /^(insert|update):video_room_members$/.test(e)), false, 'seats are written only by the RPC');

  const full = joinHarness({ actor: 'ann-auth', admissions: [] });
  const refused = await full.join();
  assert.deepEqual([refused.error.code, refused.error.detail.reason, refused.error.detail.max], ['conflict', 'room_full', 2]);
  assert.deepEqual(full.log.filter((e) => e === 'rpc:lynk_admit_member_atomic' || e === 'rpc:release_stale_lynk_seats'),
    ['rpc:lynk_admit_member_atomic', 'rpc:release_stale_lynk_seats']);
  assert.equal(full.commits.length, 0);
  assert.equal(full.at('fishjam:peer'), -1);
});

test('a full room that frees an abandoned seat is asked once more, through the same RPC', async () => {
  const h = joinHarness({ actor: 'ann-auth', released: 1, admissions: [{ ok: false, reason: 'room_full', current: 2, max: 2 }, { ok: true, memberRole: 'participant' }] });
  assert.equal((await h.join()).ok, true);
  assert.deepEqual(h.log.filter((e) => e === 'rpc:lynk_admit_member_atomic' || e === 'rpc:release_stale_lynk_seats'),
    ['rpc:lynk_admit_member_atomic', 'rpc:release_stale_lynk_seats', 'rpc:lynk_admit_member_atomic']);
});

test('seat recovery only calls the two seat RPCs and never touches a table', async () => {
  const { admitWithSeatRecovery } = loadShared('lynk-seat-recovery.ts');
  const args = { p_room_id: 3, p_user_id: 'ann-auth', p_anonymous: false };
  for (const [answers, released, expected] of [
    [[{ ok: true }], 0, ['lynk_admit_member_atomic']],
    [[{ ok: false, reason: 'room_full' }], 0, ['lynk_admit_member_atomic', 'release_stale_lynk_seats']],
    [[{ ok: false, reason: 'room_full' }, { ok: true }], 2, ['lynk_admit_member_atomic', 'release_stale_lynk_seats', 'lynk_admit_member_atomic']],
    [[{ ok: false, reason: 'member_banned' }], 5, ['lynk_admit_member_atomic']],
  ]) {
    const calls = [];
    const db = new Proxy({
      rpc: async (name, body) => {
        calls.push(name);
        if (name === 'lynk_admit_member_atomic') assert.deepEqual(body, args);
        else assert.deepEqual({ ...body }, { p_room_id: 3 });
        return name === 'release_stale_lynk_seats' ? { data: released, error: null } : { data: answers.shift(), error: null };
      },
    }, { get: (target, key) => { if (key !== 'rpc' && key !== 'then') throw new Error(`seat recovery used db.${String(key)}`); return target[key]; } });
    await admitWithSeatRecovery(db, args);
    assert.deepEqual(calls, expected);
  }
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

test('lobby does not queue an unverified admission ticket holder', async () => {
  const h = harness({ event: { location_type: 'virtual' } });
  h.tables.identity_verifications = [];
  const result=await h.wait('ann-auth');
  assert.equal(result.status,403);
  assert.equal(result.body.reason,'verification_required');
  assert.equal(h.tables.event_lynk_waiting.length,0);
});

test('free event RSVP refuses an unverified member without issuing a ticket', async () => {
  const h = harness({ event: { location_type: 'virtual', ticketing_enabled: false, visibility: 'public' } });
  h.tables.identity_verifications = [];
  const result = await h.rsvp('new-auth');
  assert.equal(result.status,403);
  assert.equal(result.body.error.code,'verification_required');
  assert.equal(h.tables.tickets.some(t => t.user_id === 'new-auth'),false);
});

test('linked attendee identity gate fails before taking a seat or issuing a peer token', async () => {
  const h=joinHarness({actor:'ann-auth',privacyReady:false});
  const response=await h.join();
  assert.equal(response.ok,false);
  assert.equal(h.at('rpc:lynk_admit_member_atomic'),-1);
  assert.equal(h.at('fishjam:peer'),-1);
  assert.equal(h.commits.length,0);
});
