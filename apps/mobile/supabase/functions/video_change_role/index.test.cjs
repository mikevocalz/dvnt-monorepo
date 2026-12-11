// Runs the real video_change_role handler (index.ts, transpiled) against an
// in-memory video_rooms / video_room_members / video_room_events store.
// Session verification, member-handle resolution and the shared rate limiter
// are replaced at their module boundary. lynk_change_role_atomic is an
// in-memory stand-in that follows the SQL in
// migrations/20261210023309_lynk_seat_model.sql; the SQL itself, including
// the concurrent cases, is tested in scripts/test-lynk-seat-model.cjs.
// seat-model.test.cjs next to this file covers the rate limiter with the real
// helper. No network, no live database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOM = '00000000-0000-4000-8000-000000000003';
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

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
      const run = (mode) => {
        const key = `${op}:${table}`;
        state.hooks[key]?.();
        if (state.throws.has(key)) throw new Error(`fixture throw ${key}`);
        if (state.failures.has(key)) return { data: null, error: { message: `fixture failure ${key}` } };
        const rows = state.tables[table];
        const matches = rows.filter((row) => filters.every((match) => match(row)));
        if (op === 'insert') {
          rows.push({ id: rows.length + 1, ...patch });
          return { data: null, error: null };
        }
        if (op === 'update') {
          matches.forEach((row) => Object.assign(row, patch));
          return { data: null, error: null };
        }
        if (mode === 'single') {
          return matches.length === 1
            ? { data: copy(matches[0]), error: null }
            : { data: null, error: { code: 'PGRST116', message: 'not exactly one row' } };
        }
        return { data: matches.map(copy), error: null };
      };
      const query = {
        select: () => query,
        eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
        update: (value) => { op = 'update'; patch = value; return query; },
        insert: (value) => { op = 'insert'; patch = value; return query; },
        single: async () => run('single'),
        then: (resolve, reject) => Promise.resolve().then(() => run('many')).then(resolve, reject),
      };
      return query;
    },
    rpc: async (name, args) => {
      assert.ok(['lynk_change_role_atomic','lynk_set_audio_speaker'].includes(name));
      const key = `rpc:${name}`;
      state.touched.push(key);
      state.rpcs.push([name, { ...args }]);
      if (state.throws.has(key)) throw new Error(`fixture throw ${key}`);
      if (state.failures.has(key)) return { data: null, error: { message: `fixture failure ${key}` } };
      return { data: name === 'lynk_set_audio_speaker' ? state.stageResult : changeRoleAtomic(state.tables, args), error: null };
    },
  };
}

// Mirrors public.lynk_change_role_atomic: host check, one co-host seat (a
// co-host who left still holds it; kicked or banned frees it) and the write,
// in one call under the room lock.
function changeRoleAtomic(tables, { p_room_id, p_actor_id, p_target_id, p_new_role }) {
  if (p_actor_id === p_target_id) return { ok: false, reason: 'self_target' };
  const room = tables.video_rooms.find((r) => r.id === p_room_id);
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.status !== 'open') return { ok: false, reason: 'room_ended' };
  const members = tables.video_room_members.filter((m) => m.room_id === p_room_id);
  if (!members.some((m) => m.user_id === p_actor_id && m.status === 'active' && m.role === 'host')) {
    return { ok: false, reason: 'not_host' };
  }
  const target = members.find((m) => m.user_id === p_target_id);
  if (!target || ['kicked', 'banned'].includes(target.status)) return { ok: false, reason: 'target_not_member' };
  if (target.role === 'host') return { ok: false, reason: 'target_is_host' };
  if (target.role === p_new_role) return { ok: true, changed: false, oldRole: target.role, newRole: p_new_role };
  if (p_new_role === 'co-host') {
    if (target.status !== 'active') return { ok: false, reason: 'target_not_active' };
    if (members.some((m) => m.role === 'co-host' && !['kicked', 'banned'].includes(m.status) && m.user_id !== p_target_id)) {
      return { ok: false, reason: 'cohost_taken' };
    }
  } else if (target.status !== 'active' && target.role !== 'co-host') {
    return { ok: false, reason: 'target_not_active' };
  }
  const oldRole = target.role;
  target.role = p_new_role;
  return { ok: true, changed: true, oldRole, newRole: p_new_role };
}

function fixture({ actor = 'host-auth', session } = {}) {
  const state = {
    session: session ?? { ok: true, userId: actor },
    failures: new Set(), throws: new Set(), hooks: {}, touched: [], resolverCalls: [], rpcs: [], rateCalls: [],
    rateAllowed: true,
    tables: {
      video_rooms: [{ id: 3, uuid: ROOM, status: 'open' }],
      video_room_members: [
        { id: 10, room_id: 3, user_id: 'host-auth', role: 'host', status: 'active' },
        { id: 11, room_id: 3, user_id: 'cohost-auth', role: 'co-host', status: 'active' },
        { id: 12, room_id: 3, user_id: 'guest-auth', role: 'participant', status: 'active' },
        { id: 13, room_id: 3, user_id: 'anon-auth', role: 'participant', status: 'active' },
        { id: 14, room_id: 3, user_id: 'gone-auth', role: 'participant', status: 'left' },
      ],
      video_room_events: [],
    },
  };
  // Stand-in for _shared/room-member-handle.ts: `member:<row id>` names a row
  // of the given room, anything else passes through as an auth id.
  const resolveRoomMemberTarget = async (_db, roomId, target) => {
    state.resolverCalls.push({ roomId, target });
    const handle = /^member:(\d+)$/.exec(target);
    if (!handle) return target;
    const row = state.tables.video_room_members.find((m) => m.id === Number(handle[1]) && m.room_id === roomId);
    return row ? row.user_id : null;
  };
  const db = fakeDb(state);
  let handler;
  const requireFixture = (name) => {
    if (name.includes('supabase-js')) return { createClient: () => db };
    if (name.includes('verify-session')) return { verifySessionDetailed: async () => state.session };
    if (name.includes('room-member-handle')) return { resolveRoomMemberTarget };
    if (name.includes('db-rate-limit')) {
      return {
        consumeDbRateLimit: async (_db, actorId, bucket, max, windowSeconds) => {
          state.rateCalls.push({ actorId, bucket, max, windowSeconds });
          return { allowed: state.rateAllowed, error: null };
        },
      };
    }
    if (name.includes('zod')) return zod;
    throw new Error(`Unexpected import: ${name}`);
  };
  new Function('exports', 'require', 'Deno', 'console', code)(
    {}, requireFixture,
    { env: { get: () => 'fixture-placeholder' }, serve: (callback) => { handler = callback; } },
    { log() {}, error() {} },
  );
  const member = (userId) => state.tables.video_room_members.find((m) => m.user_id === userId);
  return {
    state,
    member,
    events: () => state.tables.video_room_events,
    async call(body, { method = 'POST', headers } = {}) {
      const response = await handler(new Request('https://fixture.invalid/video_change_role', {
        method,
        headers: headers ?? { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' },
        body: method === 'GET' || method === 'OPTIONS' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      }));
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
    },
  };
}

const promote = (targetUserId, newRole = 'co-host') => ({ roomId: ROOM, targetUserId, newRole });
const refusal = (got, code, message) => {
  assert.equal(got.status, 200);
  assert.deepEqual(got.body, { ok: false, error: { code, message } });
};
const snapshot = (room) => JSON.stringify(room.state.tables);

test('OPTIONS answers 204 with CORS headers and no body', async () => {
  const room = fixture();
  const got = await room.call(null, { method: 'OPTIONS' });
  assert.equal(got.status, 204);
  assert.equal(got.body, null);
  assert.equal(got.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  assert.deepEqual(room.state.touched, []);
});

test('a method other than POST is refused before any read', async () => {
  const room = fixture();
  refusal(await room.call(null, { method: 'GET' }), 'validation_error', 'Method not allowed');
  assert.deepEqual(room.state.touched, []);
});

test('a request without a Bearer header is unauthorized', async () => {
  for (const headers of [{}, { Authorization: 'Basic abc' }]) {
    const room = fixture();
    refusal(await room.call(promote('guest-auth'), { headers }), 'unauthorized', 'Missing or invalid Authorization header');
    assert.deepEqual(room.state.touched, []);
  }
});

test('an expired session and an invalid session get different messages', async () => {
  const expired = fixture({ session: { ok: false, reason: 'expired' } });
  refusal(await expired.call(promote('guest-auth')), 'unauthorized', 'Session expired');
  for (const reason of ['invalid', 'missing']) {
    const invalid = fixture({ session: { ok: false, reason } });
    refusal(await invalid.call(promote('guest-auth')), 'unauthorized', 'Invalid or expired session');
    assert.deepEqual(invalid.state.touched, []);
  }
});

test('a body that is not JSON is a validation error', async () => {
  const room = fixture();
  refusal(await room.call('{not json'), 'validation_error', 'Invalid JSON body');
  assert.deepEqual(room.state.touched, []);
});

test('a bad room uuid, an empty target or an unknown role is refused and nothing is read', async () => {
  for (const body of [
    { roomId: 'room-3', targetUserId: 'guest-auth', newRole: 'co-host' },
    { roomId: ROOM, targetUserId: '', newRole: 'co-host' },
    { roomId: ROOM, targetUserId: 'guest-auth', newRole: 'host' },
    { roomId: ROOM, targetUserId: 'guest-auth', newRole: 'moderator' },
    { roomId: ROOM, newRole: 'co-host' },
  ]) {
    const room = fixture();
    const got = await room.call(body);
    assert.equal(got.body.ok, false, JSON.stringify(body));
    assert.equal(got.body.error.code, 'validation_error', JSON.stringify(body));
    assert.deepEqual(room.state.touched, [], JSON.stringify(body));
  }
});

test('the host cannot change their own role, by auth id or by their member handle', async () => {
  const byId = fixture();
  refusal(await byId.call(promote('host-auth', 'participant')), 'validation_error', 'Cannot change your own role');
  assert.deepEqual(byId.state.touched, [], 'refused before the room is read');

  const byHandle = fixture();
  const before = snapshot(byHandle);
  refusal(await byHandle.call(promote('member:10', 'participant')), 'validation_error', 'Cannot change your own role');
  assert.deepEqual(byHandle.state.resolverCalls, [{ roomId: 3, target: 'member:10' }], 'the handle is resolved in the room it names');
  assert.equal(snapshot(byHandle), before);
});

test('an unknown room is not_found', async () => {
  const room = fixture();
  refusal(await room.call({ ...promote('guest-auth'), roomId: '00000000-0000-4000-8000-0000000000ff' }), 'not_found', 'Room not found');
  assert.deepEqual(room.state.resolverCalls, []);
});

test('a handle that names no member of this room is not_found', async () => {
  const room = fixture();
  room.state.tables.video_room_members.push({ id: 40, room_id: 9, user_id: 'elsewhere-auth', role: 'participant', status: 'active' });
  for (const target of ['member:99', 'member:40']) {
    refusal(await room.call(promote(target)), 'not_found', 'User is not a member of this room');
  }
  assert.deepEqual(room.events(), []);
});

test('a room that is not open is a conflict and nothing changes', async () => {
  for (const status of ['ended', 'closed']) {
    const room = fixture();
    room.state.tables.video_rooms[0].status = status;
    const before = snapshot(room);
    refusal(await room.call(promote('guest-auth')), 'conflict', 'Room is no longer open');
    assert.equal(snapshot(room), before);
  }
});

test('only the host can change roles: a co-host or a participant actor is forbidden', async () => {
  for (const actor of ['cohost-auth', 'guest-auth', 'gone-auth', 'stranger-auth']) {
    const room = fixture({ actor });
    const before = snapshot(room);
    refusal(await room.call(promote('anon-auth')), 'forbidden', 'Only the host can change roles');
    assert.equal(snapshot(room), before, actor);
  }
});

test('a target who is not an active member is not_found', async () => {
  for (const target of ['gone-auth', 'stranger-auth']) {
    const room = fixture();
    const before = snapshot(room);
    refusal(await room.call(promote(target)), 'not_found', 'User is not an active member of this room');
    assert.equal(snapshot(room), before);
  }
});

test("the host's role cannot be changed by anyone", async () => {
  const room = fixture();
  room.state.tables.video_room_members.push({ id: 15, room_id: 3, user_id: 'second-host-auth', role: 'host', status: 'active' });
  const before = snapshot(room);
  refusal(await room.call(promote('second-host-auth', 'participant')), 'forbidden', "Cannot change the host's role");
  assert.equal(snapshot(room), before);
});

test('asking for the role a member already has returns changed false and writes nothing', async () => {
  for (const [target, role] of [['guest-auth', 'participant'], ['cohost-auth', 'co-host']]) {
    const room = fixture();
    const before = snapshot(room);
    const got = await room.call(promote(target, role));
    assert.deepEqual(got.body, { ok: true, data: { changed: false, role, message: 'User already has this role' } });
    assert.equal(snapshot(room), before);
  }
});

test('promoting a participant to co-host updates the row and records one role_changed event', async () => {
  const room = fixture();
  room.member('cohost-auth').role = 'participant'; // the one co-host seat is free
  const got = await room.call(promote('guest-auth'));
  assert.deepEqual(got.body, { ok: true, data: { changed: true, targetUserId: 'guest-auth', role: 'co-host' } });
  assert.equal(room.member('guest-auth').role, 'co-host');
  assert.equal(room.member('anon-auth').role, 'participant', 'no other member changes');
  assert.deepEqual(room.events(), [{
    id: 1, room_id: 3, type: 'role_changed', actor_id: 'host-auth', target_id: 'guest-auth',
    payload: { oldRole: 'participant', newRole: 'co-host' },
  }]);
});

test('promoting by member handle changes the resolved row and echoes the handle, never the auth id', async () => {
  const room = fixture();
  room.state.tables.video_room_members.find((m) => m.id === 11).role = 'participant';
  const got = await room.call(promote('member:13'));
  assert.deepEqual(got.body, { ok: true, data: { changed: true, targetUserId: 'member:13', role: 'co-host' } });
  assert.doesNotMatch(JSON.stringify(got.body), /anon-auth/);
  assert.equal(room.member('anon-auth').role, 'co-host');
  assert.equal(room.events().length, 1);
  assert.equal(room.events()[0].target_id, 'anon-auth');
});

test('demoting a co-host to participant updates the row and records the old and new role', async () => {
  const room = fixture();
  const got = await room.call(promote('cohost-auth', 'participant'));
  assert.deepEqual(got.body, { ok: true, data: { changed: true, targetUserId: 'cohost-auth', role: 'participant' } });
  assert.equal(room.member('cohost-auth').role, 'participant');
  assert.deepEqual(room.events().map((e) => [e.type, e.target_id, e.payload]),
    [['role_changed', 'cohost-auth', { oldRole: 'co-host', newRole: 'participant' }]]);
});

test('a failed role update is internal_error and records no event', async () => {
  const room = fixture();
  room.state.failures.add('rpc:lynk_change_role_atomic');
  refusal(await room.call(promote('guest-auth')), 'internal_error', 'Failed to change role');
  assert.equal(room.member('guest-auth').role, 'participant');
  assert.deepEqual(room.events(), []);
});

test('an exception anywhere in the handler is internal_error', async () => {
  for (const key of ['select:video_rooms', 'rpc:lynk_change_role_atomic', 'insert:video_room_events']) {
    const room = fixture();
    room.member('cohost-auth').role = 'participant'; // reach the event insert
    room.state.throws.add(key);
    refusal(await room.call(promote('guest-auth')), 'internal_error', 'An unexpected error occurred');
    assert.deepEqual(room.events(), [], key);
  }
});

// WS-3 (seat model) changed these. They were pinned as "WS-3 will flip" in
// WS-7a; each now asserts the fixed behaviour.

test('a target who has left cannot be made co-host: the status check and the write are one locked call', async () => {
  // audit.md line 191: the old handler checked membership, then updated with
  // no status guard. The check and the write now run in lynk_change_role_atomic.
  const room = fixture();
  room.member('cohost-auth').role = 'participant';
  room.member('guest-auth').status = 'left';
  const before = snapshot(room);
  refusal(await room.call(promote('guest-auth')), 'not_found', 'User is not an active member of this room');
  assert.equal(snapshot(room), before);
  assert.deepEqual(room.state.rpcs.map(([name]) => name), ['lynk_change_role_atomic']);
  assert.ok(!room.state.touched.includes('video_room_members'), 'the handler writes no member row itself');
});

test('one co-host per Lynk: a second promotion is a conflict, a co-host who left keeps the seat', async () => {
  // audit.md line 47: the old handler promoted without counting.
  const room = fixture();
  const before = snapshot(room);
  refusal(await room.call(promote('guest-auth')), 'conflict', 'This Lynk already has a co-host');
  assert.equal(snapshot(room), before);

  room.member('cohost-auth').status = 'left';
  refusal(await room.call(promote('anon-auth')), 'conflict', 'This Lynk already has a co-host');

  room.member('cohost-auth').status = 'kicked';
  assert.equal((await room.call(promote('anon-auth'))).body.data.changed, true, 'a removed co-host frees the seat');
  const cohosts = room.state.tables.video_room_members.filter((m) => m.status === 'active' && m.role === 'co-host');
  assert.deepEqual(cohosts.map((m) => m.user_id), ['anon-auth']);
});

test('a rate-limited host is refused before the room is read', async () => {
  const room = fixture();
  room.state.rateAllowed = false;
  refusal(await room.call(promote('guest-auth')), 'rate_limited', 'Too many role changes. Try again in a minute.');
  assert.deepEqual(room.state.rateCalls, [{ actorId: 'host-auth', bucket: 'lynk_change_role', max: 20, windowSeconds: 60 }]);
  assert.deepEqual(room.state.touched, []);
});

test('audio speak and return-to-audience use the stage RPC and publish the resulting role', async () => {
  const room = fixture();
  for (const [command, oldRole, newRole] of [['speaker','participant','speaker'], ['listener','speaker','participant']]) {
    room.state.stageResult = {ok:true, changed:true, oldRole, newRole};
    const response = await room.call({ roomId: ROOM, targetUserId: 'member:13', newRole: command });
    assert.deepEqual(response.body, {ok:true,data:{changed:true,targetUserId:'member:13',role:newRole}});
    assert.deepEqual(room.state.rpcs.at(-1),['lynk_set_audio_speaker',{
      p_room_id:3,p_actor_id:'host-auth',p_target_id:'anon-auth',p_allow:command==='speaker',
    }]);
    assert.deepEqual(room.state.tables.video_room_events.at(-1).payload,{oldRole,newRole});
  }
});
