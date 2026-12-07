// Runs the real inventory migration in isolated PostgreSQL-WASM against the
// two tables it reads. Not a live migration.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
// 20261203100000 redefines the tier function (same rules, lock taken earlier),
// so the rules below are held against what a migrated database actually runs.
const migrations = path.join(__dirname, '..', 'apps/mobile/supabase/migrations');
const sql = ['20261202213000_sneaky_lynk_event_ticket_inventory.sql', '20261203100000_sneaky_lynk_event_conversion_inventory.sql']
  .map(file => fs.readFileSync(path.join(migrations, file), 'utf8')).join('\n');

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE events (id integer PRIMARY KEY, location_type text, lynk_room_id text);
    CREATE TABLE ticket_types (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer NOT NULL REFERENCES events(id),
      category text NOT NULL DEFAULT 'admission', quantity_total integer, is_active boolean DEFAULT true);
    INSERT INTO events VALUES (1, 'virtual', 'room-1'), (2, 'physical', 'room-2'), (3, 'virtual', NULL), (4, 'physical', NULL);
  `);
  await db.exec(sql);
  const add = (eventId, quantity, extra = {}) => db.query(
    'INSERT INTO ticket_types(event_id, quantity_total, category, is_active) VALUES ($1,$2,$3,$4) RETURNING id',
    [eventId, quantity, extra.category ?? 'admission', extra.active ?? true]).then(r => r.rows[0].id);
  return { db, add };
}
const refused = (promise, pattern) => assert.rejects(promise, error => {
  assert.equal(error.code, '23514'); assert.match(error.message, pattern); return true;
});

test('a Sneaky Lynk event sells at most 49 admission tickets across its tiers', async () => {
  const { db, add } = await fixture();
  try {
    await add(1, 20); await add(1, 29);
    await refused(add(1, 1), /up to 49 tickets; these tiers add up to 50/);
    await refused(add(1, null), /quantity on every tier/);
    await refused(add(1, 0), /quantity on every tier/);
    const total = (await db.query("SELECT sum(quantity_total)::int AS n FROM ticket_types WHERE event_id=1")).rows[0].n;
    assert.equal(total, 49);
  } finally { await db.close(); }
});

test('add-ons and inactive tiers take no seats; reactivating or converting one is checked', async () => {
  const { db, add } = await fixture();
  try {
    await add(1, 40);
    await add(1, 500, { category: 'product' });
    const parked = await add(1, 30, { active: false });
    await refused(db.query('UPDATE ticket_types SET is_active=true WHERE id=$1', [parked]), /add up to 70/);
    const addon = await add(1, 9, { category: 'coat_check' });
    await db.query("UPDATE ticket_types SET category='admission' WHERE id=$1", [addon]);
    await refused(db.query('UPDATE ticket_types SET quantity_total=10 WHERE id=$1', [addon]), /add up to 50/);
  } finally { await db.close(); }
});

test('every other event keeps unlimited inventory', async () => {
  const { db, add } = await fixture();
  try {
    for (const eventId of [2, 3, 4]) { await add(eventId, 5000); await add(eventId, null); }
    const rows = (await db.query('SELECT count(*)::int AS n FROM ticket_types')).rows[0].n;
    assert.equal(rows, 6);
  } finally { await db.close(); }
});

test('inventory that predates the limit can be lowered but not raised, and moving a tier onto a Lynk event is checked', async () => {
  const { db, add } = await fixture();
  try {
    await db.exec('ALTER TABLE ticket_types DISABLE TRIGGER sneaky_lynk_event_inventory');
    const legacy = await add(1, 200);
    await db.exec('ALTER TABLE ticket_types ENABLE TRIGGER sneaky_lynk_event_inventory');
    await db.query('UPDATE ticket_types SET quantity_total=120 WHERE id=$1', [legacy]);
    await refused(db.query('UPDATE ticket_types SET quantity_total=121 WHERE id=$1', [legacy]), /up to 49/);
    await db.query('UPDATE ticket_types SET quantity_total=49 WHERE id=$1', [legacy]);
    const elsewhere = await add(2, 10);
    await refused(db.query('UPDATE ticket_types SET event_id=1 WHERE id=$1', [elsewhere]), /add up to 59/);
  } finally { await db.close(); }
});

test('the trigger function is not callable by app roles', async () => {
  const { db } = await fixture();
  try {
    const { rows } = await db.query(`SELECT has_function_privilege('anon', 'public.enforce_sneaky_lynk_event_inventory()', 'execute') AS anon,
      has_function_privilege('authenticated', 'public.enforce_sneaky_lynk_event_inventory()', 'execute') AS authenticated`);
    assert.deepEqual(rows[0], { anon: false, authenticated: false });
  } finally { await db.close(); }
});
