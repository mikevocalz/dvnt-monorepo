// The "host is live" notice end to end: the real notice module and start
// helper, run against the real delivery migration in isolated PostgreSQL-WASM.
// The Expo push endpoint, the start RPC and apply_paid_event_lynk_limits are
// the only stand-ins. Not a live migration.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');
const root = path.join(__dirname, '..', 'apps/mobile/supabase');
const migration = fs.readFileSync(path.join(root, 'migrations/20261203110000_event_lynk_live_notice_delivery.sql'), 'utf8');
const shared = path.join(root, 'functions/_shared');
const ROOM = '11111111-1111-4111-8111-111111111111';
const ARG_TYPES = { p_event_id: 'integer', p_actor: 'text', p_max_attempts: 'integer', p_window_seconds: 'integer',
  p_recipients: 'integer[]', p_actor_id: 'integer', p_payload: 'jsonb', p_outcome: 'text', p_error: 'text' };

async function fixture({ push = 'ok', failTables = {}, edgeRuntime = false } = {}) {
  const pg = new PGlite();
  await pg.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TYPE public.enum_notifications_type AS ENUM ('like', 'event_broadcast');
    CREATE TABLE public.events (id integer PRIMARY KEY, host_id text, title text, status text DEFAULT 'active',
      start_date timestamptz DEFAULT now(), location_type text DEFAULT 'virtual', lynk_room_id uuid, ticketing_enabled boolean DEFAULT true);
    CREATE TABLE public.event_lynk_lifecycle (event_id integer PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE, state text NOT NULL DEFAULT 'scheduled');
    CREATE TABLE public.tickets (id serial PRIMARY KEY, event_id integer NOT NULL, user_id text, status text DEFAULT 'active', category text DEFAULT 'admission');
    CREATE TABLE public.users (id integer PRIMARY KEY, auth_id text UNIQUE);
    CREATE TABLE public.push_tokens (user_id integer, token text);
    CREATE TABLE public.notifications (id serial PRIMARY KEY, recipient_id integer NOT NULL, actor_id integer,
      type public.enum_notifications_type NOT NULL, entity_type text, entity_id text, entity_payload jsonb, created_at timestamptz DEFAULT now());
    CREATE TABLE public.ticket_types (event_id integer, category text, price_cents integer, quantity_total integer, is_active boolean);
    CREATE TABLE public.organizer_accounts (host_id text, stripe_account_id text, charges_enabled boolean);
    CREATE TABLE public.video_rooms (uuid uuid, status text, max_participants integer, ends_at timestamptz);
    INSERT INTO public.events(id, host_id, title, lynk_room_id) VALUES (9, 'host-auth', 'Basement Set', '${ROOM}');
    INSERT INTO public.events(id, host_id, title, location_type, lynk_room_id) VALUES (10, 'host-auth', 'Rooftop', 'physical', '${ROOM.replace(/1/g, '2')}');
    INSERT INTO public.users VALUES (1, 'ann-auth'), (2, 'bo-auth'), (3, 'cy-auth'), (4, 'host-auth'), (5, 'gone-auth');
    INSERT INTO public.tickets(event_id, user_id, status, category) VALUES
      (9, 'ann-auth', 'active', 'admission'), (9, 'ann-auth', 'active', 'admission'), (9, 'bo-auth', 'scanned', 'admission'),
      (9, 'cy-auth', 'active', 'admission'), (9, 'host-auth', 'active', 'admission'), (9, 'gone-auth', 'refunded', 'admission'),
      (9, NULL, 'active', 'admission'), (10, 'ann-auth', 'active', 'admission');
    INSERT INTO public.push_tokens VALUES (1, 'ann-phone'), (1, 'ann-watch'), (3, 'cy-phone'), (4, 'host-phone');
  `);
  await pg.exec(migration);

  const fail = { ...failTables };
  const limitCalls = [];
  const failing = (name) => { if (!(fail[name] > 0)) return false; fail[name] -= 1; return true; };
  // The part of the Supabase client the notice uses, translated to SQL.
  const db = {
    async rpc(name, args) {
      if (name === 'start_event_lynk_atomic') {
        const { rows } = await pg.query(`INSERT INTO public.event_lynk_lifecycle(event_id, state) VALUES ($1, 'live')
          ON CONFLICT (event_id) DO UPDATE SET state = 'live' WHERE event_lynk_lifecycle.state <> 'live' RETURNING 1`, [args.p_event_id]);
        return { data: { ok: true, started: rows.length === 1, admitted: 0 }, error: null };
      }
      // The paid-room rule lives in SQL (20261210180000_sneaky_lynk_event_seats.sql)
      // and is tested in scripts/test-sneaky-lynk-event-seats.cjs. These events'
      // organizer cannot take payments, so the rule applies nothing.
      if (name === 'apply_paid_event_lynk_limits') {
        limitCalls.push(args.p_event_id);
        return { data: null, error: null };
      }
      if (failing(name)) return { data: null, error: { message: `${name} offline` } };
      const keys = Object.keys(args);
      const call = `public.${name}(${keys.map((key, i) => `${key} => $${i + 1}::${ARG_TYPES[key]}`).join(', ')})`;
      try {
        const { rows } = await pg.query(`SELECT * FROM ${call} AS result`,
          keys.map((key) => (ARG_TYPES[key] === 'jsonb' ? JSON.stringify(args[key]) : args[key])));
        return { data: name.startsWith('claim_') ? rows.map((row) => row.result) : rows[0].result, error: null };
      } catch (error) {
        return { data: null, error: { message: error.message, code: error.code } };
      }
    },
    from(table) {
      const where = [];
      const values = [];
      let columns = '*';
      let tail = '';
      const run = async () => {
        if (failing(table)) return { data: null, error: { message: `${table} offline` } };
        const { rows } = await pg.query(
          `SELECT ${columns} FROM public.${table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${tail}`, values);
        return { data: rows, error: null };
      };
      const q = {
        select: (list) => { columns = list; return q; },
        eq: (key, value) => { values.push(value); where.push(`${key} = $${values.length}`); return q; },
        lt: (key, value) => { values.push(value); where.push(`${key} < $${values.length}`); return q; },
        in: (key, list) => { values.push(list.map(String)); where.push(`${key}::text = ANY($${values.length}::text[])`); return q; },
        order: (key, { ascending }) => { tail += ` ORDER BY ${key} ${ascending ? 'ASC' : 'DESC'}`; return q; },
        limit: (n) => { tail += ` LIMIT ${Number(n)}`; return q; },
        update: () => q,
        maybeSingle: async () => { const res = await run(); return res.error ? res : { data: res.data[0] ?? null, error: null }; },
        then: (ok, bad) => run().then(ok, bad),
      };
      return q;
    },
  };

  const answers = [].concat(push);
  const requests = [];
  const errors = [];
  const background = [];
  const scope = {
    console: { log() {}, warn() {}, error: (...args) => errors.push(args.map(String).join(' ')) },
    fetch: async (_url, init) => {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === 'throws') throw new Error('network down');
      requests.push({ answer, to: JSON.parse(init.body).map((message) => message.to) });
      return answer === 'ok' ? { ok: true, status: 200 } : { ok: false, status: answer };
    },
    setTimeout: (resolve) => resolve(),
    Deno: { env: { get: () => undefined } },
    globalThis: edgeRuntime ? { EdgeRuntime: { waitUntil: (work) => background.push(work) } } : {},
  };
  const modules = {};
  const load = (file) => {
    if (modules[file]) return modules[file];
    const exports = modules[file] = {};
    const source = ts.transpileModule(fs.readFileSync(path.join(shared, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('exports', 'require', ...Object.keys(scope), source)(exports, (name) => load(path.basename(name)), ...Object.values(scope));
    return exports;
  };
  const notice = load('event-lynk-live-notice.ts');
  const { startEventLynk } = load('event-lynk-start.ts');
  const one = async (sql, params) => (await pg.query(sql, params)).rows[0];
  return {
    pg, db, notice, errors, requests, limitCalls,
    start: async (eventId = 9) => {
      const result = await startEventLynk(db, { id: eventId, lynk_room_id: ROOM }, 'host-auth');
      await Promise.all(background);
      return result;
    },
    resume: (eventId = 9) => notice.resumeEventLynkLiveNotice(db, eventId),
    inApp: async () => (await pg.query('SELECT recipient_id, actor_id, type::text, entity_type, entity_id, entity_payload FROM public.notifications ORDER BY recipient_id, id')).rows,
    delivered: () => requests.filter((request) => request.answer === 'ok').flatMap((request) => request.to).sort(),
    attempted: () => requests.flatMap((request) => request.to).sort(),
    record: (eventId = 9) => one('SELECT state, attempts, last_error, actor FROM public.event_lynk_live_notices WHERE event_id = $1', [eventId]),
    pushStates: async () => Object.fromEntries((await pg.query(
      'SELECT recipient_id, push_state FROM public.event_lynk_live_notice_deliveries ORDER BY recipient_id')).rows.map((row) => [row.recipient_id, row.push_state])),
    close: () => pg.close(),
  };
}
const NOTE = { actor_id: 4, type: 'event_broadcast', entity_type: 'event', entity_id: '9',
  entity_payload: { title: 'Basement Set', body: 'The host is live. Open the event to join.' } };
const everyoneOnce = [1, 2, 3].map((recipient_id) => ({ recipient_id, ...NOTE }));

test('a start writes one in-app notification and one push per holder, and records the notice as sent', async () => {
  const h = await fixture();
  try {
    assert.deepEqual(await h.start(), { ok: true, started: true, admitted: 0 });
    assert.deepEqual(await h.inApp(), everyoneOnce, 'ann once despite two tickets; not the host, the refund, the guest ticket or the other event');
    assert.deepEqual(h.delivered(), ['ann-phone', 'ann-watch', 'cy-phone']);
    assert.deepEqual(await h.record(), { state: 'sent', attempts: 1, last_error: null, actor: 'host-auth' });
    assert.deepEqual(await h.pushStates(), { 1: 'sent', 2: 'no_device', 3: 'sent' });
    assert.deepEqual(h.errors, []);
    assert.deepEqual(await h.start(), { ok: true, started: false, admitted: 0 });
    assert.deepEqual(await h.resume(), { notified: 0, pushed: 0, state: 'sent' });
    assert.deepEqual(await h.inApp(), everyoneOnce);
    assert.equal(h.requests.length, 1);
  } finally { await h.close(); }
});

test('an event that is not a Sneaky Lynk event records and sends nothing', async () => {
  const h = await fixture();
  try {
    await h.start(10);
    assert.equal(await h.record(10), undefined);
    assert.deepEqual(await h.inApp(), []);
    assert.deepEqual(h.requests, []);
  } finally { await h.close(); }
});

test('every transient failure is retried in the background and each holder is still told once', async () => {
  for (const failTables of [{ begin_event_lynk_live_notice: 2 }, { tickets: 2 }, { users: 1 }, { deliver_event_lynk_live_in_app: 2 },
    { claim_event_lynk_live_pushes: 1 }, { push_tokens: 2 }, { settle_event_lynk_live_notice: 2 }, { deliver_event_lynk_live_in_app: 1, push_tokens: 2 }]) {
    const h = await fixture({ edgeRuntime: true, failTables });
    try {
      await h.start();
      const label = JSON.stringify(failTables);
      assert.deepEqual(await h.inApp(), everyoneOnce, label);
      assert.deepEqual(h.attempted(), ['ann-phone', 'ann-watch', 'cy-phone'], label);
      assert.equal((await h.record()).state, 'sent', label);
    } finally { await h.close(); }
  }
});

test('a refused push is sent again, an unconfirmed one never is', async () => {
  const refused = await fixture({ edgeRuntime: true, push: [503, 429, 'ok'] });
  try {
    await refused.start();
    assert.equal(refused.requests.length, 3);
    assert.deepEqual(refused.delivered(), ['ann-phone', 'ann-watch', 'cy-phone']);
    assert.deepEqual(await refused.inApp(), everyoneOnce);
    assert.deepEqual(await refused.record(), { state: 'sent', attempts: 3, last_error: null, actor: 'host-auth' });
  } finally { await refused.close(); }
  for (const push of ['throws', 502]) {
    const unknown = await fixture({ edgeRuntime: true, push });
    try {
      await unknown.start();
      assert.ok(unknown.requests.length <= 1, `${push}: one request at most`);
      assert.deepEqual(await unknown.pushStates(), { 1: 'unconfirmed', 2: 'no_device', 3: 'unconfirmed' });
      assert.deepEqual(await unknown.record(), { state: 'sent', attempts: 1, last_error: 'push unconfirmed', actor: 'host-auth' });
      await unknown.resume();
      assert.ok(unknown.requests.length <= 1);
      assert.deepEqual(await unknown.inApp(), everyoneOnce);
    } finally { await unknown.close(); }
  }
});

test('what the start could not finish is listed for the sweep once it has gone quiet, and finished there', async () => {
  const h = await fixture({ edgeRuntime: true, failTables: { push_tokens: 3 } });
  try {
    await h.start();
    assert.deepEqual(await h.inApp(), everyoneOnce);
    assert.deepEqual(await h.record(), { state: 'sending', attempts: 3, last_error: 'push token read failed', actor: 'host-auth' });
    assert.deepEqual(await h.notice.unfinishedEventLynkLiveNotices(h.db), [], 'not while the start may still be working it');
    assert.deepEqual(await h.notice.unfinishedEventLynkLiveNotices(h.db, Date.now() + h.notice.LIVE_NOTICE_RESUME_AFTER_MS + 1000), [9]);
    assert.deepEqual(await h.resume(), { notified: 0, pushed: 3, state: 'sent' });
    assert.deepEqual(await h.inApp(), everyoneOnce);
    assert.deepEqual(h.delivered(), ['ann-phone', 'ann-watch', 'cy-phone']);
    assert.deepEqual(await h.notice.unfinishedEventLynkLiveNotices(h.db, Date.now() + 3600_000), []);
  } finally { await h.close(); }
});

test('a notice is given up after its attempts, after its window, or once the room is not live', async () => {
  const worn = await fixture({ failTables: { push_tokens: Infinity } });
  try {
    await worn.start();
    for (let attempt = 2; attempt <= worn.notice.LIVE_NOTICE_MAX_ATTEMPTS; attempt++) assert.equal((await worn.resume()).state, 'sending');
    assert.equal((await worn.resume()).state, 'failed');
    assert.deepEqual(await worn.record(), { state: 'failed', attempts: 6, last_error: 'attempts_exhausted: push token read failed', actor: 'host-auth' });
    assert.match(worn.errors.at(-1), /event 9 notice given up after 6 attempt\(s\): attempts_exhausted: push token read failed/);
    assert.deepEqual(await worn.inApp(), everyoneOnce);
    assert.deepEqual(worn.requests, []);
  } finally { await worn.close(); }

  const stale = await fixture({ failTables: { tickets: 1 } });
  try {
    await stale.start();
    await stale.pg.query("UPDATE public.event_lynk_live_notices SET created_at = created_at - interval '31 minutes'");
    assert.equal((await stale.resume()).state, 'failed');
    assert.match((await stale.record()).last_error, /^window_expired: /);
    assert.deepEqual(await stale.inApp(), []);
  } finally { await stale.close(); }

  for (const sql of ["UPDATE public.event_lynk_lifecycle SET state = 'ended'", "UPDATE public.events SET status = 'cancelled'",
    "UPDATE public.events SET lynk_room_id = NULL", "UPDATE public.events SET location_type = 'physical'"]) {
    const over = await fixture({ failTables: { tickets: 1 } });
    try {
      await over.start();
      await over.pg.exec(sql);
      assert.equal((await over.resume()).state, 'failed', sql);
      assert.match((await over.record()).last_error, /^room_no_longer_live: /);
      assert.deepEqual(await over.inApp(), []);
      assert.deepEqual(over.requests, []);
    } finally { await over.close(); }
  }
});

test('the record refuses a second delivery whoever asks, and only a start with a live room can begin one', async () => {
  const h = await fixture();
  try {
    const call = (sql, params) => h.pg.query(sql, params).then((result) => result.rows.map((row) => Object.values(row)[0]));
    assert.deepEqual(await call("SELECT public.begin_event_lynk_live_notice(9, 'host-auth', 6, 1800)"), [{ state: 'not_applicable' }], 'the room is not live');
    assert.deepEqual(await call("SELECT public.deliver_event_lynk_live_in_app(9, ARRAY[1,2], 4, '{}'::jsonb)"), [0], 'no notice, no delivery');
    assert.deepEqual(await call('SELECT * FROM public.claim_event_lynk_live_pushes(9, ARRAY[1,2])'), []);
    await h.pg.exec("INSERT INTO public.event_lynk_lifecycle VALUES (9, 'live')");
    assert.deepEqual(await call('SELECT public.begin_event_lynk_live_notice(9, NULL, 6, 1800)'), [{ state: 'not_applicable' }], 'a resume begins nothing');
    assert.deepEqual(await call("SELECT public.begin_event_lynk_live_notice(9, 'host-auth', 6, 1800)"), [{ state: 'sending', attempts: 1, actor: 'host-auth' }]);
    assert.deepEqual(await call("SELECT public.begin_event_lynk_live_notice(9, 'someone-else', 6, 1800)"), [{ state: 'sending', attempts: 2, actor: 'host-auth' }], 'the first actor stays the sender');

    assert.deepEqual(await call("SELECT public.deliver_event_lynk_live_in_app(9, ARRAY[1,2,2,NULL], 4, '{\"title\":\"T\"}'::jsonb)"), [2]);
    assert.deepEqual(await call("SELECT public.deliver_event_lynk_live_in_app(9, ARRAY[1,2,3], 4, '{\"title\":\"T\"}'::jsonb)"), [1], 'only the holder not yet told');
    assert.deepEqual(await call("SELECT public.deliver_event_lynk_live_in_app(9, ARRAY[1,2,3], 4, '{\"title\":\"T\"}'::jsonb)"), [0]);
    assert.deepEqual(await call('SELECT count(*)::int FROM public.notifications'), [3]);

    assert.deepEqual((await call('SELECT * FROM public.claim_event_lynk_live_pushes(9, ARRAY[1,2,3])')).sort(), [1, 2, 3]);
    assert.deepEqual(await call('SELECT * FROM public.claim_event_lynk_live_pushes(9, ARRAY[1,2,3])'), [], 'a claimed push is not handed out again');
    assert.deepEqual(await call("SELECT public.complete_event_lynk_live_pushes(9, ARRAY[1], 'sent')"), [1]);
    assert.deepEqual(await call("SELECT public.complete_event_lynk_live_pushes(9, ARRAY[2], 'retry')"), [1]);
    assert.deepEqual(await call("SELECT public.complete_event_lynk_live_pushes(9, ARRAY[1], 'retry')"), [0], 'a sent push cannot be put back in the queue');
    assert.deepEqual(await call('SELECT * FROM public.claim_event_lynk_live_pushes(9, ARRAY[1,2,3])'), [2], 'only the refused one; 3 is still claimed and stays so');
    await assert.rejects(h.pg.query("SELECT public.complete_event_lynk_live_pushes(9, ARRAY[2], 'maybe')"), /Unknown push outcome/);

    assert.deepEqual(await call("SELECT public.settle_event_lynk_live_notice(9, NULL, 'tickets offline')"),
      [{ state: 'sending', attempts: 2, in_app_owed: 0, push_owed: 0, push_unconfirmed: 0 }], 'unknown holders never finish a notice');
    assert.deepEqual(await call("SELECT public.settle_event_lynk_live_notice(9, ARRAY[1,2,3,5], NULL)"),
      [{ state: 'sending', attempts: 2, in_app_owed: 1, push_owed: 1, push_unconfirmed: 2 }], 'holder 5 was never enrolled and is owed both');
    assert.equal((await h.record()).last_error, 'tickets offline', 'the last error stays until the notice is out');
    assert.deepEqual(await call("SELECT public.settle_event_lynk_live_notice(9, ARRAY[1,2,3], NULL)"),
      [{ state: 'sent', attempts: 2, in_app_owed: 0, push_owed: 0, push_unconfirmed: 2 }]);
    assert.deepEqual(await call("SELECT public.deliver_event_lynk_live_in_app(9, ARRAY[5], 4, '{}'::jsonb)"), [0], 'a finished notice delivers nothing more');
    assert.deepEqual(await call('SELECT * FROM public.claim_event_lynk_live_pushes(9, ARRAY[5])'), []);
    assert.deepEqual(await call("SELECT public.begin_event_lynk_live_notice(9, 'host-auth', 6, 1800)"), [{ state: 'sent', attempts: 2 }]);
  } finally { await h.close(); }
});

test('the record is closed to app roles and written only through its functions', async () => {
  const h = await fixture();
  try {
    const { rows } = await h.pg.query(`
      SELECT p.proname AS name,
             has_function_privilege('anon', p.oid, 'execute') AS anon,
             has_function_privilege('authenticated', p.oid, 'execute') AS authenticated,
             has_function_privilege('service_role', p.oid, 'execute') AS service
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE '%event_lynk_live%' ORDER BY 1`);
    assert.deepEqual(rows.map((row) => row.name), ['begin_event_lynk_live_notice', 'claim_event_lynk_live_pushes',
      'complete_event_lynk_live_pushes', 'deliver_event_lynk_live_in_app', 'settle_event_lynk_live_notice']);
    for (const row of rows) assert.deepEqual([row.anon, row.authenticated, row.service], [false, false, true], row.name);
    for (const table of ['event_lynk_live_notices', 'event_lynk_live_notice_deliveries']) {
      const grants = (await h.pg.query(`SELECT has_table_privilege('service_role', 'public.${table}', 'select') AS service_reads,
        has_table_privilege('service_role', 'public.${table}', 'insert, update, delete') AS service_writes,
        has_table_privilege('authenticated', 'public.${table}', 'select') AS member_reads,
        has_table_privilege('anon', 'public.${table}', 'select') AS anon_reads,
        (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.${table}'::regclass) AS rls`)).rows[0];
      assert.deepEqual(grants, { service_reads: true, service_writes: false, member_reads: false, anon_reads: false, rls: true }, table);
    }
    await h.start();
    await h.pg.exec('DELETE FROM public.events WHERE id = 9');
    assert.equal((await h.pg.query('SELECT count(*)::int AS n FROM public.event_lynk_live_notice_deliveries')).rows[0].n, 0, 'the record goes with its event');
  } finally { await h.close(); }
});
