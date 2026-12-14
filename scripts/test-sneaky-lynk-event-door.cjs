const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const migrations = path.resolve(__dirname, '../apps/mobile/supabase/migrations');
const sql = name => fs.readFileSync(path.join(migrations, name), 'utf8');
const room = '00000000-0000-4000-8000-000000000001';
const video = '00000000-0000-4000-8000-000000000002';
const token = 'aa11bb22cc33dd44ee55ff6677889900';
let db;
const write = (stmt,args=[]) => db.query(stmt,args);
const expectBlocked = (op) => assert.rejects(op, e => e.code === '23514' && /free|format|guest seats/.test(e.message));
const door = async (subject, id=room) => {
  await write("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(subject ? {sub:subject} : {})]);
  await db.exec(subject ? 'SET ROLE authenticated' : 'SET ROLE anon');
  try { return (await write('select * from public.get_lynk_event_door($1)', [id])).rows; }
  finally { await db.exec('RESET ROLE'); }
};
before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    CREATE TABLE public.events(id integer PRIMARY KEY, host_id text, share_slug text, visibility text,
      status text, is_hidden boolean, publish_at timestamptz, start_date timestamptz, end_date timestamptz,
      location_type text, lynk_room_id uuid, ticketing_enabled boolean, price numeric, max_attendees integer);
    CREATE TABLE public.video_rooms(uuid uuid PRIMARY KEY, has_video boolean NOT NULL, status text, room_kind text, app_only boolean, max_participants integer);
    CREATE TABLE public.event_lynk_lifecycle(event_id integer PRIMARY KEY, state text);
    CREATE TABLE public.event_co_organizers(event_id integer, user_id text, accepted boolean);
    CREATE TABLE public.event_invites(event_id integer, invited_user_id text, status text);
    CREATE TABLE public.tickets(event_id integer, user_id text, status text, category text, purchase_amount_cents integer);
    CREATE TABLE public.ticket_types(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer REFERENCES events(id),
      category text DEFAULT 'admission', quantity_total integer, is_active boolean DEFAULT true,
      price_cents integer NOT NULL DEFAULT 0, price_schedule jsonb DEFAULT '[]', sub_allocations jsonb DEFAULT '[]');
    CREATE TABLE public.ticket_addons(event_id integer REFERENCES events(id), price_cents integer);
    INSERT INTO video_rooms VALUES ('${room}',false,'open','lynk',false,10), ('${video}',true,'open','lynk',false,50);
  `);
  await db.exec(sql('20261202213000_sneaky_lynk_event_ticket_inventory.sql'));
  await db.exec(sql('20261203100000_sneaky_lynk_event_conversion_inventory.sql'));
  await db.exec(sql('20261211161614_sneaky_lynk_event_door_and_free_audio.sql'));
  await write(`INSERT INTO events VALUES(42,'host',$1,'link_only','active',false,NULL,
    now()+interval '1 day', now()+interval '1 day 2 hours','virtual',$2,false,0)`, [token,room]);
  await db.exec(`INSERT INTO event_lynk_lifecycle VALUES(42,'scheduled');
    INSERT INTO tickets VALUES(42,'active-holder','active','admission',0),(42,'scanned-holder','scanned','admission',0),
      (42,'refunded','refunded','admission',0),(42,'transfer','transfer_pending','admission',0),
      (43,'wrong-event','active','admission',0),(42,'addon-holder','active','product',0),(42,'void','void','admission',0);
    INSERT INTO event_co_organizers VALUES(42,'editor',true),(42,'invited-staff',false);
    INSERT INTO event_invites VALUES(42,'invited','accepted'),(42,'declined','declined');`);
});
after(async () => { await db?.close(); });

test('a link-only room sends only guests without admission to its exact event token', async () => {
  for (const guest of [null,'new','refunded','transfer','wrong-event','addon-holder','void','declined','invited','invited-staff']) {
    assert.deepEqual(await door(guest), [{share_slug:token,needs_ticket:true,member_event_id:null}], String(guest));
  }
  for (const member of ['host','editor','active-holder','scanned-holder']) {
    assert.deepEqual(await door(member), [{share_slug:token,needs_ticket:false,member_event_id:null}], member);
  }
  await db.exec('UPDATE events SET ticketing_enabled=true WHERE id=42');
  try {
    for (const invite of ['invited','invited-staff']) assert.equal((await door(invite))[0].needs_ticket,true);
    assert.equal((await door('active-holder'))[0].needs_ticket,false);
  } finally { await db.exec('UPDATE events SET ticketing_enabled=false WHERE id=42'); }
});

test('private, hidden, future, cancelled, draft, suspended, expired, companion and app-only links reveal no ticket target', async () => {
  const states = [
    ["UPDATE events SET visibility='private' WHERE id=42","UPDATE events SET visibility='link_only' WHERE id=42"],
    ["UPDATE events SET is_hidden=true WHERE id=42","UPDATE events SET is_hidden=false WHERE id=42"],
    ["UPDATE events SET publish_at=now()+interval '1 hour' WHERE id=42","UPDATE events SET publish_at=NULL WHERE id=42"],
    ...['cancelled','draft','suspended'].map(status => [`UPDATE events SET status='${status}' WHERE id=42`, "UPDATE events SET status='active' WHERE id=42"]),
    ["UPDATE events SET end_date=now()-interval '1 second' WHERE id=42","UPDATE events SET end_date=now()+interval '1 day 2 hours' WHERE id=42"],
    ["UPDATE events SET location_type='physical' WHERE id=42","UPDATE events SET location_type='virtual' WHERE id=42"],
    ["UPDATE video_rooms SET app_only=true WHERE has_video=false", "UPDATE video_rooms SET app_only=false WHERE has_video=false"],
    ["UPDATE video_rooms SET status='ended' WHERE has_video=false", "UPDATE video_rooms SET status='open' WHERE has_video=false"],
    ["UPDATE event_lynk_lifecycle SET state='ended' WHERE event_id=42", "UPDATE event_lynk_lifecycle SET state='scheduled' WHERE event_id=42"],
  ];
  for (const [set,restore] of states) {
    await db.exec(set);
    try { assert.deepEqual(await door(null), [],set); assert.deepEqual(await door('new'), [],set); }
    finally { await db.exec(restore); }
  }
  assert.deepEqual(await door('new',video),[],'standalone room');
  await db.exec("UPDATE events SET visibility='public',publish_at=now()-interval '1 second' WHERE id=42");
  assert.deepEqual(await door(null),[{share_slug:token,needs_ticket:true,member_event_id:null}]);
});

test('paid and free ticket holders can preview a private event room without reading credentials', async () => {
  await write("UPDATE events SET visibility='private' WHERE id=42");
  try {
    assert.deepEqual(await door('invited'),[{share_slug:null,needs_ticket:true,member_event_id:42}]);
    assert.deepEqual(await door('new'),[]);
    assert.deepEqual(await door(null),[]);
    for (const [subject,allowed] of [['active-holder',true],['scanned-holder',true],['host',true],
      ['new',false],['refunded',false],['transfer',false],['addon-holder',false]]) {
      await write("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({sub:subject})]);
      await db.exec('SET ROLE authenticated');
      try {
        await assert.rejects(write('select * from public.video_rooms'), e=>e.code==='42501');
        assert.deepEqual((await write('select * from public.get_lynk_event_room_preview($1)',[room])).rows,
          allowed ? [{has_video:false,room_status:'open'}] : [],subject);
      } finally { await db.exec('RESET ROLE'); }
    }
    assert.equal((await write("select has_function_privilege('anon','public.get_lynk_event_room_preview(uuid)','execute') as allow")).rows[0].allow,false);
    assert.equal((await write("select has_function_privilege('authenticated','public.lynk_event_user_has_admission(integer,text,text)','execute') as allow")).rows[0].allow,false);
  } finally { await write("UPDATE events SET visibility='link_only' WHERE id=42"); }
});

test('audio event stays free on create, on price edits and on catalog writes; video remains unchanged', async () => {
  const insert = (id, linkedRoom, amount) => write(`INSERT INTO events VALUES($1,'host',$2,'public','active',false,NULL,
      now()+interval '1 day',NULL,'virtual',$3,true,$4)`, [id, token, linkedRoom, amount]);
  await expectBlocked(insert(44,room,10));
  await insert(45,video,10);
  await write("INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES(45,10,1000)");
  await write("INSERT INTO ticket_types(event_id,quantity_total) VALUES(42,9)");
  await expectBlocked(write("UPDATE events SET price=10 WHERE id=42"));
  await expectBlocked(write("UPDATE events SET max_attendees=10 WHERE id=42"));
  await expectBlocked(write("UPDATE ticket_types SET quantity_total=10 WHERE event_id=42"));
  await expectBlocked(write("UPDATE ticket_types SET price_cents=1000 WHERE event_id=42"));
  await expectBlocked(write(`UPDATE ticket_types SET price_schedule='[{"price_cents":2000}]' WHERE event_id=42`));
  await expectBlocked(write(`UPDATE ticket_types SET sub_allocations='[{"price_cents":2000}]' WHERE event_id=42`));
  await expectBlocked(write("INSERT INTO ticket_addons VALUES(42,1000)"));
  await expectBlocked(write('UPDATE events SET lynk_room_id=$1, price=0 WHERE id=45',[room]));
  await expectBlocked(write('UPDATE video_rooms SET has_video=false WHERE uuid=$1',[video]));
  assert.equal((await write('select price_cents from ticket_types where event_id=42')).rows[0].price_cents,0);
  assert.deepEqual((await write("select has_function_privilege('anon','public.enforce_free_lynk_audio_event()','execute') as allowed")).rows,[{allowed:false}]);
});
