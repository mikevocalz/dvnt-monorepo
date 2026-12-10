// The SQL behind event-lynk-room and video_join_room, run in isolated
// PostgreSQL-WASM: the event Lynk lifecycle migration (table, waiting room,
// sync function, backfill) and the atomic seat allocator. No production
// credentials, live rooms or media.
// NODE_PATH=<directory with @electric-sql/pglite 0.3.14+> node --test this-file
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { pageinspect } = require('@electric-sql/pglite/contrib/pageinspect');

const migration = (name) => fs.readFileSync(path.join(__dirname, '../../migrations', name), 'utf8');
const LIFECYCLE = '20261002210000_event_lynk_lifecycle.sql';
const ADMISSION = '20261015031100_lynk_atomic_member_admission.sql';
const ADMISSION_WINDOW = '20261107150000_event_lynk_atomic_admission_window.sql';
const TERMINAL_START = '20261107151000_event_lynk_terminal_start.sql';

// Tables these migrations read, with only the columns they use. `seed` runs
// before the migrations, so the backfill sees events that already exist.
async function fixture({ migrations = [LIFECYCLE], seed = '' } = {}) {
  const db = new PGlite({ extensions: { pageinspect } });
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.video_rooms (
      id serial PRIMARY KEY, uuid uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
      room_kind text NOT NULL DEFAULT 'lynk', status text DEFAULT 'open', created_by text DEFAULT 'host',
      is_public boolean DEFAULT false, max_participants integer DEFAULT 2, participant_count integer DEFAULT 0,
      created_at timestamptz DEFAULT now(), ends_at timestamptz
    );
    CREATE TABLE public.events (
      id serial PRIMARY KEY, lynk_room_id uuid, host_id text DEFAULT 'host',
      status text DEFAULT 'active', start_date timestamptz, end_date timestamptz
    );
    CREATE TABLE public.event_co_organizers (event_id integer, user_id text, role text, accepted boolean);
    CREATE TABLE public.video_room_members (
      id serial PRIMARY KEY, room_id integer NOT NULL, user_id text NOT NULL,
      role text DEFAULT 'participant', status text DEFAULT 'active',
      joined_at timestamptz DEFAULT now(), left_at timestamptz, hand_raised boolean NOT NULL DEFAULT false,
      is_anonymous boolean NOT NULL DEFAULT false, anon_label text, UNIQUE (room_id, user_id)
    );
    CREATE TABLE public.video_room_bans (room_id integer NOT NULL, user_id text NOT NULL, expires_at timestamptz);
    CREATE TABLE public.lynk_cohost_invites (
      id serial PRIMARY KEY, room_id integer NOT NULL, inviter_id text NOT NULL, invitee_id text NOT NULL,
      status text NOT NULL DEFAULT 'pending', responded_at timestamptz
    );
    ${seed}
  `);
  for (const name of migrations) await db.exec(migration(name));
  return db;
}

const one = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
const lifecycle = (db, eventId) => one(db, 'SELECT * FROM public.event_lynk_lifecycle WHERE event_id = $1', [eventId]);
const sync = (db, eventId) => db.query('SELECT public.sync_event_lynk_lifecycle($1)', [eventId]);
async function addEvent(db, { startHours = -1, endHours = 2, status = 'active' } = {}) {
  const room = await one(db, 'INSERT INTO public.video_rooms DEFAULT VALUES RETURNING uuid');
  return one(db, `INSERT INTO public.events(lynk_room_id, status, start_date, end_date)
    VALUES ($1, $2, now() + make_interval(mins => ($3 * 60)::int),
      CASE WHEN $4::float8 IS NULL THEN NULL ELSE now() + make_interval(mins => ($4 * 60)::int) END)
    RETURNING id`, [room.uuid, status, startHours, endHours]);
}

for (const [label, migrations] of [
  ['the lifecycle migration', [LIFECYCLE]],
  ['the lifecycle as deployed after the terminal-start fix', [LIFECYCLE, ADMISSION, ADMISSION_WINDOW, TERMINAL_START]],
]) {
  test(`${label}: sync never makes a room live, and keeps the state a host set`, async () => {
    const db = await fixture({ migrations });
    try {
      // A first sync of an event already in progress opens a waiting room, not a live one.
      const running = await addEvent(db);
      await sync(db, running.id);
      assert.equal((await lifecycle(db, running.id)).state, 'scheduled');

      // A host-set state survives a sync inside the event window.
      for (const state of ['live', 'ready', 'scheduled']) {
        await db.query('UPDATE public.event_lynk_lifecycle SET state = $2 WHERE event_id = $1', [running.id, state]);
        await sync(db, running.id);
        await sync(db, running.id);
        assert.equal((await lifecycle(db, running.id)).state, state, `sync changed ${state}`);
      }

      // Time and cancellation only end a live room; they never open one.
      const ended = await addEvent(db, { startHours: -5, endHours: -1 });
      const cancelled = await addEvent(db, { status: 'cancelled' });
      for (const event of [ended, cancelled]) {
        await sync(db, event.id);
        await db.query("UPDATE public.event_lynk_lifecycle SET state = 'live' WHERE event_id = $1", [event.id]);
        await sync(db, event.id);
      }
      assert.equal((await lifecycle(db, ended.id)).state, 'ended');
      assert.equal((await lifecycle(db, cancelled.id)).state, 'cancelled');
      assert.equal((await one(db, "SELECT count(*)::int AS n FROM public.event_lynk_lifecycle WHERE state = 'live'")).n, 0,
        'no sync left a room live');
    } finally {
      await db.close();
    }
  });
}

test('the waiting room table is closed to client roles and protected by row-level security', async () => {
  const db = await fixture();
  try {
    const event = await addEvent(db);
    await db.exec('SET ROLE service_role');
    await db.query("INSERT INTO public.event_lynk_waiting(event_id, user_id) VALUES ($1, 'guest-auth')", [event.id]);
    assert.equal((await one(db, 'SELECT count(*)::int AS n FROM public.event_lynk_waiting')).n, 1);
    await db.exec('RESET ROLE');

    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM public.event_lynk_waiting'), /permission denied/, role);
      await assert.rejects(db.query("INSERT INTO public.event_lynk_waiting(event_id, user_id) VALUES ($1, 'x')", [event.id]),
        /permission denied/, role);
      await db.exec('RESET ROLE');
    }

    // Row-level security is a second wall: even a mistaken future GRANT
    // shows a client role nothing and lets it write nothing.
    await db.exec('GRANT SELECT, INSERT ON public.event_lynk_waiting TO authenticated');
    await db.exec('SET ROLE authenticated');
    assert.equal((await db.query('SELECT * FROM public.event_lynk_waiting')).rows.length, 0);
    await assert.rejects(db.query("INSERT INTO public.event_lynk_waiting(event_id, user_id) VALUES ($1, 'x')", [event.id]),
      /row-level security/);
  } finally {
    await db.exec('RESET ROLE');
    await db.close();
  }
});

test('the backfill marks only active events in progress live, and leaves everything else scheduled', async () => {
  const at = (hours) => `now() + interval '${hours} hours'`;
  const seed = `
    INSERT INTO public.video_rooms(uuid) SELECT ('00000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid
      FROM generate_series(1, 12) n;
    INSERT INTO public.events(id, lynk_room_id, status, start_date, end_date) VALUES
      (1, '00000000-0000-4000-8000-000000000001', 'active', ${at(-1)}, ${at(2)}),
      (2, '00000000-0000-4000-8000-000000000002', 'active', ${at(1)}, ${at(3)}),
      (3, '00000000-0000-4000-8000-000000000003', 'active', ${at(-5)}, ${at(-1)}),
      (4, '00000000-0000-4000-8000-000000000004', 'cancelled', ${at(-1)}, ${at(2)}),
      (5, '00000000-0000-4000-8000-000000000005', 'draft', ${at(-1)}, ${at(2)}),
      (6, '00000000-0000-4000-8000-000000000006', 'postponed', ${at(-1)}, ${at(2)}),
      (7, '00000000-0000-4000-8000-000000000007', 'suspended', ${at(-1)}, ${at(2)}),
      (8, '00000000-0000-4000-8000-000000000008', 'active', ${at(-1)}, NULL),
      (9, '00000000-0000-4000-8000-000000000009', 'active', ${at(-7)}, NULL),
      (10, '00000000-0000-4000-8000-000000000010', 'active', ${at(-1)}, ${at(2)}),
      (11, '00000000-0000-4000-8000-000000000010', 'active', ${at(-1)}, ${at(2)}),
      (12, NULL, 'active', ${at(-1)}, ${at(2)});
  `;
  const db = await fixture({ seed });
  try {
    const rows = (await db.query('SELECT event_id, state, started_by, live_at FROM public.event_lynk_lifecycle ORDER BY event_id')).rows;
    // 1: in progress. 8: no end date, inside the six-hour default. Nothing else:
    // future (2), over (3), not active (4-7), past the default (9), a shared
    // room (10, 11) or no room (12).
    assert.deepEqual(rows.map((r) => [r.event_id, r.state, r.started_by]), [[1, 'live', null], [8, 'live', null]]);
    assert.ok(rows.every((r) => r.live_at instanceof Date));

    // Re-applying the migration upgrades a row still waiting, keeps its first
    // live_at, and never reopens a room that ended.
    const firstLive = rows[0].live_at.getTime();
    await db.query("UPDATE public.event_lynk_lifecycle SET state = 'scheduled' WHERE event_id = 1");
    await db.query("UPDATE public.event_lynk_lifecycle SET state = 'ended' WHERE event_id = 8");
    await db.exec(migration(LIFECYCLE));
    const again = await lifecycle(db, 1);
    assert.equal(again.state, 'live');
    assert.equal(again.live_at.getTime(), firstLive);
    assert.equal((await lifecycle(db, 8)).state, 'ended');
  } finally {
    await db.close();
  }
});

// The seat allocator video_join_room calls, as deployed (the original
// migration plus the admission-window redefinition).
async function admissionFixture() {
  const db = await fixture({ migrations: [LIFECYCLE, ADMISSION, ADMISSION_WINDOW] });
  await db.exec(`
    CREATE EXTENSION pageinspect;
    INSERT INTO public.video_rooms(id, max_participants) VALUES (7, 2);
  `);
  return db;
}
const admit = async (db, roomId, userId) =>
  (await one(db, 'SELECT public.lynk_admit_member_atomic($1, $2, false) AS a', [roomId, userId])).a;

test('the allocator refuses the seat past max_participants and writes nothing for the refused caller', async () => {
  const db = await admissionFixture();
  try {
    assert.equal((await admit(db, 7, 'ann')).ok, true);
    assert.equal((await admit(db, 7, 'bo')).ok, true);
    assert.deepEqual(await admit(db, 7, 'cy'), { ok: false, reason: 'room_full', current: 2, max: 2 });
    assert.equal((await admit(db, 7, 'ann')).ok, true, 'a seated member reconnecting keeps their seat');
    assert.deepEqual((await db.query('SELECT user_id FROM public.video_room_members ORDER BY id')).rows.map((r) => r.user_id), ['ann', 'bo']);
    assert.equal((await one(db, 'SELECT participant_count FROM public.video_rooms WHERE id = 7')).participant_count, 2);
  } finally {
    await db.close();
  }
});

// Two joins for the last seat are only safe if the allocator holds an
// exclusive lock on the room row while it counts. PGlite has one connection,
// so read the lock the call left on the row's heap tuple instead of racing.
test('the allocator holds an exclusive row lock on the room while it checks capacity', async () => {
  const db = await admissionFixture();
  const HEAP_XMAX_KEYSHR_LOCK = 0x0010;
  const HEAP_XMAX_EXCL_LOCK = 0x0040;
  const HEAP_XMAX_LOCK_ONLY = 0x0080;
  const roomTuple = () => one(db, `SELECT t_xmax::text::bigint AS xmax, t_infomask AS mask
    FROM heap_page_items(get_raw_page('public.video_rooms', 0))
    WHERE lp = (SELECT (ctid::text::point)[1]::int FROM public.video_rooms WHERE id = 7)`);
  try {
    await admit(db, 7, 'ann');
    await admit(db, 7, 'bo');

    // Control: a plain read in a transaction leaves no lock from that
    // transaction, so the probe below can tell the difference.
    await db.exec('BEGIN');
    const readerXid = Number((await one(db, 'SELECT txid_current() AS x')).x);
    await db.query('SELECT * FROM public.video_rooms WHERE id = 7');
    assert.notEqual(Number((await roomTuple()).xmax), readerXid);
    await db.exec('ROLLBACK');

    await db.exec('BEGIN');
    const xid = Number((await one(db, 'SELECT txid_current() AS x')).x);
    assert.equal((await admit(db, 7, 'cy')).reason, 'room_full');
    const tuple = await roomTuple();
    await db.exec('ROLLBACK');
    assert.equal(Number(tuple.xmax), xid, 'the refused call locked the room row in its own transaction');
    assert.ok(tuple.mask & HEAP_XMAX_LOCK_ONLY, 'locked, not updated');
    assert.ok(tuple.mask & HEAP_XMAX_EXCL_LOCK, 'an exclusive lock');
    assert.equal(tuple.mask & HEAP_XMAX_KEYSHR_LOCK, 0, 'not a share lock that two joins could hold at once');
  } finally {
    await db.close();
  }
});

test('only the service role can execute the allocator', async () => {
  const db = await admissionFixture();
  try {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`);
      await assert.rejects(admit(db, 7, `${role}-caller`), /permission denied for function lynk_admit_member_atomic/, role);
      await db.exec('RESET ROLE');
    }
    await db.exec('SET ROLE service_role');
    assert.equal((await admit(db, 7, 'server-caller')).ok, true);
    await db.exec('RESET ROLE');
    assert.deepEqual((await db.query('SELECT user_id FROM public.video_room_members')).rows.map((r) => r.user_id), ['server-caller']);
  } finally {
    await db.exec('RESET ROLE');
    await db.close();
  }
});
