// Checklist section 1 acceptance, run against the edge functions themselves.
//
// Four personas, with verified_admission_policy enforced (enforce = true, no
// grace). The gate modules are the real ones (verified-admission,
// verification-state, age-policy, spicy-access); only the session lookup,
// the database and third-party SDKs are stand-ins.
//
//   buyer   new account, never verified, holds a ticket
//   minor   ID check returned a 2009 date of birth, holds a ticket
//   legacy  account from 2023, never verified, holds a ticket
//   adult   passed ID check with a 1990 date of birth
//
// Expected: everyone can check out. Buyer, legacy and adult, being signed in
// with no under-18 ID on file, can view SPICY posts; the minor cannot. Only
// the adult can post, comment, post a story, host an event, join a Lynk
// room or publish a post as SPICY.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { harness: paymentHarness } = require('./payment-safety.test.cjs');

const FUNCTIONS = path.resolve(__dirname, '..');
const NOW_YEAR = new Date().getUTCFullYear();

const PERSONAS = {
  buyer: { authId: 'auth_buyer', userId: 1, createdAt: `${NOW_YEAR}-01-02T00:00:00Z`, record: null },
  minor: { authId: 'auth_minor', userId: 2, createdAt: `${NOW_YEAR}-01-02T00:00:00Z`,
    // Turns 18 next year, whatever year the suite runs in.
    record: { status: 'failed', date_of_birth: `${NOW_YEAR - 17}-06-01`, failure_code: 'underage' } },
  legacy: { authId: 'auth_legacy', userId: 3, createdAt: '2023-03-01T00:00:00Z', record: null },
  adult: { authId: 'auth_adult', userId: 4, createdAt: `${NOW_YEAR}-01-02T00:00:00Z`,
    record: { status: 'passed', date_of_birth: '1990-05-04' } },
};
const SPICY_AUTHOR = 9;
const ENFORCED = { id: 1, enforce: true, grace_deadline: null, allowlist: [], denylist: [] };

function seed(policy = ENFORCED) {
  const users = Object.values(PERSONAS).map(p => ({ id: p.userId, auth_id: p.authId, username: p.authId }));
  users.push({ id: SPICY_AUTHOR, auth_id: 'auth_author', username: 'author' });
  return {
    verified_admission_policy: [policy],
    // These personas exercise age admission after profile setup. Missing-photo
    // behavior has its own case below so it cannot mask the adult-only rail.
    user: Object.values(PERSONAS).map(p => ({
      id: p.authId, createdAt: p.createdAt, emailVerified: true,
      image: `https://cdn.test/${p.authId}.jpg`,
    })),
    identity_verifications: Object.values(PERSONAS).filter(p => p.record)
      .map(p => ({ user_id: p.authId, failure_code: null, failure_message: null, provider_ref: null, ...p.record })),
    users,
    user_settings: [],
    blocks: [],
    follow_requests: [],
    follow_legacy_access: [],
    public_follow_acceptances: [],
    follow_access_cutovers: [{ batch_id: 'private-follow-v1', ready: true }],
    // Holding a ticket must not change any verdict below.
    tickets: Object.values(PERSONAS).map((p, i) => ({ id: 100 + i, user_id: p.authId, event_id: 1, status: 'active' })),
    follows: Object.values(PERSONAS).map(p => ({ id: p.userId, follower_id: p.userId, following_id: SPICY_AUTHOR })),
    posts: [
      { id: 10, author_id: SPICY_AUTHOR, is_nsfw: true, visibility: 'public', post_kind: 'text', content: 'spicy', created_at: '2026-09-01T00:00:00Z' },
      { id: 11, author_id: SPICY_AUTHOR, is_nsfw: false, visibility: 'public', post_kind: 'text', content: 'safe', created_at: '2026-09-02T00:00:00Z' },
      { id: 12, author_id: PERSONAS.buyer.userId, is_nsfw: true, visibility: 'public', post_kind: 'text', content: 'own spicy', created_at: '2026-09-03T00:00:00Z' },
      { id: 13, author_id: PERSONAS.buyer.userId, is_nsfw: false, visibility: 'public', post_kind: 'text', content: 'own safe', created_at: '2026-09-04T00:00:00Z' },
      { id: 14, author_id: PERSONAS.adult.userId, is_nsfw: false, visibility: 'public', post_kind: 'text', content: 'adult safe', created_at: '2026-09-05T00:00:00Z' },
    ],
    post_text_slides: [10, 11, 12].map(postId => ({ id: postId * 10, post_id: postId, slide_index: 0, content: `slide ${postId}` })),
    bookmarks: Object.values(PERSONAS).map(p => ({ user_id: p.userId, post_id: 10, created_at: '2026-09-10T00:00:00Z' })),
    liked_activity_history: Object.values(PERSONAS).map(p => ({ id: p.userId, user_id: p.userId, entity_type: 'post', entity_id: 10, created_at: '2026-09-10T00:00:00Z' })),
    posts_media: [{ _parent_id: 10, type: 'image', url: 'https://cdn.test/spicy.jpg', _order: 0 }],
  };
}

/** In-memory PostgREST stand-in. Embedded selects are ignored; unknown tables are empty. */
function fakeDb(tables) {
  const writes = [];
  const rpcCalls = [];
  let nextId = 1000;
  const parseValue = v => (v === 'null' ? null : v === 'true' ? true : v === 'false' ? false : v);
  function from(table) {
    const filters = [];
    let op = 'select', payload, countMode = false, limit = Infinity;
    const rows = () => (tables[table] ||= []);
    const matches = row => filters.every(f => f(row));
    const run = () => {
      if (op === 'insert' || op === 'upsert') {
        const list = (Array.isArray(payload) ? payload : [payload]).map(r => ({ id: nextId++, ...r }));
        rows().push(...list); writes.push({ table, op, payload });
        return { data: Array.isArray(payload) ? list : list[0], error: null };
      }
      if (op === 'update') {
        const hit = rows().filter(matches); hit.forEach(r => Object.assign(r, payload));
        writes.push({ table, op, payload }); return { data: hit, error: null };
      }
      if (op === 'delete') {
        tables[table] = rows().filter(r => !matches(r)); writes.push({ table, op });
        return { data: null, error: null };
      }
      const hit = rows().filter(matches);
      return { data: hit.slice(0, limit), error: null, count: countMode ? hit.length : null };
    };
    const builder = new Proxy({}, {
      get(_t, name) {
        switch (name) {
          case 'select': return (_cols, opts) => { if (opts?.count) countMode = true; return builder; };
          case 'insert': case 'upsert': return p => { op = name; payload = p; return builder; };
          case 'update': return p => { op = 'update'; payload = p; return builder; };
          case 'delete': return () => { op = 'delete'; return builder; };
          case 'eq': return (k, v) => { filters.push(r => String(r[k]) === String(v)); return builder; };
          case 'neq': return (k, v) => { filters.push(r => String(r[k]) !== String(v)); return builder; };
          // ISO dates and plain strings compare correctly as strings.
          case 'gt': return (k, v) => { filters.push(r => r[k] != null && String(r[k]) > String(v)); return builder; };
          case 'in': return (k, vs) => { filters.push(r => vs.map(String).includes(String(r[k]))); return builder; };
          case 'is': return (k, v) => { filters.push(r => (r[k] ?? null) === v); return builder; };
          case 'not': return (k, o, v) => {
            if (o === 'in') { const vs = String(v).replace(/[()]/g, '').split(','); filters.push(r => !vs.includes(String(r[k]))); }
            return builder; };
          case 'or': return expr => {
            const parts = String(expr).split(',').map(s => s.split('.'));
            filters.push(r => parts.some(([k, o, v]) => {
              const want = parseValue(v);
              return o === 'is' ? (r[k] ?? null) === want : o === 'eq' ? String(r[k]) === String(v) : true;
            }));
            return builder; };
          case 'limit': return n => { limit = n; return builder; };
          case 'range': return (a, b) => { limit = b - a + 1; return builder; };
          case 'single': return async () => { const r = run(); const d = Array.isArray(r.data) ? r.data[0] : r.data;
            return d ? { data: d, error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } }; };
          case 'maybeSingle': return async () => { const r = run(); const d = Array.isArray(r.data) ? r.data[0] : r.data;
            return { data: d ?? null, error: null }; };
          case 'then': return (res, rej) => Promise.resolve(run()).then(res, rej);
          default: return () => builder; // order, gte, lte, ilike, returns, abortSignal, ...
        }
      },
    });
    return builder;
  }
  // Model the service-only SQL projection contract, not an unconditional allow.
  // Keep admission/ID policy in the real production modules loaded below.
  async function rpc(name, args) {
    rpcCalls.push({ name, args });
    if (name === 'profile_is_private') {
      const user = tables.users.find(u => u.id === args.p_user_id);
      const preference = tables.user_settings?.find(s => s.auth_id === user?.auth_id)?.settings?.privacy?.privateAccount;
      return { data: user ? user.is_private === true || (preference != null && String(preference) !== 'false') : null, error: null };
    }
    if (name !== 'post_relationship_access') return { data: null, error: null };
    assert.ok(args && Array.isArray(args.p_authors), 'projection must name its authors');
    assert.ok(args.p_viewer === null || Number.isSafeInteger(args.p_viewer), 'projection viewer must be a resolved member');
    const cutover = tables.follow_access_cutovers?.find(c => c.batch_id === 'private-follow-v1');
    if (!cutover) return { data: null, error: { code: '55000', message: 'Follow compatibility schema is not ready' } };
    const data = tables.users.filter(u => args.p_authors.includes(Number(u.id))).map(u => {
      const preference = tables.user_settings?.find(s => s.auth_id === u.auth_id)?.settings?.privacy?.privateAccount;
      const isPrivate = u.is_private === true || (preference != null && String(preference) !== 'false');
      const follow = tables.follows?.find(f => f.follower_id === args.p_viewer && f.following_id === u.id);
      const approved = tables.follow_requests?.some(f => f.follower_id === args.p_viewer && f.following_id === u.id && f.status === 'approved');
      const legacy = follow && tables.follow_legacy_access?.some(g => g.follow_id === follow.id && g.batch_id === cutover.batch_id && cutover.ready);
      const publicAcceptance = follow && tables.public_follow_acceptances?.some(a => a.follow_id === follow.id);
      return { author_id: u.id, is_private: isPrivate,
        is_following: !!follow && (!isPrivate || !cutover.ready || !!approved || !!legacy || !!publicAcceptance),
        is_blocked: !!tables.blocks?.some(b => (b.blocker_id === args.p_viewer && b.blocked_id === u.id) || (b.blocker_id === u.id && b.blocked_id === args.p_viewer)),
        enforcement_ready: cutover.ready };
    });
    return { data, error: null };
  }
  return { db: { from, rpc, storage: { from: () => ({}) } }, writes, tables, rpcCalls };
}

function harness({ policy = ENFORCED, stubs = {} } = {}) {
  const fake = fakeDb(seed(policy));
  let handler;
  const actorOf = req => req.headers.get('x-test-actor');
  const baseStubs = {
    'verify-session.ts': {
      verifySessionDetailed: async (_db, req) => actorOf(req) ? { ok: true, userId: actorOf(req) } : { ok: false, reason: 'missing' },
      verifySession: async (_db, req) => actorOf(req) || null,
      corsHeaders: () => ({}), CORS_HEADERS: {}, optionsResponse: () => new Response(null, { status: 204 }),
      jsonResponse: (data, status = 200) => Response.json(data, { status }),
      errorResponse: (error, status = 400) => Response.json({ error }, { status }),
    },
    'resolve-user.ts': { resolveOrProvisionUser: async (_db, authId) => fake.tables.users.find(u => u.auth_id === authId) || null },
    'rate-limit.ts': { checkRateLimit: () => ({ allowed: true }), WRITE_LIMIT: {} },
    'sentry.ts': { withSentry: (_name, fn) => fn, captureEdge: async () => {} },
    'event-access.ts': { resolveEventRoomAccess: async () => ({ allowed: true }), canAccessEvent: async () => true, eventLynkCheckoutAdultDenial: async () => null },
    'call-media.ts': { provisionCallMedia: async () => ({}) },
    ...stubs,
  };
  function load(filename) {
    const exports = {};
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(source, {
      exports, Response, Request, URL, URLSearchParams, crypto, TextEncoder, TextDecoder, Date, Promise,
      setTimeout, clearTimeout, console: { log() {}, error() {}, warn() {}, info() {} },
      Deno: { env: { get: () => 'test' }, serve: fn => { handler = fn; } },
      fetch: async () => Response.json({}),
      require: name => {
        if (name.includes('supabase-js')) return { createClient: () => fake.db };
        if (name.includes('zod')) return require('zod');
        if (name.includes('fishjam')) return { FishjamClient: class { constructor() {} } };
        const stub = baseStubs[path.basename(name)];
        return stub || load(path.resolve(path.dirname(filename), name));
      },
    });
    return exports;
  }
  return {
    fake,
    async call(fn, actor, body) {
      load(path.join(FUNCTIONS, fn, 'index.ts'));
      const headers = { Authorization: 'Bearer test', 'content-type': 'application/json' };
      if (actor) headers['x-test-actor'] = actor;
      const res = await handler(new Request('http://test', { method: 'POST', headers, body: JSON.stringify(body) }));
      const text = await res.text();
      let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
      return { status: res.status, json };
    },
  };
}

const ADMISSION_REASONS = new Set(['verification_required', 'verification_incomplete', 'age_evidence_missing', 'underage', 'unauthenticated']);
/** True when the response is the verified-admission refusal, in any of the rails' shapes. */
function refusedForVerification({ json }) {
  const e = json?.error;
  if (!e || typeof e !== 'object') return false;
  if (e.code === 'verification_required') return true;
  return e.code === 'forbidden' && ADMISSION_REASONS.has(e.detail?.reason);
}

const BLOCKED = ['buyer', 'minor', 'legacy'];
const ALL = [...BLOCKED, 'adult'];

// ── Protected actions: blocked for the three, open for the verified adult ──
const PROTECTED = [
  ['create-post', { content: 'hello', kind: 'text' }],
  ['add-comment', { postId: 11, content: 'hi' }],
  ['create-story', { items: [] }],
  ['update-post', { postId: 13, content: 'edit' }],
  ['create-event', { title: 'Party', date: '2026-12-01T20:00:00Z', location: 'DC' }],
  ['video_join_room', { roomId: 1 }],
];
for (const [fn, body] of PROTECTED) {
  for (const who of ALL) {
    test(`${fn}: ${who} is ${who === 'adult' ? 'admitted' : 'refused'} with the policy enforced`, async () => {
      const h = harness();
      const persona = PERSONAS[who];
      const res = await h.call(fn, persona.authId, { ...body, expectedAuthId: persona.authId });
      assert.equal(refusedForVerification(res), who !== 'adult', `${fn}/${who}: ${JSON.stringify(res.json)}`);
      if (who === 'adult') {
        assert.notEqual(res.json.error?.code, 'profile_completion_required', JSON.stringify(res.json));
      }
      if (who === 'minor') assert.equal(res.json.error.reason ?? res.json.error.detail?.reason ?? 'underage', 'underage');
    });
  }
}

test('the minor stays blocked even with enforcement off (A02)', async () => {
  const h = harness({ policy: { ...ENFORCED, enforce: false } });
  for (const [fn, body] of PROTECTED) {
    const res = await h.call(fn, PERSONAS.minor.authId, { ...body, expectedAuthId: PERSONAS.minor.authId });
    assert.equal(refusedForVerification(res), true, `${fn}: ${JSON.stringify(res.json)}`);
  }
});

// ── Ticket purchase never consults the gate (A01/A03) ─────────────────────
const refusingGate = { 'verified-admission.ts': {
  resolveVerifiedAdmission: async () => ({ state: 'blocked', reason: 'verification_required', deadline: null, message: 'Verify your ID' }),
  admissionRefusal: v => ({ code: 'verification_required', reason: v.reason, message: v.message }),
} };
test('ticket-checkout: a buyer the gate would refuse still checks out', async () => {
  const h = paymentHarness({ dependencyOverrides: refusingGate });
  const res = await h.invoke('ticket-checkout', { event_id: 1, ticket_type_id: 'tier', quantity: 1 });
  assert.equal(res.status, 200, await res.text());
  assert.ok(h.requests.some(r => r.url.includes('stripe')), 'reached Stripe');
});
test('cart-checkout: a buyer the gate would refuse still checks out', async () => {
  const h = paymentHarness({ cart: true, dependencyOverrides: refusingGate });
  const res = await h.invoke('cart-checkout', { cartId: '00000000-0000-4000-8000-000000000001' });
  assert.equal(res.status, 200, await res.text());
});
test('no ticket purchase, hold, RSVP or wallet rail imports the admission gate', () => {
  const rails = ['ticket-checkout', 'cart-checkout', 'guest-checkout', 'cart-create-hold', 'create-payment-intent',
    'rsvp-issue-ticket', 'rsvp-issue-guest', 'get-my-tickets', 'get-guest-ticket', 'transfer-ticket',
    'ticket_wallet_apple', 'ticket_wallet_google', 'sneaky-access-checkout'];
  for (const fn of rails) {
    const file = path.join(FUNCTIONS, fn, 'index.ts');
    if (!fs.existsSync(file)) continue;
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /from ["'][^"']*verified-admission/, fn);
  }
});

// ── SPICY reads ───────────────────────────────────────────────────────────
// Product rule (checklist A02, 2026-10-03): a signed-in member may view SPICY
// posts unless they have an under-18 identity document on file. A signed-out
// caller may not. Viewing needs no passed ID check. Publishing SPICY still
// does (update-post section below).
const spicyIds = posts => (posts || []).filter(p => p.isNSFW === true || p.is_nsfw === true).map(p => String(p.id));
const VIEWERS = ['buyer', 'legacy', 'adult'];

for (const who of ALL) {
  const sees = VIEWERS.includes(who);
  const verb = sees ? 'receives' : 'does not receive';
  test(`bootstrap-feed: signed-in ${who} ${verb} a followed author's SPICY post`, async () => {
    const res = await harness().call('bootstrap-feed', PERSONAS[who].authId, { include_nsfw: true });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(spicyIds(res.json.posts).includes('10'), sees, JSON.stringify(spicyIds(res.json.posts)));
  });
  test(`bootstrap-profile: signed-in ${who} ${verb} SPICY posts on a followed profile`, async () => {
    const res = await harness().call('bootstrap-profile', PERSONAS[who].authId, { user_id: SPICY_AUTHOR, include_nsfw: true });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(spicyIds(res.json.posts).includes('10'), sees, JSON.stringify(res.json.posts));
  });
  test(`get-text-post-slides: signed-in ${who} ${verb} a SPICY post's slides`, async () => {
    const res = await harness().call('get-text-post-slides', PERSONAS[who].authId, { postIds: [10, 11] });
    const ids = res.json.data.posts.map(p => p.postId);
    assert.ok(ids.includes('11'));
    assert.equal(ids.includes('10'), sees, JSON.stringify(ids));
  });
  test(`get-bookmarks: signed-in ${who} ${verb} a bookmarked SPICY post`, async () => {
    const res = await harness().call('get-bookmarks', PERSONAS[who].authId, { withPosts: true });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.posts.some(p => String(p.id) === '10'), sees, JSON.stringify(res.json));
  });
  test(`get-liked-activity: signed-in ${who} ${verb} a liked SPICY post's text and image`, async () => {
    const res = await harness().call('get-liked-activity', PERSONAS[who].authId, {});
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const item = res.json.items.find(i => i.entityId === '10');
    if (sees) {
      assert.ok(item, JSON.stringify(res.json));
      assert.equal(item.title, 'spicy');
      assert.equal(item.previewImage, 'https://cdn.test/spicy.jpg');
    } else if (item) {
      assert.notEqual(item.title, 'spicy', JSON.stringify(item));
      assert.notEqual(item.previewImage, 'https://cdn.test/spicy.jpg', JSON.stringify(item));
    }
  });
}

test('bootstrap-feed: a signed-out viewer asking for SPICY gets an empty feed', async () => {
  const res = await harness().call('bootstrap-feed', null, { include_nsfw: true });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(spicyIds(res.json.posts), []);
});
test('bootstrap-profile: a signed-out viewer gets no SPICY posts', async () => {
  const res = await harness().call('bootstrap-profile', null, { user_id: SPICY_AUTHOR, include_nsfw: true });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(spicyIds(res.json.posts), []);
});
test('get-text-post-slides: a signed-out viewer gets no SPICY slides', async () => {
  const res = await harness().call('get-text-post-slides', null, { postIds: [10, 11] });
  const ids = (res.json.data?.posts || []).map(p => p.postId);
  assert.ok(!ids.includes('10'), JSON.stringify(res.json));
});
test('SPICY viewing ignores the rollout switch: enforcement off, signed-in still sees it', async () => {
  const res = await harness({ policy: { ...ENFORCED, enforce: false } })
    .call('bootstrap-feed', PERSONAS.legacy.authId, { include_nsfw: true });
  assert.ok(spicyIds(res.json.posts).includes('10'), JSON.stringify(spicyIds(res.json.posts)));
});
test('SPICY viewing ignores the rollout switch for the minor too: enforcement off, still hidden', async () => {
  const res = await harness({ policy: { ...ENFORCED, enforce: false } })
    .call('bootstrap-feed', PERSONAS.minor.authId, { include_nsfw: true });
  assert.ok(!spicyIds(res.json.posts).includes('10'), JSON.stringify(spicyIds(res.json.posts)));
});

// ── spicy-access.ts on its own ────────────────────────────────────────────
function loadSpicyAccess() {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, 'spicy-access.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports, Date, Array, String, Number, console: { warn() {} } });
  return exports;
}
test('spicy-access: viewing does not consult the passed-ID check', () => {
  const src = fs.readFileSync(path.join(__dirname, 'spicy-access.ts'), 'utf8');
  assert.doesNotMatch(src, /resolveAdultVerificationState/, 'viewing must not need a passed ID');
});
test('spicy-access: signed-out is refused without a database read', async () => {
  const { viewerMaySeeSpicy } = loadSpicyAccess();
  let reads = 0;
  const db = { from() { reads++; throw new Error('no read expected'); } };
  assert.equal(await viewerMaySeeSpicy(db, null), false);
  assert.equal(await viewerMaySeeSpicy(db, ''), false);
  assert.equal(reads, 0);
});
test('spicy-access: one policy read and one identity_verifications read per call', async () => {
  const { viewerMaySeeSpicy } = loadSpicyAccess();
  const fake = fakeDb(seed());
  const tablesRead = [];
  const db = { from: t => { tablesRead.push(t); return fake.db.from(t); } };
  assert.equal(await viewerMaySeeSpicy(db, PERSONAS.adult.authId), true);
  assert.deepEqual(tablesRead, ['verified_admission_policy', 'identity_verifications']);
});
test('spicy-access: an operator-denied adult never sees SPICY', async () => {
  const { viewerMaySeeSpicy } = loadSpicyAccess();
  const tables = seed();
  tables.verified_admission_policy = [{ ...tables.verified_admission_policy[0], denylist: [PERSONAS.adult.authId] }];
  assert.equal(await viewerMaySeeSpicy(fakeDb(tables).db, PERSONAS.adult.authId), false);
});
test('spicy-access: a missing policy row hides SPICY', async () => {
  const { viewerMaySeeSpicy } = loadSpicyAccess();
  const tables = seed();
  tables.verified_admission_policy = [];
  assert.equal(await viewerMaySeeSpicy(fakeDb(tables).db, PERSONAS.adult.authId), false);
});
test('spicy-access: a failed identity_verifications read hides SPICY', async () => {
  const { viewerMaySeeSpicy } = loadSpicyAccess();
  const erroring = { from: () => new Proxy({}, { get: (_t, name) => name === 'then'
    ? (res) => Promise.resolve({ data: null, error: { message: 'boom' } }).then(res)
    : () => erroring.from() }) };
  assert.equal(await viewerMaySeeSpicy(erroring, PERSONAS.adult.authId), false);
  const throwing = { from: () => { throw new Error('network'); } };
  assert.equal(await viewerMaySeeSpicy(throwing, PERSONAS.adult.authId), false);
});
test('spicy-access: the cutoff matches CURRENT_DATE - 18 years, including 29 Feb', () => {
  const { adultCutoffDate } = loadSpicyAccess();
  assert.equal(adultCutoffDate(new Date('2026-10-03T12:00:00Z')), '2008-10-03');
  assert.equal(adultCutoffDate(new Date('2028-02-29T12:00:00Z')), '2010-02-28');
});
test('live-surface filters SPICY out of its public post query', () => {
  const src = fs.readFileSync(path.join(FUNCTIONS, 'live-surface', 'index.ts'), 'utf8');
  const query = src.slice(src.indexOf('async function buildTile2'), src.indexOf('const items: Tile2Item[]'));
  assert.match(query, /\.or\("is_nsfw\.is\.false,is_nsfw\.is\.null"\)/);
});

// ── update-post cannot flip a post to SPICY without an approved ID ────────
for (const enforce of [false, true]) {
  test(`update-post: an unverified owner cannot mark a post SPICY (enforce=${enforce})`, async () => {
    const h = harness({ policy: { ...ENFORCED, enforce } });
    const res = await h.call('update-post', PERSONAS.buyer.authId, { postId: 13, isNSFW: true });
    assert.equal(res.json.ok, false);
    assert.ok(['adult_verification_required', 'verification_required'].includes(res.json.error.code), JSON.stringify(res.json));
    assert.equal(h.fake.tables.posts.find(p => p.id === 13).is_nsfw, false);
  });
}
test('update-post: the verified adult can mark their own post SPICY', async () => {
  const h = harness();
  const res = await h.call('update-post', PERSONAS.adult.authId, { postId: 14, isNSFW: true });
  assert.equal(res.json.ok, true, JSON.stringify(res.json));
  assert.equal(h.fake.tables.posts.find(p => p.id === 14).is_nsfw, true);
});

test('update-post: a verified adult still needs a saved profile photo', async () => {
  const h = harness();
  h.fake.tables.user.find(p => p.id === PERSONAS.adult.authId).image = null;
  const res = await h.call('update-post', PERSONAS.adult.authId, { postId: 14, isNSFW: true });
  assert.equal(res.json.ok, false);
  assert.equal(res.json.error.code, 'profile_completion_required');
  assert.equal(h.fake.tables.posts.find(p => p.id === 14).is_nsfw, false);
  assert.equal(h.fake.writes.length, 0);
});

test('claim-comp-ticket: an admitted adult can receive their ticket before social profile setup', async () => {
  const h = harness();
  h.fake.tables.user.find(p => p.id === PERSONAS.adult.authId).image = null;
  h.fake.tables.posts = h.fake.tables.posts.filter(p => p.author_id !== PERSONAS.adult.userId);
  const claims = [];
  h.fake.db.rpc = async (name, args) => {
    if (name === 'is_checkout_restricted') return { data: false, error: null };
    assert.equal(name, 'claim_comp_ticket_with_receipt');
    claims.push(args);
    return { data: { ok: true, ticket_id: 'ticket-1', event_id: 1, already_claimed: false }, error: null };
  };
  const token = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ-_01234';
  const res = await h.call('claim-comp-ticket', PERSONAS.adult.authId, { token });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.ok, true);
  assert.equal(claims.length, 1);
  assert.equal(claims[0].p_user_id, PERSONAS.adult.authId);
  assert.equal(claims[0].p_token, token);
});

for (const who of ['buyer', 'minor']) {
  test(`claim-comp-ticket: ${who} keeps the existing age refusal and does not consume the token`, async () => {
    const h = harness();
    let claims = 0;
    h.fake.db.rpc = async name => {
      if (name === 'claim_comp_ticket_with_receipt') claims++;
      return { data: false, error: null };
    };
    const res = await h.call('claim-comp-ticket', PERSONAS[who].authId, {
      token: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ-_01234',
    });
    assert.equal(res.status, 403);
    assert.equal(res.json.ok, false);
    assert.equal(claims, 0);
  });
}



// The newly shared relationship RPC must compose with, never replace, the
// existing viewing-age policy. Exercise actual handlers on every affected rail.
const RELATIONSHIP_READERS = [
  ['bootstrap-feed', { include_nsfw: true }],
  ['bootstrap-profile', { user_id: SPICY_AUTHOR, include_nsfw: true }],
  ['get-text-post-slides', { postIds: [10, 11] }],
  ['get-bookmarks', { withPosts: true }],
  ['get-liked-activity', {}],
];
for (const [fn, body] of RELATIONSHIP_READERS) {
  for (const [label, configure, visible] of [
    ['unverified adult viewer with legacy access', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.follow_legacy_access.push({ follow_id: PERSONAS.buyer.userId, batch_id: 'private-follow-v1' });
    }, true],
    ['unverified adult viewer with Public acceptance', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.public_follow_acceptances.push({ follow_id: PERSONAS.buyer.userId });
    }, true],
    ['unverified adult viewer with real owner approval', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.follow_requests.push({ follower_id: PERSONAS.buyer.userId, following_id: SPICY_AUTHOR, status: 'approved' });
    }, true],
    ['staged private live follower', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.follow_access_cutovers[0].ready = false;
    }, true],
    ['staged Public nonfollower', t => {
      t.follow_access_cutovers[0].ready = false;
      t.follows = t.follows.filter(f => f.follower_id !== PERSONAS.buyer.userId);
    }, true],
    ['legacy grant from a different batch', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.follow_legacy_access.push({ follow_id: PERSONAS.buyer.userId, batch_id: 'different-batch' });
    }, false],
    ['pending private request', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.follow_requests.push({ follower_id: PERSONAS.buyer.userId, following_id: SPICY_AUTHOR, status: 'pending' });
    }, false],
    ['approval without live follow', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.follows = t.follows.filter(f => f.follower_id !== PERSONAS.buyer.userId);
      t.follow_requests.push({ follower_id: PERSONAS.buyer.userId, following_id: SPICY_AUTHOR, status: 'approved' });
    }, false],
    ['retired incarnation grant', t => {
      t.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
      t.follow_legacy_access.push({ follow_id: PERSONAS.buyer.userId, batch_id: 'private-follow-v1' });
      t.follows.find(f => f.follower_id === PERSONAS.buyer.userId).id = 999;
    }, false],
    ['author block', t => t.blocks.push({ blocker_id: SPICY_AUTHOR, blocked_id: PERSONAS.buyer.userId }), false],
    ['viewer block', t => t.blocks.push({ blocker_id: PERSONAS.buyer.userId, blocked_id: SPICY_AUTHOR }), false],
    ['missing compatibility marker', t => { t.follow_access_cutovers = []; }, false],
    ['operator denied viewer', t => { t.verified_admission_policy[0] = { ...ENFORCED, denylist: [PERSONAS.buyer.authId] }; }, false],
  ]) test(`${fn}: ${label} preserves relationship and age policy boundaries`, async () => {
    const h = harness(); configure(h.fake.tables);
    const res = await h.call(fn, PERSONAS.buyer.authId, { ...body, viewerUserId: SPICY_AUTHOR, authId: 'auth_author' });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const original = fn === 'get-text-post-slides' ? 'slide 10' : '"spicy"';
    assert.equal(JSON.stringify(res.json).includes(original), visible, JSON.stringify(res.json));
    const calls = h.fake.rpcCalls.filter(c => c.name === 'post_relationship_access');
    assert.ok(calls.length > 0, 'handler must call real projection through the fixture RPC');
    assert.ok(calls.every(c => c.args.p_viewer === PERSONAS.buyer.userId), 'body spoof cannot replace verified viewer');
    assert.equal(h.fake.tables.identity_verifications.some(v => v.user_id === PERSONAS.buyer.authId), false, 'viewing has not acquired a passed-ID requirement');
    assert.equal(h.fake.writes.length, 0, 'reads cannot manufacture follows or approvals');
  });
  test(`${fn}: legacy preservation never overrides the existing underage restriction`, async () => {
    const h = harness();
    h.fake.tables.users.find(u => u.id === SPICY_AUTHOR).is_private = true;
    h.fake.tables.follow_legacy_access.push({ follow_id: PERSONAS.minor.userId, batch_id: 'private-follow-v1' });
    const res = await h.call(fn, PERSONAS.minor.authId, body);
    const original = fn === 'get-text-post-slides' ? 'slide 10' : '"spicy"';
    assert.equal(JSON.stringify(res.json).includes(original), false, JSON.stringify(res.json));
  });
}
