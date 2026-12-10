// Actual video_leave_room handler with the real in-memory rate limiter and a
// synthetic database. No live writes, credentials or media sessions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const ROOM_ID = '00000000-0000-4000-8000-000000000003';
const transpile = (file) => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const code = transpile(`${__dirname}/index.ts`);
const rateLimitCode = transpile(`${__dirname}/../_shared/rate-limit.ts`);

function fixture({ roomKind = 'lynk', members, participantCount = 2, transport = 'moq', heldOpen = false } = {}) {
  const state = {
    actor: 'guest', trace: [], revokes: [], revokeResults: [], closes: [], beforeRoomEnd: null,
    tables: {
      video_rooms: [{ id: 5, uuid: ROOM_ID, status: 'open', room_kind: roomKind, media_transport: transport, fishjam_room_id: 'fixture-media-room', participant_count: participantCount }],
      video_room_members: members ?? [
        { id: 1, room_id: 5, user_id: 'host', role: 'host', status: 'active' },
        { id: 2, room_id: 5, user_id: 'guest', role: 'participant', status: 'active' },
      ],
      video_room_tokens: [{ room_id: 5, user_id: 'guest', revoked_at: null }],
      video_room_events: [],
    },
  };
  const db = {
    from(table) {
      let operation = 'read';
      let patch;
      let head = false;
      const filters = [];
      const run = () => {
        state.trace.push(`${operation}:${table}`);
        const matches = state.tables[table].filter((row) => filters.every((match) => match(row)));
        if (operation === 'update' && table === 'video_rooms' && patch.status === 'ended' && state.beforeRoomEnd) {
          state.beforeRoomEnd();
          state.beforeRoomEnd = null;
          const stillOpen = state.tables[table].filter((row) => filters.every((match) => match(row)));
          stillOpen.forEach((row) => Object.assign(row, patch));
          return Promise.resolve({ data: stillOpen[0] ? { ...stillOpen[0] } : null, error: null });
        }
        if (operation === 'update') matches.forEach((row) => Object.assign(row, patch));
        if (operation === 'insert') {
          state.tables[table].push({ ...patch });
          return Promise.resolve({ data: null, error: null });
        }
        if (head) return Promise.resolve({ data: null, count: matches.length, error: null });
        return Promise.resolve({ data: matches[0] ? { ...matches[0] } : null, error: null });
      };
      const query = {
        select: (_cols, opts) => { head = !!opts?.head; return query; },
        eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
        is: (key, value) => { filters.push((row) => (row[key] ?? null) === value); return query; },
        in: (key, values) => { filters.push((row) => values.includes(row[key])); return query; },
        update: (value) => { operation = 'update'; patch = value; return query; },
        insert: (value) => { operation = 'insert'; patch = value; return query; },
        single: run, maybeSingle: run,
        then: (resolve, reject) => run().then(resolve, reject),
      };
      return query;
    },
    rpc: async (name, input) => {
      state.trace.push(`rpc:${name}`);
      // lynk_event_room_held_open is tested against real migrations in
      // scripts/test-sneaky-lynk-event-seats.cjs; here it is scripted.
      if (name === 'lynk_event_room_held_open') {
        assert.deepEqual(input, { p_room_id: 5 });
        return heldOpen === 'error' ? { data: null, error: { message: 'offline' } } : { data: heldOpen, error: null };
      }
      assert.equal(name, 'count_active_participants');
      return {
        data: state.tables.video_room_members.filter((m) => m.room_id === input.p_room_id && m.status === 'active').length,
        error: null,
      };
    },
  };
  let handler;
  const load = (source, extra = {}) => {
    const exports = {};
    new Function('exports', 'require', 'Deno', 'console', source)(
      exports, extra.require, extra.Deno, { log() {}, error() {}, warn() {} });
    return exports;
  };
  const rateLimit = load(rateLimitCode);
  const requireFixture = (name) => {
    if (name.includes('supabase-js')) return { createClient: () => db };
    if (name.includes('verify-session')) return { verifySessionDetailed: async () => ({ ok: true, userId: state.actor }) };
    if (name.includes('rate-limit')) return rateLimit;
    if (name.includes('lynk-rtc-media')) {
      return {
        LYNK_RTC_TRANSPORT: 'fishjam-webrtc',
        revokeLynkRtcPeer: async (_provider, roomId, peerId) => {
          state.revokes.push([roomId, peerId]);
          return state.revokeResults.length ? state.revokeResults.shift() : true;
        },
        closeLynkRtcRoom: async (_provider, roomId) => { state.closes.push(roomId); return true; },
      };
    }
    if (name.includes('zod')) return require('zod');
    throw new Error(`Unexpected import; live access forbidden: ${name}`);
  };
  load(code, {
    require: requireFixture,
    Deno: { env: { get: () => 'fixture-placeholder' }, serve: (callback) => { handler = callback; } },
  });
  return {
    state,
    async leave(actor = state.actor) {
      state.actor = actor;
      const response = await handler(new Request('https://fixture.invalid/video_leave_room', {
        method: 'POST',
        headers: { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: ROOM_ID }),
      }));
      return response.json();
    },
  };
}

test('a leave that changed a membership row records the departure', async () => {
  const room = fixture();
  const result = await room.leave('guest');
  assert.equal(result.ok, true);
  assert.equal(result.data.left, true);
  assert.equal(result.data.remainingParticipants, 1);
  assert.equal(room.state.tables.video_room_events.length, 1);
  assert.ok(room.state.tables.video_room_tokens[0].revoked_at);
  assert.equal(room.state.tables.video_rooms[0].status, 'open');
});

test('a repeat leave returns early: no recount, event, token write or auto-end', async () => {
  const room = fixture();
  await room.leave('guest');
  const before = room.state.trace.length;
  const again = await room.leave('guest');
  assert.deepEqual(again, { ok: true, data: { left: false, roomEnded: false, remainingParticipants: 1 } });
  assert.deepEqual(room.state.trace.slice(before), ['read:video_rooms', 'update:video_room_members']);
  assert.equal(room.state.tables.video_room_events.length, 1);
});

test('a stranger leaving an empty-looking room does not end it', async () => {
  const room = fixture({
    members: [{ id: 1, room_id: 5, user_id: 'host', role: 'host', status: 'left' }],
    participantCount: 0,
  });
  const result = await room.leave('stranger');
  assert.equal(result.data.left, false);
  assert.equal(result.data.roomEnded, false);
  assert.equal(room.state.tables.video_rooms[0].status, 'open',
    'the host seat is held while the host is away; only a real departure can end the room');
  assert.equal(room.state.tables.video_room_events.length, 0);
});

test('leave is rate limited per member and room', async () => {
  const room = fixture();
  const results = [];
  for (let i = 0; i < 11; i += 1) results.push(await room.leave('limit-tester'));
  assert.ok(results.slice(0, 10).every((r) => r.ok));
  assert.equal(results[10].ok, false);
  assert.equal(results[10].error.code, 'rate_limited');
});

test('personal calls keep the earlier leave behaviour', async () => {
  const room = fixture({
    roomKind: 'call',
    members: [{ id: 1, room_id: 5, user_id: 'caller', role: 'host', status: 'left' }],
    participantCount: 0,
  });
  const result = await room.leave('caller');
  assert.equal(result.ok, true);
  assert.equal(result.data.roomEnded, true, 'an empty call is still ended by a leave');
  assert.equal(room.state.tables.video_rooms[0].status, 'ended');
});

test('only the leave that ended the room writes room_ended', async () => {
  const room = fixture({
    members: [{ id: 1, room_id: 5, user_id: 'host', role: 'host', status: 'active' }],
    participantCount: 1,
  });
  // Another request ends the room between this leave's recount and its end.
  room.state.beforeRoomEnd = () => { room.state.tables.video_rooms[0].status = 'ended'; };
  const result = await room.leave('host');
  assert.equal(result.data.left, true);
  assert.equal(result.data.roomEnded, false);
  assert.deepEqual(room.state.tables.video_room_events.map((e) => e.type), ['member_left']);
});

test('a failed media revoke is retried by the next leave, then not again', async () => {
  const room = fixture({
    transport: 'fishjam-webrtc',
    members: [
      { id: 1, room_id: 5, user_id: 'host', role: 'host', status: 'active', rtc_peer_id: 'peer-host' },
      { id: 2, room_id: 5, user_id: 'guest', role: 'participant', status: 'active', rtc_peer_id: 'peer-guest' },
    ],
  });
  room.state.revokeResults.push(false);
  const first = await room.leave('guest');
  assert.equal(first.ok, false);
  assert.equal(first.error.code, 'internal_error');
  assert.equal(room.state.tables.video_room_members[1].status, 'left');
  assert.equal(room.state.tables.video_room_members[1].rtc_revoked_at, undefined);

  const retry = await room.leave('guest');
  assert.equal(retry.ok, true);
  assert.equal(retry.data.left, false);
  assert.deepEqual(room.state.revokes, [['fixture-media-room', 'peer-guest'], ['fixture-media-room', 'peer-guest']]);
  assert.ok(room.state.tables.video_room_members[1].rtc_revoked_at, 'the confirmed revoke is recorded');
  assert.equal(room.state.tables.video_room_events.length, 1, 'the retry writes no second member_left');

  await room.leave('guest');
  assert.equal(room.state.revokes.length, 2, 'a recorded revoke is not repeated');
});

test('a Sneaky Lynk event room stays open before its scheduled end when the last host leaves', async () => {
  for (const heldOpen of [true, 'error']) {
    const room = fixture({ heldOpen });
    const result = await room.leave('host');
    assert.equal(result.ok, true);
    assert.equal(result.data.roomEnded, false, String(heldOpen));
    assert.equal(room.state.tables.video_rooms[0].status, 'open');
    assert.equal(room.state.tables.video_room_events.some((e) => e.type === 'room_ended'), false);
    assert.ok(room.state.trace.includes('rpc:lynk_event_room_held_open'));
  }
  const ordinary = fixture({ heldOpen: false });
  assert.equal((await ordinary.leave('host')).data.roomEnded, true, 'other rooms still end when no host is left');
});
