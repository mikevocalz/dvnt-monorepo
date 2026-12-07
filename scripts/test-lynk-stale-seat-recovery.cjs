// Real admission SQL, real stale-seat SQL and the production recovery helper
// in isolated PostgreSQL-WASM. No production credentials or live rooms.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(__dirname, '..');
const migration = name => fs.readFileSync(path.join(root, 'apps/mobile/supabase/migrations', name), 'utf8');
const helper = { exports: {} };
new Function('exports', 'console', ts.transpileModule(fs.readFileSync(path.join(root,
  'apps/mobile/supabase/functions/_shared/lynk-seat-recovery.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(helper.exports, { error() {} });
const { admitWithSeatRecovery } = helper.exports;

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.video_rooms (id serial PRIMARY KEY, uuid uuid NOT NULL DEFAULT gen_random_uuid(),
      room_kind text NOT NULL DEFAULT 'lynk', status varchar DEFAULT 'open', max_participants integer DEFAULT 12,
      participant_count integer DEFAULT 0, ends_at timestamptz);
    CREATE TABLE public.video_room_members (id serial PRIMARY KEY, room_id integer NOT NULL, user_id text NOT NULL,
      role varchar DEFAULT 'participant', status varchar DEFAULT 'active', joined_at timestamptz DEFAULT now(),
      left_at timestamptz, last_seen_at timestamptz, hand_raised boolean NOT NULL DEFAULT false,
      is_anonymous boolean NOT NULL DEFAULT false, anon_label text, UNIQUE (room_id, user_id));
    CREATE TABLE public.video_room_bans (room_id integer NOT NULL, user_id text NOT NULL, expires_at timestamptz);
    CREATE TABLE public.lynk_cohost_invites (id serial PRIMARY KEY, room_id integer NOT NULL, inviter_id text NOT NULL,
      invitee_id text NOT NULL, status text NOT NULL DEFAULT 'pending', responded_at timestamptz);
    INSERT INTO public.video_rooms(id, max_participants) VALUES (7, 3), (8, 3);
  `);
  await db.exec(migration('20261015031100_lynk_atomic_member_admission.sql'));
  await db.exec(migration('20261202220000_lynk_release_stale_seats.sql'));
  const calls = [];
  const client = { rpc: async (name, args) => {
    calls.push(name);
    try {
      if (name === 'lynk_admit_member_atomic') return { data: (await db.query(
        'SELECT public.lynk_admit_member_atomic($1,$2,$3) AS r', [args.p_room_id, args.p_user_id, args.p_anonymous])).rows[0].r, error: null };
      assert.equal(name, 'release_stale_lynk_seats');
      return { data: (await db.query('SELECT public.release_stale_lynk_seats($1) AS r', [args.p_room_id])).rows[0].r, error: null };
    } catch (error) { return { data: null, error }; }
  } };
  const join = (user, room = 7) => admitWithSeatRecovery(client, { p_room_id: room, p_user_id: user, p_anonymous: false });
  const seen = (user, ago, room = 7) => db.query(
    `UPDATE public.video_room_members SET last_seen_at = now() - $3::interval, joined_at = now() - interval '1 hour' WHERE room_id=$1 AND user_id=$2`, [room, user, ago]);
  const member = async (user, room = 7) => (await db.query(
    'SELECT status, left_at IS NOT NULL AS left, hand_raised FROM public.video_room_members WHERE room_id=$1 AND user_id=$2', [room, user])).rows[0];
  return { db, calls, join, seen, member };
}

test('a full room gives a vanished guest\'s seat to the next person', async () => {
  const h = await fixture();
  try {
    for (const user of ['host', 'ana', 'ben']) assert.equal((await h.join(user)).data.ok, true);
    await h.db.query("UPDATE public.video_room_members SET role='host' WHERE user_id='host'");
    await h.db.query("UPDATE public.video_room_members SET hand_raised=true WHERE user_id='ben'");
    await h.seen('host', '10 seconds'); await h.seen('ana', '20 seconds'); await h.seen('ben', '4 minutes');
    const cam = await h.join('cam');
    assert.equal(cam.data.ok, true, JSON.stringify(cam));
    assert.equal(cam.data.current, 3);
    assert.deepEqual(await h.member('ben'), { status: 'left', left: true, hand_raised: false });
    assert.equal((await h.member('ana')).status, 'active');
    assert.equal((await h.db.query('SELECT participant_count FROM public.video_rooms WHERE id=7')).rows[0].participant_count, 3);
  } finally { await h.db.close(); }
});

test('a room full of present people stays full', async () => {
  const h = await fixture();
  try {
    for (const user of ['host', 'ana', 'ben']) await h.join(user);
    await h.seen('host', '10 seconds'); await h.seen('ana', '100 seconds'); await h.seen('ben', '170 seconds');
    const refused = await h.join('cam');
    assert.deepEqual(refused.data, { ok: false, reason: 'room_full', current: 3, max: 3 });
    assert.deepEqual(h.calls.slice(-2), ['lynk_admit_member_atomic', 'release_stale_lynk_seats'], 'no second admission without a freed seat');
    for (const user of ['host', 'ana', 'ben']) assert.equal((await h.member(user)).status, 'active');
  } finally { await h.db.close(); }
});

test('hosts and co-hosts never lose their seat, and a just-joined guest is not stale', async () => {
  const h = await fixture();
  try {
    for (const user of ['host', 'cohost', 'fresh']) await h.join(user);
    await h.db.query("UPDATE public.video_room_members SET role='host' WHERE user_id='host'");
    await h.db.query("UPDATE public.video_room_members SET role='co-host' WHERE user_id='cohost'");
    await h.seen('host', '1 hour'); await h.seen('cohost', '1 hour');
    assert.equal((await h.join('cam')).data.reason, 'room_full');
    for (const user of ['host', 'cohost', 'fresh']) assert.equal((await h.member(user)).status, 'active', user);
  } finally { await h.db.close(); }
});

test('recovery is not run when there is room, and touches only the asked room', async () => {
  const h = await fixture();
  try {
    await h.join('host'); await h.join('ana');
    await h.join('other-host', 8); await h.join('idle', 8);
    await h.seen('idle', '1 hour', 8);
    h.calls.length = 0;
    assert.equal((await h.join('ben')).data.ok, true);
    assert.deepEqual(h.calls, ['lynk_admit_member_atomic']);
    await h.seen('ana', '1 hour'); await h.seen('ben', '1 hour');
    assert.equal((await h.join('cam')).data.ok, true);
    assert.equal((await h.member('idle', 8)).status, 'active', 'room 8 untouched');
  } finally { await h.db.close(); }
});

test('the release function is service-only, refuses a short window and ignores ended rooms', async () => {
  const h = await fixture();
  try {
    const { rows } = await h.db.query(`SELECT has_function_privilege('anon','public.release_stale_lynk_seats(integer,interval)','execute') AS anon,
      has_function_privilege('authenticated','public.release_stale_lynk_seats(integer,interval)','execute') AS authenticated,
      has_function_privilege('service_role','public.release_stale_lynk_seats(integer,interval)','execute') AS service`);
    assert.deepEqual(rows[0], { anon: false, authenticated: false, service: true });
    await assert.rejects(h.db.query("SELECT public.release_stale_lynk_seats(7, interval '30 seconds')"), /at least two minutes/);
    await h.join('host'); await h.join('ana'); await h.seen('ana', '1 hour');
    await h.db.query("UPDATE public.video_rooms SET status='ended' WHERE id=7");
    assert.equal((await h.db.query('SELECT public.release_stale_lynk_seats(7) AS r')).rows[0].r, 0);
    assert.equal((await h.member('ana')).status, 'active');
  } finally { await h.db.close(); }
});
