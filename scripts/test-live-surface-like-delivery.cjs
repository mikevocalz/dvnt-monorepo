const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

test('cache and like delivery are service-only and retry-safe', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table notifications(recipient_id int, actor_id int, type text, entity_type text, entity_id varchar);
    grant select, insert on notifications to service_role;
  `);
  const migration = fs.readFileSync(path.join(__dirname,
    '../apps/mobile/supabase/migrations/20261215133500_live_surface_and_like_delivery.sql'), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role);
    await assert.rejects(db.query('select * from kv_cache'), /permission denied/);
    await assert.rejects(db.query('select record_post_like_notification(1,2,42)'), /permission denied/);
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  for (let i = 0; i < 2; i++) {
    await db.query("insert into kv_cache(key,value) values ('live_surface_test','{}') on conflict(key) do update set value=excluded.value");
  }
  assert.equal((await db.query('select * from kv_cache')).rows.length, 1);
  for (const [actor, created] of [[1,false], [2,true], [2,false], [3,true]]) {
    const result = await db.query('select record_post_like_notification(1,$1,42) as ok', [actor]);
    assert.equal(result.rows[0].ok, created);
  }
  assert.equal((await db.query('select * from notifications')).rows.length, 2);
});
