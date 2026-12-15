// Runs the real inventory and conversion migrations in isolated
// PostgreSQL-WASM against the three tables they read. Not a live migration.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const migrations = path.join(__dirname, '..', 'apps/mobile/supabase/migrations');
const read = file => fs.readFileSync(path.join(migrations, file), 'utf8');
const inventorySql = read('20261202213000_sneaky_lynk_event_ticket_inventory.sql');
const conversionSql = read('20261203100000_sneaky_lynk_event_conversion_inventory.sql');
const ROOM = '11111111-1111-4111-8111-111111111111';
const OTHER_ROOM = '22222222-2222-4222-8222-222222222222';

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE events (id integer PRIMARY KEY, location_type text DEFAULT 'physical', lynk_room_id uuid, title text);
    CREATE TABLE ticket_types (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer NOT NULL REFERENCES events(id),
      category text NOT NULL DEFAULT 'admission', quantity_total integer, is_active boolean DEFAULT true);
    CREATE TABLE tickets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer NOT NULL REFERENCES events(id),
      category text DEFAULT 'admission', status text DEFAULT 'active');
    INSERT INTO events(id, location_type, lynk_room_id) VALUES
      (1, 'physical', NULL), (2, 'virtual', NULL), (3, 'physical', '${ROOM}'), (4, 'virtual', '${OTHER_ROOM}');
  `);
  await db.exec(inventorySql);
  await db.exec(conversionSql);
  const tier = (eventId, quantity, extra = {}) => db.query(
    'INSERT INTO ticket_types(event_id, quantity_total, category, is_active) VALUES ($1,$2,$3,$4) RETURNING id',
    [eventId, quantity, extra.category ?? 'admission', extra.active ?? true]).then(r => r.rows[0].id);
  const sell = (eventId, count, extra = {}) => db.query(
    'INSERT INTO tickets(event_id, category, status) SELECT $1, $2, $3 FROM generate_series(1, $4::int)',
    [eventId, extra.category ?? 'admission', extra.status ?? 'active', count]);
  const event = async id => (await db.query('SELECT location_type, lynk_room_id FROM events WHERE id=$1', [id])).rows[0];
  // The three ways an ordinary event becomes a Sneaky Lynk event.
  const flips = {
    1: () => db.query("UPDATE events SET location_type='virtual', lynk_room_id=$1 WHERE id=1", [ROOM]),
    2: () => db.query('UPDATE events SET lynk_room_id=$1 WHERE id=2', [ROOM]),
    3: () => db.query("UPDATE events SET location_type='virtual' WHERE id=3"),
  };
  return { db, tier, sell, event, flips };
}
const refused = (promise, pattern) => assert.rejects(promise, error => {
  assert.equal(error.code, '23514'); assert.match(error.message, pattern); return true;
});

test('an event with more than 49 admission tickets in its tiers cannot become a Sneaky Lynk event, by any route', async () => {
  for (const id of [1, 2, 3]) {
    const { db, tier, event, flips } = await fixture();
    try {
      const before = await event(id);
      await tier(id, 300);
      await refused(flips[id](), /up to 49 tickets; these tiers add up to 300/);
      assert.deepEqual(await event(id), before, `event ${id} is left exactly as it was`);
    } finally { await db.close(); }
  }
});

test('tiers are added up across the event, and 49 is allowed', async () => {
  const { db, tier, event, flips } = await fixture();
  try {
    await tier(1, 25); const second = await tier(1, 25);
    await refused(flips[1](), /these tiers add up to 50/);
    await db.query('UPDATE ticket_types SET quantity_total=24 WHERE id=$1', [second]);
    await flips[1]();
    assert.deepEqual(await event(1), { location_type: 'virtual', lynk_room_id: ROOM });
    await refused(tier(1, 1), /these tiers add up to 50/);
  } finally { await db.close(); }
});

test('a tier with no quantity blocks the conversion', async () => {
  for (const quantity of [null, 0]) {
    const { db, tier, flips } = await fixture();
    try {
      await tier(2, 10); await tier(2, quantity);
      await refused(flips[2](), /needs a ticket quantity on every tier \(up to 49 in total\)/);
    } finally { await db.close(); }
  }
});

test('add-ons and switched-off tiers take no seats', async () => {
  const { db, tier, event, flips } = await fixture();
  try {
    await tier(3, 49);
    await tier(3, 5000, { category: 'product' });
    await tier(3, null, { category: 'coat_check' });
    await tier(3, 400, { active: false });
    await flips[3]();
    assert.equal((await event(3)).location_type, 'virtual');
  } finally { await db.close(); }
});

test('tickets already sold beyond 49 block the conversion even after the tiers are lowered', async () => {
  const { db, tier, sell, event, flips } = await fixture();
  try {
    const big = await tier(1, 300);
    await sell(1, 50);
    await db.query('UPDATE ticket_types SET quantity_total=49 WHERE id=$1', [big]);
    await refused(flips[1](), /up to 49 tickets; 50 are already sold/);
    assert.deepEqual(await event(1), { location_type: 'physical', lynk_room_id: null });
    assert.equal((await db.query("SELECT count(*)::int AS n FROM tickets WHERE event_id=1 AND status='active'")).rows[0].n, 50,
      'no ticket is cancelled or changed by the refusal');
    await db.query('UPDATE ticket_types SET is_active=false WHERE id=$1', [big]);
    await refused(flips[1](), /50 are already sold/);
  } finally { await db.close(); }
});

test('only admission tickets that still admit their holder count as sold', async () => {
  const { db, tier, sell, event, flips } = await fixture();
  try {
    await tier(1, 49);
    await sell(1, 40); await sell(1, 9, { status: 'scanned' });
    await sell(1, 30, { status: 'refunded' }); await sell(1, 30, { status: 'void' });
    await sell(1, 30, { category: 'coat_check' });
    await sell(2, 80);
    await flips[1]();
    assert.equal((await event(1)).lynk_room_id, ROOM);
  } finally { await db.close(); }
});

test('an event that is not becoming a Sneaky Lynk event is never checked', async () => {
  const { db, tier, sell, event } = await fixture();
  try {
    for (const id of [1, 2, 3]) { await tier(id, 5000); await tier(id, null); await sell(id, 120); }
    await db.query("UPDATE events SET title='Renamed'");
    await db.query("UPDATE events SET location_type='virtual' WHERE id=1");
    await db.query("UPDATE events SET location_type='physical' WHERE id=2");
    await db.query('UPDATE events SET lynk_room_id=$1 WHERE id=1', [null]);
    await db.query('UPDATE events SET lynk_room_id=$1 WHERE id=3', [OTHER_ROOM.replace(/2/g, '3')]);
    await db.query('UPDATE events SET lynk_room_id=NULL WHERE id=3');
    assert.deepEqual(await event(3), { location_type: 'physical', lynk_room_id: null });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM ticket_types')).rows[0].n, 6);
  } finally { await db.close(); }
});

test('an event that already is a Sneaky Lynk event keeps its older inventory and can change rooms or stop being one', async () => {
  const { db, tier, sell, event } = await fixture();
  try {
    await db.exec('ALTER TABLE ticket_types DISABLE TRIGGER sneaky_lynk_event_inventory');
    await tier(4, 200);
    await db.exec('ALTER TABLE ticket_types ENABLE TRIGGER sneaky_lynk_event_inventory');
    await sell(4, 60);
    await db.query('UPDATE events SET lynk_room_id=$1 WHERE id=4', [ROOM]);
    await db.query("UPDATE events SET location_type='virtual', title='Same' WHERE id=4");
    await db.query("UPDATE events SET location_type='physical' WHERE id=4");
    assert.deepEqual(await event(4), { location_type: 'physical', lynk_room_id: ROOM });
    await refused(db.query("UPDATE events SET location_type='virtual' WHERE id=4"), /these tiers add up to 200/);
  } finally { await db.close(); }
});

test('a new event is not checked on insert', async () => {
  const { db } = await fixture();
  try {
    await db.query("INSERT INTO events(id, location_type, lynk_room_id) VALUES (9, 'virtual', $1)", [ROOM]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM events WHERE id=9')).rows[0].n, 1);
  } finally { await db.close(); }
});

// PGlite is one session, so two transactions cannot race here. Instead every
// row the triggers read passes a row-level-security probe that records whether
// this session holds the shared advisory lock for that event at that moment.
// The tables and trigger functions belong to a non-superuser role so RLS
// applies inside the SECURITY DEFINER triggers; the migrations are unchanged.
async function lockProbeFixture(conversion = conversionSql) {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE fixture_owner NOSUPERUSER;
    GRANT CREATE ON SCHEMA public TO fixture_owner;
    CREATE TABLE public.lock_probe (seq serial PRIMARY KEY, read_from text, event_id integer, lock_held boolean);
    GRANT ALL ON public.lock_probe, public.lock_probe_seq_seq TO fixture_owner;
    CREATE FUNCTION public.probe_inventory_lock(read_from text, event_id integer) RETURNS boolean LANGUAGE plpgsql AS $probe$
    BEGIN
      IF pg_trigger_depth() > 0 THEN
        -- PGlite runs single-user: pg_locks.pid is null, and every lock is this session's.
        INSERT INTO public.lock_probe(read_from, event_id, lock_held) VALUES (read_from, event_id, EXISTS (
          SELECT 1 FROM pg_locks
           WHERE locktype = 'advisory' AND granted AND objsubid = 2
             AND classid = (hashtext('sneaky_lynk_event_inventory')::bigint & 4294967295)::text::oid
             AND objid = event_id::oid));
      END IF;
      RETURN true;
    END $probe$;
    SET ROLE fixture_owner;
    CREATE TABLE events (id integer PRIMARY KEY, location_type text DEFAULT 'physical', lynk_room_id uuid, title text);
    CREATE TABLE ticket_types (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer NOT NULL REFERENCES events(id),
      category text NOT NULL DEFAULT 'admission', quantity_total integer, is_active boolean DEFAULT true);
    CREATE TABLE tickets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer NOT NULL REFERENCES events(id),
      category text DEFAULT 'admission', status text DEFAULT 'active');
    INSERT INTO events(id, location_type, lynk_room_id) VALUES (3, 'physical', '${ROOM}'), (4, 'virtual', '${OTHER_ROOM}');
    INSERT INTO ticket_types(event_id, quantity_total) VALUES (3, 10);
    INSERT INTO tickets(event_id) VALUES (3);
  `);
  await db.exec(inventorySql);
  await db.exec(conversion);
  await db.exec(`
    ALTER TABLE events ENABLE ROW LEVEL SECURITY; ALTER TABLE events FORCE ROW LEVEL SECURITY;
    ALTER TABLE ticket_types ENABLE ROW LEVEL SECURITY; ALTER TABLE ticket_types FORCE ROW LEVEL SECURITY;
    ALTER TABLE tickets ENABLE ROW LEVEL SECURITY; ALTER TABLE tickets FORCE ROW LEVEL SECURITY;
    CREATE POLICY probe ON events USING (public.probe_inventory_lock('events', id)) WITH CHECK (true);
    CREATE POLICY probe ON ticket_types USING (public.probe_inventory_lock('ticket_types', event_id)) WITH CHECK (true);
    CREATE POLICY probe ON tickets USING (public.probe_inventory_lock('tickets', event_id)) WITH CHECK (true);
  `);
  const reads = async () => {
    const { rows } = await db.query('SELECT read_from, event_id, lock_held FROM public.lock_probe ORDER BY seq');
    await db.exec('DELETE FROM public.lock_probe');
    return rows;
  };
  return { db, reads };
}

test('both triggers hold the shared per-event lock whenever they read what the other one writes', async () => {
  const { db, reads } = await lockProbeFixture();
  try {
    await db.query('INSERT INTO ticket_types(event_id, quantity_total) VALUES (4, 5)');
    assert.deepEqual(await reads(), [{ read_from: 'events', event_id: 4, lock_held: true }],
      'the tier trigger reads the event only under the lock');
    await db.query("UPDATE events SET location_type = 'virtual' WHERE id = 3");
    assert.deepEqual(await reads(), [
      { read_from: 'ticket_types', event_id: 3, lock_held: true },
      { read_from: 'tickets', event_id: 3, lock_held: true },
    ], 'the conversion adds up tiers and counts sold tickets only under the same lock');
  } finally { await db.close(); }
});

test('the conversion trigger function is not callable by app roles', async () => {
  const { db } = await fixture();
  try {
    const { rows } = await db.query(`SELECT has_function_privilege('anon', 'public.enforce_sneaky_lynk_event_conversion()', 'execute') AS anon,
      has_function_privilege('authenticated', 'public.enforce_sneaky_lynk_event_conversion()', 'execute') AS authenticated,
      has_function_privilege('anon', 'public.enforce_sneaky_lynk_event_inventory()', 'execute') AS tier_anon,
      has_function_privilege('authenticated', 'public.enforce_sneaky_lynk_event_inventory()', 'execute') AS tier_authenticated`);
    assert.deepEqual(rows[0], { anon: false, authenticated: false, tier_anon: false, tier_authenticated: false });
  } finally { await db.close(); }
});
