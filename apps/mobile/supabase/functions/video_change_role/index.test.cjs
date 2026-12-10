// Runs the real video_change_role handler (index.ts, transpiled) against an
// in-memory video_rooms / video_room_members / video_room_events store.
// Session verification and member-handle resolution are replaced at their
// module boundary. No network, no live database.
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
      assert.equal(name, 'get_user_room_role');
      const member = state.tables.video_room_members.find((row) =>
        row.user_id === args.p_user_id && row.room_id === args.p_room_id && row.status === 'active');
      return { data: member?.role ?? null, error: null };
    },
  };
}

function fixture({ actor = 'host-auth', session } = {}) {
  const state = {
    session: session ?? { ok: true, userId: actor },
    failures: new Set(), throws: new Set(), hooks: {}, touched: [], resolverCalls: [],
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
    { roomId: ROOM, targetUserId: 'guest-auth', newRole: 'speaker' },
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
  room.state.failures.add('update:video_room_members');
  refusal(await room.call(promote('guest-auth')), 'internal_error', 'Failed to change role');
  assert.equal(room.member('guest-auth').role, 'participant');
  assert.deepEqual(room.events(), []);
});

test('an exception anywhere in the handler is internal_error', async () => {
  for (const key of ['select:video_rooms', 'select:video_room_members', 'update:video_room_members']) {
    const room = fixture();
    room.state.throws.add(key);
    refusal(await room.call(promote('guest-auth')), 'internal_error', 'An unexpected error occurred');
    assert.deepEqual(room.events(), [], key);
  }
});

// Current behaviour that WS-3 is expected to change. These pin what the
// handler does today so the change shows up as a deliberate test edit.

test('WS-3 will flip: the role update has no status guard, so a target who leaves after the check is still promoted', async () => {
  // audit.md line 191: video_change_role updates with no status guard.
  const room = fixture();
  room.state.hooks['update:video_room_members'] = () => { room.member('guest-auth').status = 'left'; };
  const got = await room.call(promote('guest-auth'));
  assert.deepEqual(got.body, { ok: true, data: { changed: true, targetUserId: 'guest-auth', role: 'co-host' } });
  assert.deepEqual({ status: room.member('guest-auth').status, role: room.member('guest-auth').role }, { status: 'left', role: 'co-host' });
  assert.equal(room.events().length, 1);
});

test('WS-3 will flip: nothing counts co-hosts, so a room that has one gets a second and a third', async () => {
  // audit.md line 47: video_change_role promotes without counting.
  const room = fixture();
  assert.equal((await room.call(promote('guest-auth'))).body.data.changed, true);
  assert.equal((await room.call(promote('anon-auth'))).body.data.changed, true);
  const cohosts = room.state.tables.video_room_members.filter((m) => m.status === 'active' && m.role === 'co-host');
  assert.deepEqual(cohosts.map((m) => m.user_id), ['cohost-auth', 'guest-auth', 'anon-auth']);
});
