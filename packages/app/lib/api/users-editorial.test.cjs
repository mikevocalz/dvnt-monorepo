// Editorial guardrail contract for the real users API module, loaded with a
// stateful PostgREST-shaped fixture. No remote requests; SQL-side enforcement
// is covered by the PG suite and edge functions outside this contract.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript');

// Objects created inside the vm carry that realm's prototypes; compare JSON shape.
const j = (v) => JSON.parse(JSON.stringify(v));

function load(file, deps) {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    require: (name) => deps[name] ?? {},
    console: { log() {}, error() {}, warn() {} },
    Date,
  });
  return exports;
}

function fixture(options = {}) {
  const queries = [];
  const rpcCalls = [];
  let privilegedPayload;
  const searchRows = options.searchRows ?? [
    { id: 1, auth_id: 'a1', username: 'member', first_name: 'Mem', last_name: 'Ber', bio: '', verified: false, account_kind: null, avatar: null },
    { id: 2, auth_id: 'a2', username: 'dvnt.editorial', first_name: 'Ed', last_name: '', bio: '', verified: true, account_kind: 'editorial', avatar: null },
  ];
  const kindRows = options.kindRows ?? [
    { id: 1, account_kind: 'member' },
    { id: 2, account_kind: 'editorial' },
  ];
  const rpcRows = options.rpcRows ?? [
    { id: 1, username: 'member', name: 'Mem Ber', avatar: '', verified: false, bio: '' },
    { id: 2, username: 'dvnt.editorial', name: 'Editorial', avatar: '', verified: true, bio: '' },
  ];

  const db = {
    rpc(name, args) {
      rpcCalls.push([name, args]);
      if (options.rpcError) return Promise.resolve({ data: null, error: { message: 'rpc failed' } });
      return Promise.resolve({ data: rpcRows, error: null });
    },
    from(table) {
      const call = { table, orFilters: [], inFilters: [], selects: [] };
      queries.push(call);
      const q = {
        select(s) { call.selects.push(s); return q; },
        eq() { return q; },
        in(k, v) { call.inFilters.push([k, v]); return q; },
        or(f) { call.orFilters.push(f); return q; },
        order() { return q; },
        limit() { return q; },
        single() { return Promise.resolve({ data: null, error: { code: 'PGRST116' } }); },
        maybeSingle() { return Promise.resolve({ data: null, error: null }); },
        then(resolve, reject) {
          // The users-table account_kind batch read is the only multi-row
          // users query here besides search; discriminate by select content.
          const isKindRead = call.selects.some((s) => !s.includes('avatar') && s.includes('account_kind'));
          const isSearch = call.selects.some((s) => s.includes('account_kind') && s.includes('avatar'));
          const rows = isSearch ? searchRows : isKindRead ? kindRows : [];
          const error = options.kindReadError && isKindRead ? { message: 'kind read failed' } : null;
          return Promise.resolve({ data: rows, error, count: rows.length }).then(resolve, reject);
        },
      };
      return q;
    },
  };

  const deps = {
    '../supabase/client': { supabase: db },
    './auth-helper': { getCurrentUserId: async () => 'auth-A', getCurrentUserIdSync: () => 1 },
    '../supabase/privileged': {
      updateProfilePrivileged: async (payload) => { privilegedPayload = payload; return { id: 1, ...payload }; },
    },
    '../auth/identity': {
      requireBetterAuthToken: async () => 'token',
      getCurrentUserRow: async () => ({ id: 1, authId: 'auth-A' }),
      ownEmailFor: () => null,
    },
    './invoke-edge': { invokeEdge: async () => ({ data: null, error: null }) },
    './follow-relationships': { getOwnFollowRelationships: async () => [] },
    '../auth/follow-identity': { getFollowIdentity: () => null },
    '@dvnt/app/lib/profile/effective-profile-privacy': { readEffectiveProfilePrivacy: async () => false },
  };
  deps['../supabase/db-map'] = load('../supabase/db-map.ts', deps);
  deps['./user-search-query'] = load('./user-search-query.ts', deps);
  deps['../posts/editorial-post'] = load('../posts/editorial-post.ts', deps);
  deps['../posts/editorial-post.ts'] = deps['../posts/editorial-post'];
  deps['../profile/editorial-discovery'] = load('../profile/editorial-discovery.ts', deps);

  const mod = load('users.ts', deps);
  return {
    api: mod.usersApi,
    guards: mod,
    queries,
    rpcCalls,
    getPrivilegedPayload: () => privilegedPayload,
  };
}

test('searchUsers excludes editorial in the query and in the projection', async () => {
  const f = fixture();
  const result = await f.api.searchUsers('mem');
  const usersQuery = f.queries.find((c) => c.table === 'users');
  assert.ok(usersQuery.orFilters.some((fltr) => fltr.includes('account_kind.is.null')));
  assert.ok(usersQuery.orFilters.some((fltr) => fltr.includes('account_kind.neq.editorial')));
  // The editorial row is in the fixture result set, simulating a row that
  // bypassed the SQL filter; the projection must still drop it.
  assert.deepEqual(result.docs.map((d) => d.id).map(String), ['1']);
  assert.ok(!result.docs.some((d) => d.username === 'dvnt.editorial'));
});

test('searchUsers never treats unmarked rows as editorial', async () => {
  const f = fixture({
    searchRows: [
      { id: 5, auth_id: 'a5', username: 'cosmicfan', first_name: 'Cos', last_name: 'Mic', bio: '', verified: false, account_kind: null, avatar: null },
    ],
  });
  const result = await f.api.searchUsers('cos');
  assert.deepEqual(result.docs.map((d) => d.id).map(String), ['5']);
});

test('getNewestUsers drops editorial accounts after the account_kind verification read', async () => {
  const f = fixture();
  const rows = await f.api.getNewestUsers(15);
  assert.deepEqual(rows.map((r) => r.id), ['1']);
  assert.ok(!rows.some((r) => Object.keys(r).includes('account_kind')));
  // The verification read is a single batched users query, not one per row.
  const kindReads = f.queries.filter((c) => c.inFilters.length > 0);
  assert.equal(kindReads.length, 1);
  assert.deepEqual([...kindReads[0].inFilters[0][1]].sort(), [1, 2]);
});

test('getNewestUsers drops rows the RPC itself marks editorial even without a kind read hit', async () => {
  const f = fixture({
    rpcRows: [{ id: 9, username: 'ed', name: 'Ed', avatar: '', verified: false, bio: '', account_kind: 'editorial' }],
    kindRows: [],
  });
  const rows = await f.api.getNewestUsers(15);
  assert.deepEqual(j(rows), []);
});

test('getNewestUsers passes rows through when the kind read fails rather than darkening discovery', async () => {
  const f = fixture({ kindReadError: true });
  const rows = await f.api.getNewestUsers(15);
  assert.equal(rows.length, 2);
});

test('validateZodiacSignInput normalizes signs, clears null and rejects anything else', () => {
  const { guards } = fixture();
  assert.equal(guards.validateZodiacSignInput('Aries'), 'aries');
  assert.equal(guards.validateZodiacSignInput('  SCORPIO '), 'scorpio');
  assert.equal(guards.validateZodiacSignInput(null), null);
  assert.equal(guards.validateZodiacSignInput(undefined), null);
  for (const bad of ['', 'aries rising', '1995-04-20', 'taurus,gemini', 42, {}, '']) {
    assert.throws(() => guards.validateZodiacSignInput(bad), /valid zodiac/);
  }
});

test('updateProfile sends a validated zodiac sign and never invents one', async () => {
  const f = fixture();
  await f.api.updateProfile({ zodiacSign: 'Leo' });
  assert.equal(f.getPrivilegedPayload().zodiacSign, 'leo');

  const clearing = fixture();
  await clearing.api.updateProfile({ zodiacSign: null });
  assert.equal(clearing.getPrivilegedPayload().zodiacSign, null);

  const untouched = fixture();
  await untouched.api.updateProfile({ firstName: 'Mem' });
  assert.ok(!Object.keys(untouched.getPrivilegedPayload()).includes('zodiacSign'));

  const invalid = fixture();
  await assert.rejects(invalid.api.updateProfile({ zodiacSign: '1990-01-01' }), /valid zodiac/);
  assert.equal(invalid.getPrivilegedPayload(), undefined);
});

test('interaction guards block either side being editorial, for every kind', () => {
  const { guards } = fixture();
  const member = { id: '1', accountKind: 'member' };
  const editorial = { id: '2', account_kind: 'editorial' };
  for (const kind of guards.EDITORIAL_INTERACTION_KINDS) {
    assert.throws(() => guards.assertEditorialInteractionAllowed(kind, editorial, member), /Editorial accounts/);
    assert.throws(() => guards.assertEditorialInteractionAllowed(kind, member, editorial), /Editorial accounts/);
    assert.doesNotThrow(() => guards.assertEditorialInteractionAllowed(kind, member, { id: '3' }));
  }
  assert.equal(guards.isEditorialInteractionBlocked(editorial, member), true);
  assert.equal(guards.isEditorialInteractionBlocked(member, { id: '3' }), false);
});

test('a thrown editorial block carries the blocked kind for the integration seam', () => {
  const { guards } = fixture();
  try {
    guards.assertEditorialInteractionAllowed('sneaky_lynk', { editorial: true }, { id: '3' });
    assert.fail('should have thrown');
  } catch (error) {
    assert.equal(error.name, 'EditorialInteractionBlocked');
    assert.equal(error.kind, 'sneaky_lynk');
  }
});

test('assertEditorialInteractionAllowedById resolves kinds in one batched read', async () => {
  const f = fixture();
  await assert.rejects(
    f.guards.assertEditorialInteractionAllowedById('dm', 1, 2),
    /Editorial accounts/,
  );
  await assert.rejects(
    f.guards.assertEditorialInteractionAllowedById('ticket', 2, 1),
    /Editorial accounts/,
  );
  await f.guards.assertEditorialInteractionAllowedById('subscription', 1, 1);
  // Integration seam: messages, calls, Sneaky Lynk, tickets and subscription
  // API paths live outside the owned files. They call this guard (or the pure
  // assertEditorialInteractionAllowed with already-loaded rows) before
  // initiating, so a blocked attempt fails client-side and never reaches the
  // server. Server-side enforcement remains in edge functions and RLS.
});

test('account kind lookups ignore non-numeric or missing ids instead of guessing', async () => {
  const { guards } = fixture();
  assert.deepEqual(j(await guards.getAccountKindsById([null, undefined, 'abc', 0, -4])), {});
  await guards.assertEditorialInteractionAllowedById('call', null, undefined);
});
