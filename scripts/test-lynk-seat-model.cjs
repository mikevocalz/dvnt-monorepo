// Seat model (docs/adr/006-lynk-seat-model.md) against the real migrations in
// isolated PostgreSQL-WASM. No production credentials or live rooms.
//   NODE_PATH=<directory with @electric-sql/pglite> node --test scripts/test-lynk-seat-model.cjs
// LYNK_SEAT_BASELINE=1 runs the same cases without the seat migration, to show
// which ones the old allocator fails.
// LYNK_SEAT_PG_URL=postgres://... also runs the concurrent cases against a real
// local Postgres (needs `pg` on NODE_PATH). Never point it at production.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = name => readFileSync(resolve(
  __dirname, '../apps/mobile/supabase/migrations', name,
), 'utf8');
const MIGRATIONS = [
  '20261015031100_lynk_atomic_member_admission.sql',
  '20261107150000_event_lynk_atomic_admission_window.sql',
  '20261202220000_lynk_release_stale_seats.sql',
  ...(process.env.LYNK_SEAT_BASELINE ? [] : ['20261210023309_lynk_seat_model.sql', '20261211092500_lynk_audio_stage.sql']),
];
const SCHEMA = `
  DO $$ BEGIN
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  CREATE TABLE public.video_rooms (
    id serial PRIMARY KEY, uuid uuid NOT NULL DEFAULT gen_random_uuid(),
    room_kind text NOT NULL DEFAULT 'lynk', has_video boolean DEFAULT true, status varchar DEFAULT 'open',
    max_participants integer DEFAULT 50, participant_count integer DEFAULT 0,
    created_at timestamptz DEFAULT now(), ends_at timestamptz
  );
  CREATE TABLE public.events (id serial PRIMARY KEY, lynk_room_id uuid, host_id text,
    status text DEFAULT 'active', start_date timestamptz, end_date timestamptz);
  CREATE TABLE public.event_lynk_lifecycle (event_id integer, state text);
  CREATE TABLE public.video_room_members (
    id serial PRIMARY KEY, room_id integer NOT NULL, user_id text NOT NULL,
    role varchar DEFAULT 'participant' CHECK(role IN ('host','co-host','moderator','speaker','participant')), status varchar DEFAULT 'active',
    joined_at timestamptz DEFAULT now(), left_at timestamptz, last_seen_at timestamptz,
    hand_raised boolean NOT NULL DEFAULT false, is_anonymous boolean NOT NULL DEFAULT false,
    anon_label text, UNIQUE (room_id, user_id)
  );
  CREATE TABLE public.video_room_bans (room_id integer NOT NULL, user_id text NOT NULL, expires_at timestamptz);
  CREATE TABLE public.lynk_cohost_invites (
    id serial PRIMARY KEY, room_id integer NOT NULL, inviter_id text NOT NULL,
    invitee_id text NOT NULL, status text NOT NULL DEFAULT 'pending', responded_at timestamptz
  );
`;

async function install(db) {
  await db.exec(SCHEMA);
  for (const name of MIGRATIONS) await db.exec(migration(name));
  // Re-applying the newest migration must be harmless.
  await db.exec(migration(MIGRATIONS[MIGRATIONS.length - 1]));
}

function helpers(query) {
  const one = async (sql, args) => (await query(sql, args)).rows[0];
  const h = {
    async room(max = 50) {
      const { id } = await one('INSERT INTO video_rooms(max_participants) VALUES ($1) RETURNING id', [max]);
      await query(`INSERT INTO video_room_members(room_id,user_id,role) VALUES ($1,'host','host')`, [id]);
      return id;
    },
    admit: async (room, user, anonymous = false) =>
      (await one('SELECT public.lynk_admit_member_atomic($1,$2,$3) AS r', [room, user, anonymous])).r,
    accept: async (invite, user) =>
      (await one('SELECT public.lynk_accept_cohost_atomic($1,$2) AS r', [invite, user])).r,
    invite: async (room, invitee, inviter = 'host') =>
      (await one('SELECT public.lynk_invite_cohost_atomic($1,$2,$3) AS r', [room, inviter, invitee])).r,
    role: async (room, target, newRole, actor = 'host') =>
      (await one('SELECT public.lynk_change_role_atomic($1,$2,$3,$4) AS r', [room, actor, target, newRole])).r,
    seats: async room => one('SELECT * FROM public.lynk_room_seats($1)', [room]),
    async fill(room, from, count) {
      for (let i = from; i < from + count; i += 1) {
        const r = await h.admit(room, `guest-${i}`);
        assert.equal(r.ok, true, `guest-${i} should be admitted: ${JSON.stringify(r)}`);
      }
    },
    active: async room => (await one(
      `SELECT count(*)::int AS n FROM video_room_members WHERE room_id=$1 AND status='active'`, [room])).n,
    cohosts: async room => (await one(
      `SELECT count(*)::int AS n FROM video_room_members WHERE room_id=$1 AND role='co-host' AND status NOT IN ('kicked','banned')`, [room])).n,
    pendingInvite: async (room, invitee, inviter = 'host') => (await one(
      'INSERT INTO lynk_cohost_invites(room_id,inviter_id,invitee_id) VALUES ($1,$2,$3) RETURNING id',
      [room, inviter, invitee])).id,
  };
  return h;
}

async function fixture() {
  const db = new PGlite();
  await install(db);
  return { db, ...helpers((sql, args) => db.query(sql, args)) };
}

const seatTest = process.env.LYNK_SEAT_BASELINE
  ? (name, fn) => test(`[baseline] ${name}`, fn)
  : test;

seatTest('seat function: 1 + 49 by default, 2 + 48 once a co-host is named or invited', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    assert.deepEqual(await h.seats(room), { total_seats: 50, host_seats: 1, guest_seats: 49 });
    await h.admit(room, 'ana');
    await h.pendingInvite(room, 'ana');
    assert.deepEqual(await h.seats(room), { total_seats: 50, host_seats: 2, guest_seats: 48 });

    const small = await h.room(5);
    assert.deepEqual(await h.seats(small), { total_seats: 5, host_seats: 1, guest_seats: 4 });
    await h.admit(small, 'ben');
    assert.equal((await h.role(small, 'ben', 'co-host')).ok, true);
    assert.deepEqual(await h.seats(small), { total_seats: 5, host_seats: 2, guest_seats: 3 });

    const unset = (await h.db.query('INSERT INTO video_rooms(max_participants) VALUES (NULL) RETURNING id')).rows[0].id;
    assert.deepEqual(await h.seats(unset), { total_seats: 50, host_seats: 1, guest_seats: 49 });
    const oversized = await h.room(80);
    assert.equal((await h.seats(oversized)).total_seats, 50, 'no room is larger than 50');
    const call = (await h.db.query(`INSERT INTO video_rooms(room_kind) VALUES ('call') RETURNING id`)).rows[0].id;
    assert.equal(await h.seats(call), undefined, 'a personal call has no Lynk seats');
  } finally { await h.db.close(); }
});

seatTest('1 + 49 fills, and guest 50 is refused', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.fill(room, 1, 49);
    assert.equal(await h.active(room), 50);
    const refused = await h.admit(room, 'guest-50');
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, 'room_full');
    assert.equal(refused.guestSeats, 49);
  } finally { await h.db.close(); }
});

seatTest('the host seat is held while the host is away', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.db.query(`UPDATE video_room_members SET status='left' WHERE room_id=$1 AND user_id='host'`, [room]);
    await h.fill(room, 1, 49);
    assert.equal((await h.admit(room, 'guest-50')).reason, 'room_full',
      'a guest cannot take the seat of a host who dropped out');
    const back = await h.admit(room, 'host');
    assert.equal(back.ok, true);
    assert.equal(back.memberRole, 'host');
    assert.equal(await h.active(room), 50);
  } finally { await h.db.close(); }
});

seatTest('2 + 48 fills, and guest 49 is refused when a co-host is named', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.admit(room, 'cohost');
    assert.equal((await h.role(room, 'cohost', 'co-host')).changed, true);
    await h.fill(room, 1, 48);
    assert.equal(await h.active(room), 50);
    const refused = await h.admit(room, 'guest-49');
    assert.equal(refused.reason, 'room_full');
    assert.equal(refused.hostSeats, 2);
    assert.equal(refused.guestSeats, 48);
  } finally { await h.db.close(); }
});

seatTest('guest 49 is refused while a co-host invite is pending, and the invitee gets seat 50', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    const invited = await h.invite(room, 'cohost');
    assert.equal(invited.ok, true);
    await h.fill(room, 1, 48);
    assert.equal((await h.admit(room, 'guest-49')).reason, 'room_full');
    const accepted = await h.accept(invited.inviteId, 'cohost');
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.equal(await h.active(room), 50);
    assert.equal(await h.cohosts(room), 1);
  } finally { await h.db.close(); }
});

seatTest('an invite needs a seat to hold: refused at 1 + 49 for an outsider, promoted in place for a guest', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.fill(room, 1, 49);
    const outsider = await h.invite(room, 'outsider');
    assert.equal(outsider.ok, false);
    assert.equal(outsider.reason, 'room_full');
    assert.equal((await h.db.query('SELECT count(*)::int AS n FROM lynk_cohost_invites')).rows[0].n, 0);

    const inRoom = await h.invite(room, 'guest-7');
    assert.equal(inRoom.ok, true, 'an active guest moves into the co-host seat');
    assert.equal((await h.accept(inRoom.inviteId, 'guest-7')).ok, true);
    assert.equal(await h.active(room), 50);
    assert.deepEqual(await h.seats(room), { total_seats: 50, host_seats: 2, guest_seats: 48 });
  } finally { await h.db.close(); }
});

seatTest('a second co-host is refused on every path', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    for (const user of ['first', 'second']) await h.admit(room, user);
    assert.equal((await h.role(room, 'first', 'co-host')).changed, true);

    const promote = await h.role(room, 'second', 'co-host');
    assert.equal(promote.ok, false);
    assert.equal(promote.reason, 'cohost_taken');

    const invite = await h.invite(room, 'second');
    assert.equal(invite.reason, 'cohost_taken');

    // An invite written before this migration still cannot seat a second co-host.
    const legacy = await h.pendingInvite(room, 'second');
    const accept = await h.accept(legacy, 'second');
    assert.equal(accept.reason, 'cohost_taken');
    assert.equal((await h.db.query('SELECT status FROM lynk_cohost_invites WHERE id=$1', [legacy])).rows[0].status,
      'pending', 'a refused accept does not burn the invite');

    // The co-host cannot nominate another co-host either.
    assert.equal((await h.invite(room, 'third', 'first')).reason, 'not_host');
    assert.equal(await h.cohosts(room), 1);

    // Demoting the co-host frees the seat for the waiting invite.
    assert.equal((await h.role(room, 'first', 'participant')).changed, true);
    assert.equal((await h.accept(legacy, 'second')).ok, true);
    assert.equal(await h.cohosts(room), 1);
  } finally { await h.db.close(); }
});

seatTest('a co-host who dropped out keeps the seat until the host demotes them', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.admit(room, 'cohost');
    await h.role(room, 'cohost', 'co-host');
    await h.db.query(`UPDATE video_room_members SET status='left' WHERE room_id=$1 AND user_id='cohost'`, [room]);
    await h.fill(room, 1, 48);
    assert.equal((await h.admit(room, 'guest-49')).reason, 'room_full');
    const back = await h.admit(room, 'cohost');
    assert.equal(back.ok, true, 'co-host re-entry never gets room_full');
    assert.equal(back.memberRole, 'co-host');

    await h.db.query(`UPDATE video_room_members SET status='left' WHERE room_id=$1 AND user_id='cohost'`, [room]);
    const demoted = await h.role(room, 'cohost', 'participant');
    assert.equal(demoted.changed, true, 'a dropped co-host can be demoted');
    assert.equal((await h.admit(room, 'guest-49')).ok, true, 'their seat goes back to the guests');
  } finally { await h.db.close(); }
});

seatTest('host rejoins a full room', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.admit(room, 'cohost');
    await h.role(room, 'cohost', 'co-host');
    await h.fill(room, 1, 48);
    await h.db.query(`UPDATE video_room_members SET status='left' WHERE room_id=$1 AND user_id='host'`, [room]);
    assert.equal(await h.active(room), 49);
    assert.equal((await h.admit(room, 'late-guest')).reason, 'room_full',
      'the co-host holds the room open; the host seat is still held');
    const back = await h.admit(room, 'host');
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.equal(back.memberRole, 'host');
    assert.equal(await h.active(room), 50);
  } finally { await h.db.close(); }
});

seatTest('a kicked co-host let back in returns as a guest', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.admit(room, 'old');
    await h.role(room, 'old', 'co-host');
    await h.db.query(`UPDATE video_room_members SET status='kicked' WHERE room_id=$1 AND user_id='old'`, [room]);
    await h.admit(room, 'new');
    assert.equal((await h.role(room, 'new', 'co-host')).changed, true, 'a kicked co-host holds no seat');
    const back = await h.admit(room, 'old');
    assert.equal(back.ok, true);
    assert.equal(back.memberRole, 'participant');
    assert.equal(await h.cohosts(room), 1);
  } finally { await h.db.close(); }
});

seatTest('a new nomination replaces an unanswered invite', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    const first = await h.invite(room, 'ana');
    assert.equal((await h.invite(room, 'ana')).reason, 'already_invited');
    const second = await h.invite(room, 'ben');
    assert.equal(second.ok, true);
    assert.deepEqual(second.replacedInviteIds, [first.inviteId]);
    assert.equal((await h.accept(first.inviteId, 'ana')).reason, 'invite_resolved');

    await h.admit(room, 'cara');
    const promoted = await h.role(room, 'cara', 'co-host');
    assert.equal(promoted.changed, true);
    assert.deepEqual(promoted.replacedInviteIds, [second.inviteId]);
    assert.equal((await h.accept(second.inviteId, 'ben')).reason, 'invite_resolved');
    assert.equal(await h.cohosts(room), 1);
  } finally { await h.db.close(); }
});

seatTest('with two pending invites from before this migration, the first accepted wins', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    const a = await h.pendingInvite(room, 'cand-a');
    const b = await h.pendingInvite(room, 'cand-b');
    assert.equal((await h.accept(a, 'cand-a')).ok, true);
    assert.equal((await h.accept(b, 'cand-b')).reason, 'invite_resolved');
    assert.equal(await h.cohosts(room), 1);
  } finally { await h.db.close(); }
});

seatTest('role change refuses non-hosts, the host target, and absent members', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    await h.admit(room, 'ana');
    await h.admit(room, 'ben');
    assert.equal((await h.role(room, 'ben', 'co-host', 'ana')).reason, 'not_host');
    assert.equal((await h.role(room, 'host', 'participant', 'ana')).reason, 'not_host');
    await h.db.query(`INSERT INTO video_room_members(room_id,user_id,role) VALUES ($1,'second-host','host')`, [room]);
    assert.equal((await h.role(room, 'second-host', 'participant')).reason, 'target_is_host');
    assert.equal((await h.role(room, 'nobody', 'co-host')).reason, 'target_not_member');
    assert.equal((await h.role(room, 'host', 'co-host')).reason, 'self_target');
    assert.equal((await h.role(room, 'ana', 'moderator')).reason, 'invalid_input');
    await h.db.query(`UPDATE video_room_members SET status='left' WHERE room_id=$1 AND user_id='ben'`, [room]);
    assert.equal((await h.role(room, 'ben', 'co-host')).reason, 'target_not_active');
    assert.equal((await h.role(room, 'ana', 'participant')).changed, false);
    await h.db.query(`UPDATE video_rooms SET status='ended' WHERE id=$1`, [room]);
    assert.equal((await h.role(room, 'ana', 'co-host')).reason, 'room_ended');
  } finally { await h.db.close(); }
});

seatTest('new RPCs are not executable by the browser roles', async () => {
  const h = await fixture();
  try {
    const room = await h.room(50);
    for (const role of ['anon', 'authenticated']) {
      await h.db.exec(`SET ROLE ${role}`);
      await assert.rejects(h.seats(room), /permission denied/);
      await assert.rejects(h.invite(room, 'x'), /permission denied/);
      await assert.rejects(h.role(room, 'x', 'co-host'), /permission denied/);
      await assert.rejects(h.db.query('SELECT public.lynk_admit_member_seated(1,$1,false,true)', ['x']), /permission denied/);
      await assert.rejects(h.db.query('SELECT public.lynk_cohost_claims(1)'), /permission denied/);
      await h.db.exec('RESET ROLE');
    }
  } finally {
    await h.db.exec('RESET ROLE');
    await h.db.close();
  }
});

// Concurrency needs real connections. PGlite is one connection, so these run
// only against a local Postgres given in LYNK_SEAT_PG_URL.
const pgUrl = process.env.LYNK_SEAT_PG_URL;
test('concurrent accepts, joins and promotions (local Postgres)', { skip: !pgUrl && 'LYNK_SEAT_PG_URL not set' }, async () => {
  assert.doesNotMatch(pgUrl, /supabase\.co|pooler\.supabase|npfjanxturvmjyevoyfo/, 'local Postgres only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: pgUrl, max: 12 });
  try {
    // LYNK_SEAT_PG_URL names a throwaway database: its public schema is rebuilt.
    const one = await pool.connect();
    try {
      await one.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public');
      await install({ exec: sql => one.query(sql) });
    } finally { one.release(); }
    const h = helpers((sql, args) => pool.query(sql, args));

    // Two legacy invites (written before the one-invite rule) accepted at once.
    const room = await h.room(50);
    await h.fill(room, 1, 48);
    const [a, b] = [await h.pendingInvite(room, 'cand-a'), await h.pendingInvite(room, 'cand-b')];
    const results = await Promise.all([h.accept(a, 'cand-a'), h.accept(b, 'cand-b')]);
    assert.equal(results.filter(r => r.ok).length, 1, JSON.stringify(results));
    assert.equal(results.filter(r => r.reason === 'invite_resolved').length, 1,
      `the loser's invite was closed by the winner: ${JSON.stringify(results)}`);
    assert.equal(await h.cohosts(room), 1);
    assert.equal(await h.active(room), 50);

    // The same invite accepted from two devices.
    const room2 = await h.room(50);
    const inv = await h.invite(room2, 'twice');
    const both = await Promise.all([h.accept(inv.inviteId, 'twice'), h.accept(inv.inviteId, 'twice')]);
    assert.equal(both.filter(r => r.ok).length, 1, JSON.stringify(both));
    assert.equal(both.filter(r => r.reason === 'invite_resolved').length, 1, JSON.stringify(both));

    // Guests racing an accept for the last seats: the held co-host seat is never lost.
    const room3 = await h.room(50);
    await h.fill(room3, 1, 46);
    const held = await h.invite(room3, 'held');
    const race = await Promise.all([
      h.accept(held.inviteId, 'held'),
      ...Array.from({ length: 6 }, (_, i) => h.admit(room3, `racer-${i}`)),
    ]);
    assert.equal(race[0].ok, true, JSON.stringify(race[0]));
    assert.equal(race.slice(1).filter(r => r.ok).length, 2, 'exactly two guest seats were free');
    assert.equal(await h.active(room3), 50);

    // Two promotions at once.
    const room4 = await h.room(50);
    await h.admit(room4, 'p1'); await h.admit(room4, 'p2');
    const promos = await Promise.all([h.role(room4, 'p1', 'co-host'), h.role(room4, 'p2', 'co-host')]);
    assert.equal(promos.filter(r => r.ok && r.changed).length, 1, JSON.stringify(promos));
    assert.equal(await h.cohosts(room4), 1);
  } finally {
    await pool.end();
  }
});

if (!process.env.LYNK_SEAT_BASELINE) test("audio speakers keep the same seat and cannot grant or inherit co-host authority", async () => {
  const h = await fixture();
  try {
    const room = await h.room();
    const setSpeaker = async (id, actor, guest, allow) => (await h.db.query(
      'select lynk_set_audio_speaker($1,$2,$3,$4) as result', [id, actor, guest, allow])).rows[0].result;
    await h.admit(room, 'guest1', true);
    await h.admit(room, 'guest2');
    await h.admit(room, 'cohost');
    assert.equal((await h.role(room,'cohost','co-host')).ok,true);
    assert.equal((await setSpeaker(room,'host','guest1',true)).reason,'not_audio_room');
    await h.db.query('update video_rooms set has_video=false where id=$1', [room]);
    assert.equal((await h.admit(room, 'guest1')).memberRole, 'participant');
    const before = await h.seats(room);
    await h.db.query("update video_room_members set hand_raised=true where room_id=$1 and user_id='guest1'", [room]);
    assert.deepEqual(await setSpeaker(room,'host','guest1',true),
      {ok:true,changed:true,oldRole:'participant',newRole:'speaker'});
    assert.equal((await h.admit(room,'guest1',true)).memberRole,'speaker','reconnect retains the host grant');
    assert.deepEqual((await h.db.query("select role, hand_raised, is_anonymous from video_room_members where user_id='guest1'")).rows[0],
      {role:'speaker',hand_raised:false,is_anonymous:true});
    assert.equal((await setSpeaker(room,'host','guest1',true)).changed,false);
    assert.equal((await setSpeaker(room,'host','cohost',false)).reason,'not_stage_guest');
    assert.equal((await setSpeaker(room,'host','guest2',true)).newRole,'speaker','independent of other speakers and the co-host seat');
    assert.equal((await setSpeaker(room,'host','guest1',false)).newRole,'participant');
    assert.equal((await h.admit(room,'guest1',true)).memberRole,'participant','reconnect after demotion remains in audience');
    assert.deepEqual(await h.seats(room),before);
    assert.equal((await h.db.query("select has_function_privilege('authenticated','public.lynk_set_audio_speaker(integer,text,text,boolean)','EXECUTE') as allowed")).rows[0].allowed,false);
    await h.db.query("update video_rooms set ends_at=now()-interval '1 second' where id=$1", [room]);
    assert.equal((await setSpeaker(room,'host','guest1',true)).reason,'room_ended');
  } finally { await h.db.close(); }
});
