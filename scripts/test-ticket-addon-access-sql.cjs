// Disposable PostgreSQL (PGlite), no network credentials or real events.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const migrations = join(__dirname, '../apps/mobile/supabase/migrations');
const read = name => readFileSync(join(migrations, name), 'utf8');

test('catalog migration accepts Access without modifying existing add-ons or linked products', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE events(id integer PRIMARY KEY);
      CREATE TABLE orders(id uuid PRIMARY KEY);
      CREATE TABLE tickets(id uuid PRIMARY KEY);
      CREATE TABLE ticket_types(id uuid PRIMARY KEY, category text NOT NULL, online_sale_mode text NOT NULL);
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
      INSERT INTO events VALUES (1);
      INSERT INTO ticket_types VALUES ('00000000-0000-4000-8000-000000000001','product','with_admission');
    `);
    await db.exec(read('20260613145014_ticket_addons.sql'));
    await db.exec(`
      INSERT INTO ticket_addons(event_id, name, addon_type) VALUES
        (1,'Product','merch'),(1,'Coat','coat_check'),(1,'Bar','drink_package'),
        (1,'Parking','parking'),(1,'Priority','skip_line'),(1,'Meet','meet_greet'),
        (1,'Optional donor','donation');
    `);
    const fixture = await db.query('SELECT * FROM ticket_addons ORDER BY id');
    const linkedProduct = await db.query('SELECT * FROM ticket_types ORDER BY id');
    await assert.rejects(db.exec("INSERT INTO ticket_addons(event_id,name,addon_type) VALUES(1,'After hours','access')"), e => e.code === '23514');
    const migration = read('20261204211000_ticket_addon_access_type.sql');
    await db.exec(migration);
    await db.exec(migration);
    assert.deepEqual((await db.query('SELECT * FROM ticket_addons ORDER BY id')).rows, fixture.rows);
    assert.deepEqual((await db.query('SELECT * FROM ticket_types ORDER BY id')).rows, linkedProduct.rows);
    const access = await db.query(`INSERT INTO ticket_addons(event_id,name,description,addon_type,binding_mode,price_cents,is_redeemable)
      VALUES(1,'After hours','Redeem after 6 AM','access','per_ticket',1500,true)
      RETURNING addon_type,binding_mode,is_redeemable,price_cents`);
    assert.deepEqual(access.rows, [{addon_type:'access',binding_mode:'per_ticket',is_redeemable:true,price_cents:1500}]);
    await assert.rejects(db.exec("INSERT INTO ticket_addons(event_id,name,addon_type) VALUES(1,'Invalid','admission')"), e => e.code === '23514');
  } finally {
    await db.close();
  }
});
