// Runs the real video_leave_room handler (index.ts, transpiled) against an
// in-memory room store. Session verification is replaced at its module
// boundary. For fishjam-webrtc rooms the real _shared/lynk-rtc-media.ts runs
// against a recording fetch, so the provider DELETEs are checked as sent.
// No network, no live database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOM = '00000000-0000-4000-8000-000000000004';
const transpile = (file) => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const code = transpile(path.join(__dirname, 'index.ts'));
const rtcCode = transpile(path.join(__dirname, '../_shared/lynk-rtc-media.ts'));

// The handler imports zod@3.22.4 from deno.land. CI provides zod 3 through
// NODE_PATH; a workspace that only has zod 4 gets its bundled v3 API.
function loadZod3() {
  const bases = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
  for (const base of bases) {
    try {
      let dir = path.dirname(require.resolve('zod', { paths: [base] }));
      while (!fs.existsSync(path.join(dir, 'package.json'))) dir = path.dirname(dir);
      if (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version.startsWith('3.')) {
        return require(require.resolve('zod', { paths: [base] }));
      }
    } catch { /* not in this NODE_PATH entry */ }
  }
  return require('zod/v3');
}
const zod = loadZod3();

function fakeDb(state) {
  const copy = (row) => ({ ...row, payload: row.payload && { ...row.payload } });
  return {
    from(table) {
      state.touched.push(table);
      const filters = [];
      let op = 'select';
      let patch;
      let returning = false;
      let head = false;
      const run = (mode) => {
        const key = `${op}:${table}`;
        state.hooks[key]?.(patch);
        if (state.throws.has(key)) throw new Error(`fixture throw ${key}`);
        const failure = state.failures.get(key);
        if (failure && failure(patch)) return { data: null, count: null, error: { message: `fixture failure ${key}` } };
        const rows = state.tables[table];
        const matches = rows.filter((row) => filters.every((match) => match(row)));
        if (op === 'insert') {
          rows.push({ id: rows.length + 1, ...patch });
          return { data: null, error: null };
        }
        if (op === 'update') matches.forEach((row) => Object.assign(row, patch));
        if (op === 'update' && !returning) return { data: null, error: null };
        if (head) return { data: null, count: matches.length, error: null };
        if (mode === 'single') {
          return matches.length === 1
            ? { data: copy(matches[0]), error: null }
            : { data: null, error: { code: 'PGRST116', message: 'not exactly one row' } };
        }
        if (mode === 'maybeSingle') {
          return matches.length > 1
            ? { data: null, error: { code: 'PGRST116', message: 'more than one row' } }
            : { data: matches[0] ? copy(matches[0]) : null, error: null };
        }
        return { data: matches.map(copy), error: null };
      };
      const query = {
        select: (_columns, options) => {
          if (op === 'update') returning = true;
          if (options?.head) head = true;
          return query;
        },
        eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
        is: (key, value) => { filters.push((row) => row[key] === value); return query; },
        in: (key, values) => { filters.push((row) => values.includes(row[key])); return query; },
        update: (value) => { op = 'update'; patch = value; return query; },
        insert: (value) => { op = 'insert'; patch = value; return query; },
        single: async () => run('single'),
        maybeSingle: async () => run('maybeSingle'),
        then: (resolve, reject) => Promise.resolve().then(() => run('many')).then(resolve, reject),
      };
      return query;
    },
    rpc: async (name, args) => {
      if (name === 'lynk_event_room_held_open') {
        // Tested against real migrations in scripts/test-sneaky-lynk-event-seats.cjs.
        state.heldOpenCalls.push(args);
        return state.heldOpen === 'error'
          ? { data: null, error: { message: 'fixture offline' } }
          : { data: state.heldOpen, error: null };
      }
      assert.equal(name, 'count_active_participants');
      state.countCalls.push(args);
      if (state.countOverride !== undefined) return { data: state.countOverride, error: null };
      const n = state.tables.video_room_members.filter((m) => m.room_id === args.p_room_id && m.status === 'active').length;
      return { data: n, error: null };
    },
  };
}

function fixture({ actor = 'guest-auth', session, rtc = false, members } = {}) {
  const state = {
    session: session ?? { ok: true, userId: actor },
    failures: new Map(), throws: new Set(), hooks: {}, touched: [], countCalls: [], fetches: [], rateCalls: [],
    rateAllowed: true, heldOpen: false, heldOpenCalls: [],
    providerStatus: () => 204,
    countOverride: undefined,
    tables: {
      video_rooms: [{
        id: 4, uuid: ROOM, status: 'open', participant_count: 9, ended_at: null,
        media_transport: rtc ? 'fishjam-webrtc' : null, fishjam_room_id: rtc ? 'fj-room-4' : null,
      }],
      video_room_members: members ?? [
        { id: 20, room_id: 4, user_id: 'host-auth', role: 'host', status: 'active', hand_raised: false, rtc_peer_id: rtc ? 'peer-host' : null },
        { id: 21, room_id: 4, user_id: 'guest-auth', role: 'participant', status: 'active', hand_raised: true, rtc_peer_id: rtc ? 'peer-guest' : null },
        { id: 22, room_id: 4, user_id: 'other-auth', role: 'participant', status: 'active', hand_raised: false, rtc_peer_id: rtc ? 'peer-other' : null },
      ],
      video_room_tokens: [
        { id: 1, room_id: 4, user_id: 'guest-auth', revoked_at: null },
        { id: 2, room_id: 4, user_id: 'guest-auth', revoked_at: '2026-01-01T00:00:00.000Z' },
        { id: 3, room_id: 4, user_id: 'other-auth', revoked_at: null },
        { id: 4, room_id: 9, user_id: 'guest-auth', revoked_at: null },
      ],
      video_room_events: [],
    },
  };
  const fetchFake = async (url, options) => {
    state.fetches.push({ url, method: options.method, authorization: options.headers.Authorization });
    const status = state.providerStatus(url);
    if (status === 'network') throw new Error('fixture provider offline');
    return { ok: status >= 200 && status < 300, status };
  };
  const rtcModule = {};
  new Function('exports', 'require', 'fetch', rtcCode)(rtcModule, (name) => { throw new Error(`Unexpected import: ${name}`); }, fetchFake);
  const db = fakeDb(state);
  let handler;
  const env = { SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service', FISHJAM_APP_ID: 'fixture-app', FISHJAM_API_KEY: 'fixture-key' };
  const requireFixture = (name) => {
    if (name.includes('supabase-js')) return { createClient: () => db };
    if (name.includes('verify-session')) return { verifySessionDetailed: async () => state.session };
    if (name.includes('lynk-rtc-media')) return rtcModule;
    if (name.includes('/rate-limit')) {
      return {
        checkRateLimit: (key, bucket, options) => {
          state.rateCalls.push({ key, bucket, ...options });
          return { allowed: state.rateAllowed };
        },
      };
    }
    if (name.includes('zod')) return zod;
    throw new Error(`Unexpected import: ${name}`);
  };
  new Function('exports', 'require', 'Deno', 'console', code)(
    {}, requireFixture,
    { env: { get: (key) => env[key] }, serve: (callback) => { handler = callback; } },
    { log() {}, error() {} },
  );
  const tables = state.tables;
  return {
    state,
    room: () => tables.video_rooms[0],
    member: (userId) => tables.video_room_members.find((m) => m.user_id === userId),
    events: (type) => tables.video_room_events.filter((e) => !type || e.type === type),
    async leave(body = { roomId: ROOM }, { method = 'POST', headers } = {}) {
      const response = await handler(new Request('https://fixture.invalid/video_leave_room', {
        method,
        headers: headers ?? { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' },
        body: method === 'GET' || method === 'OPTIONS' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      }));
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
  };
}

const left = (remainingParticipants, roomEnded = false) => ({ ok: true, data: { left: true, roomEnded, remainingParticipants } });
const member = (id, user_id, role, extra = {}) => ({ id, room_id: 4, user_id, role, status: 'active', hand_raised: false, rtc_peer_id: null, ...extra });

test('OPTIONS is 204, other methods and missing auth are refused before any read', async () => {
  const room = fixture();
  assert.equal((await room.leave(null, { method: 'OPTIONS' })).status, 204);
  assert.deepEqual((await room.leave(null, { method: 'GET' })).body,
    { ok: false, error: { code: 'validation_error', message: 'Method not allowed' } });
  assert.deepEqual((await room.leave(undefined, { headers: {} })).body,
    { ok: false, error: { code: 'unauthorized', message: 'Missing or invalid Authorization header' } });
  for (const [reason, message] of [['expired', 'Session expired'], ['invalid', 'Invalid or expired session']]) {
    const denied = fixture({ session: { ok: false, reason } });
    assert.deepEqual((await denied.leave()).body, { ok: false, error: { code: 'unauthorized', message } });
  }
  assert.equal((await room.leave('{oops')).body.error.message, 'Invalid JSON body');
  assert.equal((await room.leave({ roomId: 'room-4' })).body.error.code, 'validation_error');
  assert.deepEqual(room.state.touched, []);
});

test('an unknown room is not_found', async () => {
  const room = fixture();
  assert.deepEqual((await room.leave({ roomId: '00000000-0000-4000-8000-0000000000ff' })).body,
    { ok: false, error: { code: 'not_found', message: 'Room not found' } });
  assert.deepEqual(room.state.touched, ['video_rooms']);
});

test('a room that already ended returns roomEnded true and writes nothing', async () => {
  const room = fixture();
  room.room().status = 'ended';
  const before = JSON.stringify(room.state.tables);
  assert.deepEqual((await room.leave()).body, { ok: true, data: { left: true, roomEnded: true } });
  assert.equal(JSON.stringify(room.state.tables), before);
  assert.deepEqual(room.state.touched, ['video_rooms']);
});

test('a guest leaving while the host stays marks the guest left and does not end the room', async () => {
  const room = fixture();
  assert.deepEqual((await room.leave()).body, left(2));
  const guest = room.member('guest-auth');
  assert.equal(guest.status, 'left');
  assert.equal(guest.hand_raised, false, 'a raised hand is lowered on leave');
  assert.ok(!Number.isNaN(Date.parse(guest.left_at)));
  assert.equal(room.member('host-auth').status, 'active');
  assert.equal(room.member('other-auth').status, 'active');
  assert.equal(room.room().status, 'open');
  assert.deepEqual(room.events('room_ended'), []);
});

test('participant_count is rewritten from count_active_participants, not from the stale column', async () => {
  const room = fixture();
  assert.equal(room.room().participant_count, 9);
  await room.leave();
  assert.deepEqual(room.state.countCalls, [{ p_room_id: 4 }]);
  assert.equal(room.room().participant_count, 2);

  const counted = fixture();
  counted.state.countOverride = 5;
  assert.deepEqual((await counted.leave()).body, left(5));
  assert.equal(counted.room().participant_count, 5);

  const unknown = fixture();
  unknown.state.countOverride = null;
  assert.deepEqual((await unknown.leave()).body, left(0, true), 'a null count is treated as zero');
});

test('member_left is recorded with the leaver as actor and the remaining count', async () => {
  const room = fixture();
  await room.leave();
  assert.deepEqual(room.events('member_left'), [{
    id: 1, room_id: 4, type: 'member_left', actor_id: 'guest-auth', payload: { remainingParticipants: 2 },
  }]);
});

test("only the leaver's unrevoked tokens in this room are revoked", async () => {
  const room = fixture();
  await room.leave();
  const [mine, alreadyRevoked, theirs, otherRoom] = room.state.tables.video_room_tokens;
  assert.ok(!Number.isNaN(Date.parse(mine.revoked_at)));
  assert.equal(alreadyRevoked.revoked_at, '2026-01-01T00:00:00.000Z', 'an earlier revocation keeps its time');
  assert.equal(theirs.revoked_at, null);
  assert.equal(otherRoom.revoked_at, null);
});

test('the last participant leaving ends the room with reason all_participants_left', async () => {
  const room = fixture({ actor: 'host-auth', members: [member(20, 'host-auth', 'host')] });
  assert.deepEqual((await room.leave()).body, left(0, true));
  assert.equal(room.room().status, 'ended');
  assert.equal(room.room().participant_count, 0);
  assert.ok(!Number.isNaN(Date.parse(room.room().ended_at)));
  assert.deepEqual(room.events('room_ended').map((e) => [e.actor_id, e.payload]), [['host-auth', { reason: 'all_participants_left' }]]);
  assert.deepEqual(room.events().map((e) => e.type), ['member_left', 'room_ended']);
});

test('the host leaving while guests remain and no co-host is active ends the room with no_active_host', async () => {
  const room = fixture({ actor: 'host-auth' });
  room.state.tables.video_room_members.push(member(23, 'old-cohost-auth', 'co-host', { status: 'left' }));
  assert.deepEqual((await room.leave()).body, left(2, true));
  assert.equal(room.room().status, 'ended');
  assert.equal(room.room().participant_count, 0);
  assert.deepEqual(room.events('room_ended').map((e) => e.payload), [{ reason: 'no_active_host' }]);
});

test('the host leaving while an active co-host remains does not end the room', async () => {
  const room = fixture({ actor: 'host-auth' });
  room.state.tables.video_room_members.push(member(23, 'cohost-auth', 'co-host'));
  assert.deepEqual((await room.leave()).body, left(3));
  assert.equal(room.room().status, 'open');
  assert.equal(room.room().participant_count, 3);
  assert.deepEqual(room.events('room_ended'), []);
});

test('a failed host-count query does not end the room for no_active_host', async () => {
  const room = fixture({ actor: 'host-auth' });
  room.state.failures.set('select:video_room_members', () => true);
  assert.deepEqual((await room.leave()).body, left(2));
  assert.equal(room.room().status, 'open');
  assert.deepEqual(room.events('room_ended'), []);
});

test('the end is guarded on status open: an RTC room ended by someone else in between is not ended twice', async () => {
  const room = fixture({ actor: 'host-auth', rtc: true, members: [member(20, 'host-auth', 'host', { rtc_peer_id: 'peer-host' })] });
  room.state.hooks['update:video_rooms'] = (patch) => {
    if (patch.status !== 'ended') return;
    Object.assign(room.room(), { status: 'ended', ended_at: '2026-12-01T00:00:00.000Z' });
    room.state.tables.video_room_events.push({ id: 99, room_id: 4, type: 'room_ended', actor_id: 'other-auth', payload: { reason: 'host_ended' } });
  };
  assert.deepEqual((await room.leave()).body, left(0, false));
  assert.equal(room.room().ended_at, '2026-12-01T00:00:00.000Z', 'the earlier end time is kept');
  assert.deepEqual(room.events('room_ended').map((e) => e.id), [99], 'no second room_ended event');
  assert.deepEqual(room.state.fetches.map((f) => f.url), ['https://fishjam.io/api/v1/connect/fixture-app/room/fj-room-4/peer/peer-host'],
    'the leaver is revoked, the room is not closed a second time');
});

test('on a non-RTC room a leave that loses the end race writes no second room_ended', async () => {
  // Flipped by WS-3 (pinned as "WS-3 will flip" in WS-7a). The auto-end now
  // reads back the row it changed for every transport, so only the call that
  // moved the room from open to ended reports the end and writes room_ended.
  const room = fixture({ actor: 'host-auth', members: [member(20, 'host-auth', 'host')] });
  room.state.hooks['update:video_rooms'] = (patch) => {
    if (patch.status !== 'ended') return;
    Object.assign(room.room(), { status: 'ended', ended_at: '2026-12-01T00:00:00.000Z' });
    room.state.tables.video_room_events.push({ id: 99, room_id: 4, type: 'room_ended', actor_id: 'other-auth', payload: { reason: 'host_ended' } });
  };
  assert.deepEqual((await room.leave()).body, left(0, false));
  assert.equal(room.room().ended_at, '2026-12-01T00:00:00.000Z', 'the guarded update did not rewrite the room');
  assert.deepEqual(room.events('room_ended').map((e) => e.actor_id), ['other-auth'], 'only the winning end is recorded');
});

test('RTC room: the leaver\'s peer is revoked at the provider with the server key', async () => {
  const room = fixture({ rtc: true });
  assert.deepEqual((await room.leave()).body, left(2));
  assert.deepEqual(room.state.fetches, [{
    url: 'https://fishjam.io/api/v1/connect/fixture-app/room/fj-room-4/peer/peer-guest',
    method: 'DELETE', authorization: 'Bearer fixture-key',
  }]);
  assert.equal(room.member('guest-auth').status, 'left');
});

test('RTC room: an auto-end closes the provider room after revoking the last peer', async () => {
  const room = fixture({ actor: 'host-auth', rtc: true, members: [member(20, 'host-auth', 'host', { rtc_peer_id: 'peer-host' })] });
  assert.deepEqual((await room.leave()).body, left(0, true));
  assert.deepEqual(room.state.fetches.map((f) => [f.method, f.url]), [
    ['DELETE', 'https://fishjam.io/api/v1/connect/fixture-app/room/fj-room-4/peer/peer-host'],
    ['DELETE', 'https://fishjam.io/api/v1/connect/fixture-app/room/fj-room-4'],
  ]);
  assert.equal(room.room().status, 'ended');
});

test('RTC room: a provider that already forgot the peer (404) still confirms the disconnect', async () => {
  const room = fixture({ rtc: true });
  room.state.providerStatus = () => 404;
  assert.deepEqual((await room.leave()).body, left(2));
});

test('RTC room: a failed peer revocation is internal_error, after the membership and tokens are already updated', async () => {
  for (const status of [500, 'network']) {
    const room = fixture({ rtc: true });
    room.state.providerStatus = () => status;
    assert.deepEqual((await room.leave()).body,
      { ok: false, error: { code: 'internal_error', message: 'Video disconnect could not be confirmed' } }, String(status));
    assert.equal(room.member('guest-auth').status, 'left');
    assert.equal(room.events('member_left').length, 1);
  }
});

test('RTC room: a failed provider room close on auto-end is internal_error, with the room ended in the database', async () => {
  const room = fixture({ actor: 'host-auth', rtc: true, members: [member(20, 'host-auth', 'host', { rtc_peer_id: 'peer-host' })] });
  room.state.providerStatus = (url) => (url.endsWith('/room/fj-room-4') ? 500 : 204);
  assert.deepEqual((await room.leave()).body,
    { ok: false, error: { code: 'internal_error', message: 'Video disconnect could not be confirmed' } });
  assert.equal(room.room().status, 'ended');
  assert.equal(room.events('room_ended').length, 1);
});

test('RTC room: a failed membership update is internal_error and nothing else runs', async () => {
  // WS-3: a Lynk leave whose membership write failed stops before the recount,
  // the event, the token revoke and the provider call, so the client retries.
  const room = fixture({ rtc: true });
  room.state.failures.set('update:video_room_members', () => true);
  assert.deepEqual((await room.leave()).body,
    { ok: false, error: { code: 'internal_error', message: 'Could not leave the room. Try again.' } });
  assert.deepEqual(room.state.fetches, []);
  assert.deepEqual(room.state.countCalls, []);
  assert.deepEqual(room.events('member_left'), []);
});

test('a non-RTC room never calls the media provider', async () => {
  const room = fixture({ actor: 'host-auth', members: [member(20, 'host-auth', 'host')] });
  await room.leave();
  assert.deepEqual(room.state.fetches, []);
});

test('an exception in the handler is internal_error', async () => {
  const room = fixture();
  room.state.throws.add('select:video_rooms');
  assert.deepEqual((await room.leave()).body,
    { ok: false, error: { code: 'internal_error', message: 'An unexpected error occurred' } });
});

test('a caller who is not a member gets left false and nothing is written', async () => {
  // Flipped by WS-3. audit.md line 191: the old handler recounted and wrote
  // member_left without checking that a membership row changed.
  const room = fixture({ actor: 'stranger-auth' });
  const got = (await room.leave()).body;
  assert.deepEqual(got, { ok: true, data: { left: false, roomEnded: false, remainingParticipants: 9 } });
  assert.deepEqual(room.events(), []);
  assert.equal(room.room().participant_count, 9, 'participant_count is untouched');
  assert.deepEqual(room.state.countCalls, [], 'no recount');
  assert.ok(room.state.tables.video_room_members.every((m) => m.status === 'active'), 'no membership changed');
});

test('a non-member posting leave to a room with no active host does not end it', async () => {
  // Flipped by WS-3.
  const room = fixture({ actor: 'stranger-auth', members: [member(21, 'guest-auth', 'participant')] });
  assert.deepEqual((await room.leave()).body.data.roomEnded, false);
  assert.equal(room.room().status, 'open');
  assert.deepEqual(room.events(), []);
});

test('a Lynk leave is rate limited per member and room; a personal call is not', async () => {
  const room = fixture();
  room.state.rateAllowed = false;
  assert.deepEqual((await room.leave()).body,
    { ok: false, error: { code: 'rate_limited', message: 'Too many leave requests. Try again shortly.' } });
  assert.deepEqual(room.state.rateCalls, [{ key: `guest-auth:${ROOM}`, bucket: 'video_leave_room', maxRequests: 10, windowMs: 60_000 }]);
  assert.ok(room.state.tables.video_room_members.every((m) => m.status === 'active'));

  const call = fixture();
  call.room().room_kind = 'call';
  call.state.rateAllowed = false;
  assert.equal((await call.leave()).body.ok, true);
  assert.deepEqual(call.state.rateCalls, []);
});

test('an event Lynk held open before its scheduled end is not auto-ended, and a failed schedule check keeps it open', async () => {
  for (const heldOpen of [true, 'error']) {
    const room = fixture({ actor: 'host-auth', members: [member(20, 'host-auth', 'host')] });
    room.state.heldOpen = heldOpen;
    assert.deepEqual((await room.leave()).body, left(0, false), String(heldOpen));
    assert.equal(room.room().status, 'open');
    assert.deepEqual(room.events('room_ended'), []);
    assert.deepEqual(room.state.heldOpenCalls, [{ p_room_id: 4 }]);
  }
  const plain = fixture({ actor: 'host-auth', members: [member(20, 'host-auth', 'host')] });
  assert.deepEqual((await plain.leave()).body, left(0, true), 'a room that is not held open still ends');
});
