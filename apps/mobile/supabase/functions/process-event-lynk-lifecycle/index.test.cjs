const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Same loader shape as event-lynk-invite/index.test.cjs. The fake client
// records every RPC and room update so a test can see which events the
// sweep touched after one of them failed.
function harness({ secret = 'cron-secret', rpcErrorFor = [], eventOverrides = {}, roomOverrides = {}, roomReadErrorFor = [], expireErrorFor = [], eventCount = 2, pageErrorAfter = null, tiers = [], organizers = [], ticketingErrorFor = [], deadlineOverrides = {}, deadlineErrorFor = [], states = {}, due = {}, dueErrorFor = [], cancelReplies = {}, unfinishedNotices = [], noticeResults = {}, mediaRooms = [], mediaPeers = [], mediaFailures = [] } = {}) {
  let handler;
  const hour = 60 * 60 * 1000;
  const events = Array.from({ length: eventCount }, (_, i) => ({
    id: i + 1, lynk_room_id: `room-${i + 1}`, start_date: new Date(Date.now() - hour).toISOString(), end_date: null, status: 'active',
  }));
  const pageCursors = [];
  events.forEach(e => Object.assign(e, eventOverrides[e.id] || {}));
  const rooms = events.map(e => ({ id: e.id, uuid: e.lynk_room_id, status: 'open', ...roomOverrides[e.id] }));
  const ended = [];
  const rpcCalls = [];
  const opened = [];
  const lifted = [];
  const cancelCalls = [];
  const dueCalls = [];
  const completed = [];
  const mediaDeletes = [];
  const mediaAcks = [];
  const tablesTouched = [];
  const remove = async (id) => {
    mediaDeletes.push(id);
    return !mediaFailures.includes(id);
  };
  const client = {
    rpc: (name, args) => {
      if (name === 'claim_lynk_rtc_provider_cleanup') return { abortSignal: async () => ({ data: mediaRooms }) };
      if (name === 'claim_lynk_rtc_peer_cleanup') return { abortSignal: async () => ({ data: mediaPeers }) };
      if (name === 'event_lynk_sweep_page') {
        pageCursors.push(args.p_after);
        if (pageErrorAfter === args.p_after) return { data: null, error: { message: 'page unavailable' } };
        return { data: events.filter(e => e.id > args.p_after).sort((a, b) => a.id - b.id)
          .slice(0, args.p_limit).map(e => ({ event_id: e.id })), error: null };
      }
      // The paid-room rule lives in apply_paid_event_lynk_limits and is tested
      // against real migrations (scripts/test-sneaky-lynk-event-seats.cjs).
      // This stand-in applies the same outcome so the sweep's handling shows.
      if (name === 'apply_paid_event_lynk_limits') {
        if (ticketingErrorFor.includes(args.p_event_id)) return { data: null, error: { message: 'offline' } };
        const ev = events.find(e => e.id === args.p_event_id);
        const tier = tiers.find(t => t.event_id === args.p_event_id && t.price_cents > 0);
        const org = organizers.find(o => o.host_id === ev?.host_id && o.charges_enabled);
        if (!ev || ev.location_type !== 'virtual' || !tier || !org) return { data: null, error: null };
        const room = rooms.find(r => r.uuid === ev.lynk_room_id && r.status === 'open');
        if (room) { Object.assign(room, { max_participants: tier.quantity_total + 1, ends_at: null }); lifted.push(room.uuid); }
        return { data: tier.quantity_total + 1, error: null };
      }
      // The DB owns free/paid classification; return its deadline snapshot.
      // The embedded Postgres fixture exercises the calculation itself.
      if (name === 'event_lynk_deadlines') {
        if (args.p_event_ids.some(id => deadlineErrorFor.includes(id))) {
          return { data: null, error: { message: 'deadline unavailable' } };
        }
        return { data: events.filter(e => args.p_event_ids.includes(e.id)).map(e => ({
          event_id: e.id,
          room_uuid: e.lynk_room_id,
          deadline: deadlineOverrides[e.id] ?? e.end_date,
        })), error: null };
      }
      if (name === 'event_lynk_refund_due') {
        dueCalls.push(args.p_event_id);
        if (dueErrorFor.includes(args.p_event_id)) return { data: null, error: { message: 'offline' } };
        return { data: due[args.p_event_id] ?? null, error: null };
      }
      if (name === 'complete_event_lynk_no_show_refund') {
        completed.push(args.p_event_id);
        return { data: true, error: null };
      }
      if (name === 'expire_event_lynk_room') {
        if (expireErrorFor.includes(args.p_event_id)) return { data: null, error: { message: 'cleanup unavailable' } };
        const room = rooms.find(r => r.id === args.p_event_id);
        if (!room || room.status === 'ended') return { data: false, error: null };
        room.status = 'ended'; ended.push(room.uuid);
        return { data: true, error: null };
      }
      rpcCalls.push(args.p_event_id);
      if (rpcErrorFor.includes(args.p_event_id)) {
        return { data: null, error: { code: '42883', message: 'function does not exist' } };
      }
      return { data: { ok: true, state: states[args.p_event_id] ?? 'live' }, error: null };
    },
    from: (table) => {
      tablesTouched.push(table);
      // The live-notice module owns notification rows and pushes; the sweep
      // reaching these tables itself is a failure, not a fixture gap.
      if (table === 'notifications' || table === 'push_tokens') throw new Error(`sweep touched ${table} directly`);
      const eq = {};
      let update = null;
      let after = 0;
      let limit = Infinity;
      let inIds = [];
      const q = {
        select: () => q,
        not: () => q,
        limit: (n) => { limit = n; return q; },
        order: () => q,
        gt: (k, v) => { after = v; return q; },
        neq: () => q,
        eq: (k, v) => { eq[k] = v; return q; },
        in: (k, v) => { inIds = v; return q; },
        abortSignal: async () => {
          mediaAcks.push({ table, column: Object.keys(update ?? {})[0], ...eq });
          return { error: null };
        },
        update: (v) => { update = v; return q; },
        maybeSingle: async () => {
          if (table === 'events') {
            if (ticketingErrorFor.includes(eq.id)) return { data: null, error: { message: 'offline' } };
            return { data: events.find(e => e.id === eq.id) || null, error: null };
          }
          if (table === 'organizer_accounts') return { data: organizers.find(o => o.host_id === eq.host_id) || null, error: null };
          if (update?.status === 'open') opened.push(eq.uuid);
          const room = rooms.find(r => r.uuid === eq.uuid);
          if (roomReadErrorFor.includes(room?.id)) return { data: null, error: { message: 'offline' } };
          if (update && room) {
            if (room.status === 'ended') return { data: null, error: null };
            Object.assign(room, update); ended.push(room.uuid);
          }
          return { data: room || null, error: null };
        },
        then: (ok, fail) => {
          if (table === 'ticket_types') return Promise.resolve({ data: tiers.filter(t => t.event_id === eq.event_id), error: null }).then(ok, fail);
          if (table === 'video_rooms' && update) {
            const room = rooms.find(r => r.uuid === eq.uuid && r.status === eq.status);
            if (room) { Object.assign(room, update); lifted.push(room.uuid); }
            return Promise.resolve({ data: null, error: null }).then(ok, fail);
          }
          const result = table === 'events'
            ? { data: events.filter(e => inIds.includes(e.id)).sort((a,b) => a.id-b.id), error: null }
            : { data: [], error: null };
          return Promise.resolve(result).then(ok, fail);
        },
      };
      return q;
    },
  };
  // The notice has its own tests (_shared/event-lynk-live-notice.test.cjs and
  // scripts/test-event-lynk-live-notice-delivery.cjs). Here it is a stand-in
  // that records what the sweep asks of it and when.
  const noticeCalls = [];
  const liveNotice = {
    unfinishedEventLynkLiveNotices: async (db) => {
      assert.equal(db, client);
      noticeCalls.push({ read: true, syncedFirst: [...rpcCalls] });
      if (unfinishedNotices === 'offline') throw new Error('Could not read unfinished live notices');
      return unfinishedNotices;
    },
    resumeEventLynkLiveNotice: async (db, eventId) => {
      assert.equal(db, client);
      noticeCalls.push({ resumed: eventId });
      const result = noticeResults[eventId] ?? 'sent';
      if (result === 'throws') throw new Error('Could not open the notice record');
      return { notified: 0, pushed: 0, state: result };
    },
  };
  const sharedModules = {};
  const loadShared = (name) => {
    if (name.includes('event-lynk-live-notice')) return liveNotice;
    if (name.includes('lynk-rtc-media')) return {
      LYNK_RTC_TRANSPORT: 'fishjam-webrtc',
      closeLynkRtcRoom: (_opts, id) => remove(id),
      revokeLynkRtcPeer: (_opts, room, peer) => remove(`${room}/${peer}`),
    };
    const shared = ['event-access', 'event-lynk-entitlement'].find(file => name.includes(file));
    if (!shared) return { createClient: () => client };
    if (!sharedModules[shared]) {
      const exports = sharedModules[shared] = {};
      vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, `../_shared/${shared}.ts`), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText, { exports, require: loadShared, Date, Number, Math, Promise, Error });
    }
    return sharedModules[shared];
  };
  const env = { CRON_SECRET: secret, SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'key', FISHJAM_APP_ID: 'app', FISHJAM_API_KEY: 'fixture' };
  const source = ts.transpileModule(
    fs.readFileSync(`${__dirname}/index.ts`, 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  vm.runInNewContext(source, {
    exports: {}, console: { log() {}, warn() {}, error() {} }, Response, Date, JSON, AbortSignal,
    fetch: async (url, options) => {
      if (/exp\.host|push/i.test(String(url))) {
        cancelCalls.push({ url, headers: options.headers, body: options.body });
        throw new Error(`sweep sent a push itself: ${url}`);
      }
      const body = JSON.parse(options.body);
      cancelCalls.push({ url, headers: options.headers, body });
      const replies = cancelReplies[body.eventId] || [{ ok: true, done: true }];
      const reply = replies[Math.min(cancelCalls.filter(c => c.body.eventId === body.eventId).length - 1, replies.length - 1)];
      if (reply === 'network') throw new Error('offline');
      return new Response(JSON.stringify(reply), { status: reply.ok ? 200 : 409 });
    },
    Deno: { env: { get: (k) => env[k] }, serve: (fn) => { handler = fn; } },
    require: (name) => loadShared(name),
  });
  const sweep = async (headers = {}, input) => {
    const res = await handler(new Request('http://test', {
      method: 'POST', headers, body: input === undefined ? undefined : JSON.stringify(input),
    }));
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body };
  };
  return { sweep, rpcCalls, opened, lifted, ended, rooms, pageCursors, cancelCalls, dueCalls, completed, noticeCalls, mediaDeletes, mediaAcks, tablesTouched };
}

test('an unset CRON_SECRET rejects every request with 500', async () => {
  const h = harness({ secret: '' });
  const got = await h.sweep({ 'x-cron-secret': '' });
  assert.equal(got.status, 500);
  assert.equal(h.rpcCalls.length, 0);
});

test('a wrong x-cron-secret is 401 and touches nothing', async () => {
  const h = harness();
  const got = await h.sweep({ 'x-cron-secret': 'nope' });
  assert.equal(got.status, 401);
  assert.equal(h.rpcCalls.length, 0);
});

test('a Bearer token alone is not accepted', async () => {
  const h = harness();
  const got = await h.sweep({ authorization: 'Bearer cron-secret' });
  assert.equal(got.status, 401);
});

test('the right x-cron-secret runs the sweep', async () => {
  const h = harness();
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 200);
  assert.deepEqual(h.rpcCalls, [1, 2]);
  assert.deepEqual(got.body.failed, []);
});

test('the sweep never opens a room on its own, even after start_date', async () => {
  // Both events started an hour ago. Only a host's start opens the room.
  const h = harness();
  await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.deepEqual(h.opened, []);
});

test('a failed lifecycle sync is reported as 500 and the sweep keeps going', async () => {
  const h = harness({ rpcErrorFor: [1] });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 500);
  assert.equal(got.body.ok, false);
  assert.deepEqual(got.body.failed, [1]);
  assert.deepEqual(h.rpcCalls, [1, 2]);

});

// The two migrations below run in isolated PostgreSQL-WASM (PGlite) against
// recording stand-ins for pg_cron, pg_net and Vault. CI provides PGlite
// through NODE_PATH or LYNK_PGLITE_MODULE; without it these tests are skipped.
const migrations = path.join(__dirname, '../../migrations');
const read = (name) => fs.readFileSync(path.join(migrations, name), 'utf8');
const pgliteEntry = process.env.LYNK_PGLITE_MODULE || (() => {
  try { return require.resolve('@electric-sql/pglite'); } catch { return null; }
})();
const needsPglite = { skip: !pgliteEntry && 'PGlite is not installed: set NODE_PATH or LYNK_PGLITE_MODULE' };
const SWEEP_URL = 'https://npfjanxturvmjyevoyfo.supabase.co/functions/v1/process-event-lynk-lifecycle';

async function cronFixture({ secret = 'vault-cron-secret' } = {}) {
  const { PGlite } = await import(require('node:url').pathToFileURL(pgliteEntry).href);
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets (name text, decrypted_secret text);
    -- pg_net's signature, recording each request instead of sending it.
    CREATE SCHEMA net;
    CREATE TABLE net.sent (id serial PRIMARY KEY, url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}',
      headers jsonb DEFAULT '{"Content-Type": "application/json"}', timeout_milliseconds integer DEFAULT 5000)
    RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO net.sent(url, body, params, headers, timeout_milliseconds)
      VALUES (url, body, params, headers, timeout_milliseconds) RETURNING id
    $$;
    -- pg_cron's schedule/unschedule: unschedule of an unknown job raises,
    -- schedule with an existing name replaces it.
    CREATE SCHEMA cron;
    CREATE TABLE cron.job (jobid serial PRIMARY KEY, jobname text UNIQUE, schedule text, command text);
    CREATE TABLE cron.calls (seq serial PRIMARY KEY, fn text, jobname text);
    CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO cron.calls(fn, jobname) VALUES ('unschedule', job_name);
      DELETE FROM cron.job WHERE jobname = job_name;
      IF NOT FOUND THEN RAISE EXCEPTION 'could not find valid entry for job ''%''', job_name; END IF;
      RETURN true;
    END $$;
    CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE plpgsql AS $$
    DECLARE id bigint;
    BEGIN
      INSERT INTO cron.calls(fn, jobname) VALUES ('schedule', job_name);
      INSERT INTO cron.job(jobname, schedule, command) VALUES (job_name, schedule, command)
        ON CONFLICT (jobname) DO UPDATE SET schedule = excluded.schedule, command = excluded.command
        RETURNING jobid INTO id;
      RETURN id;
    END $$;
  `);
  if (secret !== null) await db.query("INSERT INTO vault.decrypted_secrets VALUES ('OTHER', 'wrong'), ('CRON_SECRET', $1)", [secret]);
  await db.exec(read('20261003160000_event_lynk_lifecycle_cron.sql'));
  const sent = async () => (await db.query('SELECT url, body, headers, timeout_milliseconds FROM net.sent ORDER BY id')).rows;
  return { db, sent };
}

test('the cron job runs every 5 minutes, and running its command posts to the sweep with x-cron-secret from Vault and no Bearer', needsPglite, async () => {
  const { db, sent } = await cronFixture();
  try {
    const { rows: jobs } = await db.query('SELECT jobname, schedule, command FROM cron.job');
    assert.deepEqual(jobs, [{ jobname: 'event-lynk-lifecycle-every-5min', schedule: '*/5 * * * *', command: 'select public.cron_event_lynk_lifecycle_sweep();' }]);
    assert.deepEqual(await sent(), [], 'scheduling sends nothing');
    await db.exec(jobs[0].command);
    const requests = await sent();
    assert.deepEqual(requests, [{
      url: SWEEP_URL, body: {}, timeout_milliseconds: 120000,
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': 'vault-cron-secret' },
    }]);
    assert.ok(!Object.keys(requests[0].headers).some(h => h.toLowerCase() === 'authorization'), 'no Authorization header, so no Bearer');
  } finally { await db.close(); }
});

test('re-applying the cron migration unschedules the old job first, so there is still exactly one', needsPglite, async () => {
  const { db } = await cronFixture();
  try {
    await db.exec(read('20261003160000_event_lynk_lifecycle_cron.sql'));
    const { rows: calls } = await db.query('SELECT fn, jobname FROM cron.calls ORDER BY seq');
    // The first apply's unschedule raised (no job yet); the migration's
    // exception block swallowed it and rolled back its record with it.
    assert.deepEqual(calls.map(c => `${c.fn} ${c.jobname}`), [
      'schedule event-lynk-lifecycle-every-5min',
      'unschedule event-lynk-lifecycle-every-5min',
      'schedule event-lynk-lifecycle-every-5min',
    ]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM cron.job')).rows[0].n, 1);
  } finally { await db.close(); }
});

test('without CRON_SECRET in Vault the sweep sends nothing and does not fail the cron run', needsPglite, async () => {
  const { db, sent } = await cronFixture({ secret: null });
  try {
    await db.exec('select public.cron_event_lynk_lifecycle_sweep();');
    assert.deepEqual(await sent(), []);
  } finally { await db.close(); }
});

test('the sweep function runs as its owner with an empty search_path, and only service_role may call it', needsPglite, async () => {
  const { db, sent } = await cronFixture();
  try {
    const { rows: [fn] } = await db.query(`SELECT prosecdef, proconfig,
      has_function_privilege('anon', 'public.cron_event_lynk_lifecycle_sweep()', 'execute') AS anon,
      has_function_privilege('authenticated', 'public.cron_event_lynk_lifecycle_sweep()', 'execute') AS authenticated,
      has_function_privilege('service_role', 'public.cron_event_lynk_lifecycle_sweep()', 'execute') AS service_role
      FROM pg_proc WHERE oid = 'public.cron_event_lynk_lifecycle_sweep()'::regprocedure`);
    assert.deepEqual(fn, { prosecdef: true, proconfig: ['search_path=""'], anon: false, authenticated: false, service_role: true });
    for (const role of ['anon', 'authenticated']) {
      await assert.rejects(db.exec(`SET ROLE ${role}; select public.cron_event_lynk_lifecycle_sweep();`), (e) => e.code === '42501', role);
      await db.exec('RESET ROLE');
    }
    // service_role has no access to vault or net; the call still reads the
    // secret and posts because the function runs with its owner's rights.
    await assert.rejects(db.exec('SET ROLE service_role; SELECT decrypted_secret FROM vault.decrypted_secrets;'), (e) => e.code === '42501');
    await db.exec('RESET ROLE');
    await db.exec('SET ROLE service_role; select public.cron_event_lynk_lifecycle_sweep(); RESET ROLE;');
    assert.equal((await sent())[0].headers['x-cron-secret'], 'vault-cron-secret');
  } finally { await db.close(); }
});

test('room_invite joins the notification enum in a migration that applies inside one transaction', needsPglite, async () => {
  const { PGlite } = await import(require('node:url').pathToFileURL(pgliteEntry).href);
  const db = new PGlite();
  try {
    await db.exec(`CREATE TYPE public.enum_notifications_type AS ENUM ('follow', 'like');
      CREATE TABLE public.notifications (id serial PRIMARY KEY, type public.enum_notifications_type NOT NULL);`);
    await assert.rejects(db.query("INSERT INTO public.notifications(type) VALUES ('room_invite')"), (e) => e.code === '22P02',
      'the fixture enum starts without room_invite, like production did');
    // ADD VALUE cannot share a transaction with a statement that uses the new
    // value (55P04), so the file must apply as one transaction on its own.
    const sql = read('20261003155900_notifications_room_invite_type.sql');
    await db.exec(`BEGIN;\n${sql}\nCOMMIT;`);
    await db.exec(`BEGIN;\n${sql}\nCOMMIT;`); // IF NOT EXISTS: re-applying is harmless
    await db.query("INSERT INTO public.notifications(type) VALUES ('room_invite')");
    const { rows } = await db.query("SELECT enumlabel FROM pg_enum WHERE enumtypid = 'public.enum_notifications_type'::regtype ORDER BY enumsortorder");
    assert.deepEqual(rows.map(r => r.enumlabel), ['follow', 'like', 'room_invite']);
  } finally { await db.close(); }
});


test('future event rooms survive their original five-minute creation deadline without a host', async () => {
  const now = Date.now();
  const h = harness({
    eventOverrides: { 1: { start_date: new Date(now + 86400000).toISOString(), end_date: new Date(now + 90000000).toISOString() } },
    roomOverrides: { 1: { created_at: new Date(now - 3600000).toISOString(), ends_at: new Date(now - 3300000).toISOString() } },
  });
  await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.deepEqual(h.ended, []);
  assert.deepEqual(h.opened, []);
});

test('shifted plan expiry and cancellation end rooms even without a host; repeated sweeps are idempotent', async () => {
  const now = Date.now();
  const h = harness({
    eventOverrides: {
      1: { start_date: new Date(now - 3600000).toISOString(), end_date: new Date(now + 3600000).toISOString() },
      2: { status: 'cancelled' },
    },
    roomOverrides: { 1: { created_at: new Date(now - 7200000).toISOString(), ends_at: new Date(now - 6900000).toISOString() } },
  });
  assert.equal((await h.sweep({ 'x-cron-secret': 'cron-secret' })).body.changed, 2);
  assert.equal((await h.sweep({ 'x-cron-secret': 'cron-secret' })).body.changed, 0);
  assert.deepEqual(h.ended, ['room-1', 'room-2']);
  assert.deepEqual(h.opened, []);
});

test('event end caps unlimited rooms and null end retains the existing six-hour convention', async () => {
  const now = Date.now();
  const h = harness({ eventOverrides: {
    1: { end_date: new Date(now - 1).toISOString() },
    2: { start_date: new Date(now - 7 * 3600000).toISOString() },
  } });
  assert.equal((await h.sweep({ 'x-cron-secret': 'cron-secret' })).body.changed, 2);
});

test('room read failures and invalid schedules are reported without unsafe updates', async () => {
  const h = harness({ roomReadErrorFor: [1], eventOverrides: { 2: { start_date: null } } });
  const result = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(result.status, 500);
  assert.deepEqual(result.body.failed, [1, 2]);
  assert.deepEqual(h.ended, []);
});


test('atomic expiry failure reports the event and continues cleanup of other events', async () => {
  const h = harness({ expireErrorFor: [1], eventOverrides: { 1: { status: 'cancelled' }, 2: { status: 'cancelled' } } });
  const result = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(result.status, 500);
  assert.deepEqual(result.body.failed, [1]);
  assert.equal(result.body.changed, 1);
  assert.deepEqual(h.ended, ['room-2']);
  assert.equal(h.rooms[0].status, 'open');
});


test('stable keyset pages reach expired events after the first 500 old linked events', async () => {
  const h = harness({ eventCount: 501, eventOverrides: { 501: { status: 'cancelled' } } });
  const result = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(result.status, 200);
  assert.equal(result.body.checked, 501);
  assert.equal(result.body.changed, 1);
  assert.deepEqual(h.pageCursors, [0, 500]);
  assert.equal(new Set(h.rpcCalls).size, 501);
  assert.deepEqual(h.ended, ['room-501']);
});

test('later page errors report partial progress instead of claiming a complete sweep', async () => {
  const h = harness({ eventCount: 501, pageErrorAfter: 500, eventOverrides: { 1: { status: 'cancelled' } } });
  const result = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(result.status, 500);
  assert.equal(result.body.ok, false);
  assert.equal(result.body.checked, 500);
  assert.equal(result.body.changed, 1);
  assert.equal(result.body.error, 'page unavailable');
  assert.deepEqual(h.pageCursors, [0, 500]);
  assert.equal(h.rpcCalls.includes(501), false);
});

for (const hostMinutes of [5, 30]) test(`a paid event keeps its room open past the ${hostMinutes}-minute standard room limit; a free event still expires`, async () => {
  const minute = 60 * 1000;
  const started = new Date(Date.now() - 20 * minute).toISOString();
  const created = new Date(Date.now() - 2 * 60 * minute).toISOString();
  const freePlanEnd = new Date(Date.parse(created) + 5 * minute).toISOString();
  const hostPlanEnd = new Date(Date.parse(created) + hostMinutes * minute).toISOString();
  const ends = new Date(Date.now() + 2 * 60 * minute).toISOString();
  const h = harness({
    eventOverrides: {
      1: { start_date: started, end_date: ends, host_id: 'organizer', ticketing_enabled: true, location_type: 'virtual' },
      2: { start_date: started, end_date: null, host_id: 'free-host', ticketing_enabled: true, location_type: 'virtual' },
    },
    deadlineOverrides: { 2: new Date(Date.parse(started) + 5 * minute).toISOString() },
    roomOverrides: {
      1: { created_at: created, ends_at: hostPlanEnd, max_participants: 5 },
      2: { created_at: created, ends_at: freePlanEnd, max_participants: 5 },
    },
    tiers: [
      { event_id: 1, category: 'admission', price_cents: 2000, quantity_total: 6, is_active: true },
      { event_id: 2, category: 'admission', price_cents: 0, quantity_total: 6, is_active: true },
    ],
    organizers: [{ host_id: 'organizer', stripe_account_id: 'acct_fixture', charges_enabled: true }],
  });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 200);
  assert.deepEqual(h.lifted, ['room-1']);
  assert.deepEqual([h.rooms[0].status, h.rooms[0].max_participants, h.rooms[0].ends_at], ['open', 7, null]);
  assert.deepEqual(h.ended, ['room-2'], 'the free event room still ends on the host plan');
  assert.equal(h.rooms[1].max_participants, 5);
});

test('a ticketing read failure reports that event and never expires its room on a guess', async () => {
  const h = harness({ ticketingErrorFor: [1], eventOverrides: { 1: { start_date: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString() } } });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 500);
  assert.deepEqual(got.body.failed, [1]);
  assert.equal(h.rooms[0].status, 'open');
});

const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000).toISOString();
const lynkEvent = (extra = {}) => ({ location_type: 'virtual', ticketing_enabled: true, start_date: minutesAgo(20),
  end_date: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(), ...extra });

// Which events are no-shows is event_lynk_refund_due's call, tested against
// real migrations in scripts/test-sneaky-lynk-event-seats.cjs. These tests
// cover what the sweep does with each answer.
test('a no-show is refunded through event-cancel, recorded complete, and its room closed', async () => {
  const h = harness({ eventOverrides: { 1: lynkEvent(), 2: lynkEvent() }, due: { 1: 'claim' } });
  h.rooms[0].status = 'open';
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 200);
  assert.deepEqual(h.cancelCalls.map(c => c.body), [{ eventId: 1, system: 'host_no_show' }], 'only the event the database names');
  assert.equal(h.cancelCalls[0].url, 'http://db/functions/v1/event-cancel');
  assert.equal(h.cancelCalls[0].headers['x-cron-secret'], 'cron-secret');
  assert.deepEqual(h.completed, [1], 'a finished refund run leaves the sweep');
  assert.equal(got.body.changed, 2, 'the cancellation and the room it closed');
  assert.deepEqual(h.ended, ['room-1'], 'the cancelled event room is closed; the other keeps waiting');
  assert.equal(h.rooms[1].status, 'open');
  assert.deepEqual(h.dueCalls, [1, 2], 'asked after each lifecycle sync');
});

test('events the database does not name are never refunded by the sweep', async () => {
  const h = harness({ eventCount: 3, eventOverrides: { 1: lynkEvent({ location_type: 'physical' }), 2: lynkEvent(), 3: lynkEvent() } });
  await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.deepEqual(h.cancelCalls, []);
  assert.deepEqual(h.completed, []);
});

test('a large no-show refund is driven in batches, resumed by later sweeps, and recorded only when done', async () => {
  const more = { ok: true, done: false };
  const first = harness({ eventCount: 1, eventOverrides: { 1: lynkEvent() }, due: { 1: 'claim' }, cancelReplies: { 1: [more] } });
  assert.equal((await first.sweep({ 'x-cron-secret': 'cron-secret' })).status, 200);
  assert.equal(first.cancelCalls.length, 6, 'bounded batches per sweep');
  assert.deepEqual(first.completed, [], 'unfinished: the next sweep resumes it');
  const reason = 'The host did not start this Sneaky Lynk within 15 minutes of its start time.';
  const later = harness({ eventCount: 2, eventOverrides: {
    1: lynkEvent({ status: 'cancelled', cancel_reason: reason, cancelled_at: minutesAgo(300) }),
    2: lynkEvent({ status: 'cancelled', cancel_reason: 'Owner cancelled', cancelled_at: minutesAgo(10) }),
  }, due: { 1: 'resume' }, cancelReplies: { 1: [more, { ok: true, done: true }] } });
  const got = await later.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.deepEqual(later.cancelCalls.map(c => c.body.eventId), [1, 1], 'only the no-show cancellation is resumed, past two hours');
  assert.deepEqual(later.completed, [1]);
  assert.equal(got.body.changed, 2, 'a resumed run is not a new cancellation; both rooms close');
});

test('a refused or unreachable refund is reported and leaves the event and room untouched', async () => {
  for (const reply of [{ ok: false, error: { message: 'This event is not a host no-show' } }, 'network']) {
    const h = harness({ eventCount: 1, eventOverrides: { 1: lynkEvent() }, due: { 1: 'claim' }, cancelReplies: { 1: [reply] } });
    const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
    assert.equal(got.status, 500);
    assert.deepEqual(got.body.failed, [1]);
    assert.deepEqual(h.ended, []);
    assert.equal(h.rooms[0].status, 'open');
    assert.deepEqual(h.completed, []);
  }
});

test('an unreadable no-show check is reported and skips that event only', async () => {
  const h = harness({ eventOverrides: { 1: lynkEvent(), 2: { status: 'cancelled' } }, dueErrorFor: [1] });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 500);
  assert.deepEqual(got.body.failed, [1]);
  assert.deepEqual(h.ended, ['room-2']);
});

test('the sweep pages through event_lynk_sweep_page and never reads settled events itself', () => {
  const source = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8');
  assert.match(source, /s\.rpc\("event_lynk_sweep_page"/);
  assert.doesNotMatch(source, /\.not\("lynk_room_id", "is", null\)/);
});

test('the sweep resumes each unfinished host-live notice, after syncing every lifecycle', async () => {
  const h = harness({ unfinishedNotices: [2, 7] });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 200);
  assert.equal(got.body.noticesResumed, 2);
  assert.deepEqual(h.noticeCalls, [{ read: true, syncedFirst: [1, 2] }, { resumed: 2 }, { resumed: 7 }],
    'event 7 has no linked room any more and is still resumed, so its notice can be given up');
  const quiet = harness();
  assert.deepEqual((await quiet.sweep({ 'x-cron-secret': 'cron-secret' })).body, { ok: true, checked: 2, changed: 0, failed: [], noticesResumed: 0 });
  assert.deepEqual(quiet.noticeCalls.filter(call => call.resumed), [], 'nothing is resumed when nothing is unfinished');
});

test('a notice the sweep could not finish is reported as 500 and the others are still resumed', async () => {
  for (const [result, failed] of [['sending', [1]], ['failed', [1]], ['throws', [1]], ['sent', []], ['not_applicable', []]]) {
    const h = harness({ unfinishedNotices: [1, 2], noticeResults: { 1: result } });
    const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
    assert.equal(got.status, failed.length ? 500 : 200, result);
    assert.deepEqual(got.body.failed, failed, result);
    assert.deepEqual(h.noticeCalls.filter(call => call.resumed).map(call => call.resumed), [1, 2], result);
  }
});

test('an unreadable notice record is a failed sweep, and the room lifecycle work is still done', async () => {
  const h = harness({ unfinishedNotices: 'offline', eventOverrides: { 2: { status: 'cancelled' } } });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 500);
  assert.deepEqual({ ok: got.body.ok, changed: got.body.changed, failed: got.body.failed }, { ok: false, changed: 1, failed: [] });
  assert.deepEqual(h.ended, ['room-2']);
});

test('unfinished live notices go through the shared notice module, and the sweep never writes a notification or sends a push itself', async () => {
  const h = harness({ unfinishedNotices: [1, 2], eventOverrides: { 2: { status: 'cancelled' } } });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 200);
  assert.equal(got.body.noticesResumed, 2);
  assert.deepEqual(h.noticeCalls.filter(call => call.resumed).map(call => call.resumed), [1, 2],
    'both notices are resumed by _shared/event-lynk-live-notice.ts');
  assert.ok(h.tablesTouched.includes('events'), 'the fake saw the sweep run');
  assert.deepEqual(h.tablesTouched.filter(table => table === 'notifications' || table === 'push_tokens'), []);
  assert.deepEqual(h.cancelCalls.filter(call => /exp\.host|push/i.test(String(call.url))), []);
});

test('authorized RTC sweep retries failed DELETEs, acknowledges only removals, and does not run events', async () => {
  const h = harness({
    mediaRooms: [
      {room_id: 97, provider_room_id: 'ended-room'},
      {room_id: 98, provider_room_id: 'unavailable'},
    ],
    mediaPeers: [
      {member_id: 99, provider_room_id: 'active-room', provider_peer_id: 'kicked-peer'},
    ],
    mediaFailures: ['unavailable'],
  });
  assert.equal((await h.sweep({}, {scope:'rtcMediaExpiry'})).status,401);
  assert.deepEqual(h.mediaDeletes,[]);
  const result = await h.sweep({'x-cron-secret':'cron-secret'}, {scope:'rtcMediaExpiry'});
  assert.equal(result.status,500);
  assert.deepEqual(result.body,{ok:false,checked:3,closed:2,failed:1});
  assert.deepEqual(h.rpcCalls,[]);
  assert.deepEqual(h.mediaDeletes,['ended-room','unavailable','active-room/kicked-peer']);
  assert.deepEqual(h.mediaAcks,[
    {table:'video_rooms',column:'rtc_closed_at',id:97,fishjam_room_id:'ended-room',media_transport:'fishjam-webrtc'},
    {table:'video_room_members',column:'rtc_revoked_at',id:99,rtc_peer_id:'kicked-peer'},
  ]);
});


test('a missing database deadline never expires a linked room on a guess', async () => {
  const h = harness({ eventCount: 1, eventOverrides: { 1: lynkEvent() }, deadlineErrorFor: [1] });
  const got = await h.sweep({ 'x-cron-secret': 'cron-secret' });
  assert.equal(got.status, 500);
  assert.deepEqual(got.body.failed, [1]);
  assert.deepEqual(h.ended, []);
});
