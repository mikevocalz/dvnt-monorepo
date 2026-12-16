const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migrations = join(__dirname, '../apps/mobile/supabase/migrations');
const read = filename => readFileSync(join(migrations, filename), 'utf8');
const migration = read('20261216000500_require_linked_lynk_event_privacy.sql');
const existingGuards = [
  ['20261023231057_sensitive_event_attendee_privacy.sql', 'enforce_event_attendee_visibility'],
  ['20261210033000_event_attendee_opt_out.sql', 'guard_event_attendee_opt_out'],
].map(([filename, name]) => {
  const source = read(filename);
  const begin = source.indexOf('CREATE OR REPLACE FUNCTION public.' + name + '()');
  const end = source.indexOf('FOR EACH ROW EXECUTE FUNCTION public.' + name + '();', begin);
  assert.ok(begin >= 0 && end > begin, 'existing guard fixture drifted');
  return source.slice(begin, end) + 'FOR EACH ROW EXECUTE FUNCTION public.' + name + '();';
});

test('linked Lynk changes enforce an adult age floor and privacy after existing write guards', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
        $$ SELECT current_setting('test.jwt')::jsonb $$;
      CREATE FUNCTION public.can_manage_event_attendance(integer) RETURNS boolean
        LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub') = 'organizer' $$;
      CREATE TABLE public.events (
        id int PRIMARY KEY, host_id text DEFAULT 'organizer', event_type text DEFAULT 'party',
        category text, lynk_room_id uuid, age_restriction text DEFAULT 'none',
        show_attendees boolean NOT NULL DEFAULT false, hide_attendees boolean NOT NULL DEFAULT false
      );
      SELECT set_config('test.jwt', '{"role":"authenticated","sub":"organizer"}', false);
    `);
    await db.exec(existingGuards.join('\n'));
    const room = '00000000-0000-4000-8000-000000000001';
    await db.exec(`INSERT INTO events(id, lynk_room_id) VALUES (5, '${room}');`);
    await db.exec(migration);
    await db.exec(migration); // safe to reapply; never backfills legacy data
    async function state(id) {
      return (await db.query('SELECT age_restriction, hide_attendees, show_attendees FROM events WHERE id = $1', [id])).rows[0];
    }
    const protectedState = { age_restriction: '18+', hide_attendees: true, show_attendees: false };
    assert.deepEqual(await state(5), { age_restriction: 'none', hide_attendees: false, show_attendees: false });
    await db.exec(`
      INSERT INTO events(id, lynk_room_id, age_restriction, show_attendees)
        VALUES (1, '${room}', NULL, true), (2, '${room}', '21+', true);
      INSERT INTO events(id, event_type, show_attendees) VALUES (3, 'sex_party', true), (4, 'party', false);
      UPDATE events SET lynk_room_id = '${room}', age_restriction = 'none' WHERE id = 3;
      UPDATE events SET age_restriction = 'none', hide_attendees = false, show_attendees = true WHERE id = 1;
    `);
    assert.deepEqual(await state(1), protectedState);
    assert.deepEqual(await state(2), { ...protectedState, age_restriction: '21+' });
    assert.deepEqual(await state(3), protectedState);
    assert.deepEqual(await state(4), { age_restriction: 'none', hide_attendees: false, show_attendees: false });
    await db.exec(`SELECT set_config('test.jwt', '{"role":"authenticated","sub":"pending-editor"}', false);`);
    await assert.rejects(db.exec('UPDATE events SET show_attendees = true WHERE id = 1'), { code: '42501' });
    await assert.rejects(db.exec(`UPDATE events SET lynk_room_id = '${room}' WHERE id = 4`), { code: '42501' });
  } finally { await db.close(); }
});
