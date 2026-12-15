// Real SQL + production TypeScript policy against an isolated PostgreSQL-WASM
// database. No production credentials, media calls, or live data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(__dirname, '..');
const migration = name => readFileSync(path.join(root, 'apps/mobile/supabase/migrations', name), 'utf8');
const policy = { exports: {} };
new Function('exports', ts.transpileModule(readFileSync(path.join(root,
  'apps/mobile/supabase/functions/_shared/event-access.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(policy.exports);
const HOUR = 60 * 60 * 1000;

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE video_rooms (
      id serial PRIMARY KEY, uuid uuid NOT NULL DEFAULT gen_random_uuid(), room_kind text DEFAULT 'lynk',
      status text DEFAULT 'open', max_participants integer DEFAULT 2, participant_count integer DEFAULT 0,
      created_at timestamptz DEFAULT now(), ends_at timestamptz
    );
    CREATE TABLE events (id serial PRIMARY KEY, lynk_room_id uuid, host_id text,
      status text DEFAULT 'active', start_date timestamptz, end_date timestamptz,
      location_type text, ticketing_enabled boolean);
    CREATE TABLE organizer_accounts(host_id text, stripe_account_id text, charges_enabled boolean);
    CREATE TABLE ticket_types(id serial, event_id integer, category text, is_active boolean, price_cents integer);
    CREATE TABLE tickets(id serial, event_id int, user_id text, status text, category text, ticket_type_id int, purchase_amount_cents int);
    CREATE FUNCTION lynk_room_seat_cap() RETURNS integer LANGUAGE sql AS $$ SELECT 50 $$;
    CREATE FUNCTION sneaky_lynk_event_host_seats(integer) RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
    CREATE FUNCTION sneaky_lynk_projected_admissions(integer) RETURNS TABLE(open_ended integer, projected integer) LANGUAGE sql AS $$ SELECT 0, 1 $$;
    CREATE TABLE event_lynk_lifecycle (event_id integer, state text);
    CREATE TABLE video_room_members (
      id serial PRIMARY KEY, room_id integer, user_id text, role text DEFAULT 'participant', status text DEFAULT 'active',
      joined_at timestamptz DEFAULT now(), left_at timestamptz, hand_raised boolean DEFAULT false,
      is_anonymous boolean DEFAULT false, anon_label text, UNIQUE(room_id,user_id)
    );
    CREATE TABLE video_room_bans (room_id integer, user_id text, expires_at timestamptz);
    CREATE TABLE lynk_cohost_invites (id serial PRIMARY KEY, room_id integer, inviter_id text, invitee_id text,
      status text DEFAULT 'pending', responded_at timestamptz);
  `);
  await db.exec(migration('20261015031100_lynk_atomic_member_admission.sql'));
  if (!process.env.EVENT_LYNK_ADMISSION_BASELINE) {
    const fix = migration('20261107150000_event_lynk_atomic_admission_window.sql');
    await db.exec(fix);
    await db.exec(fix); // Idempotent installation.
    const ticketSeats = migration('20261210180000_sneaky_lynk_event_seats.sql')
      .match(/CREATE OR REPLACE FUNCTION public\.paid_event_lynk_ticket_seats[\s\S]*?\$\$;/)[0];
    await db.exec(ticketSeats);
    const deadline = migration('20261216001000_event_lynk_ticket_deadline.sql');
    await db.exec(deadline);
    await db.exec(deadline);
  }
  await db.exec('BEGIN');
  const now = (await db.query('SELECT now() AS at')).rows[0].at.getTime();
  const at = hours => new Date(now + hours * HOUR).toISOString();
  const add = async (roomOverride = {}, eventOverride = {}, state = 'live') => {
    const room = { status: 'open', created_at: at(-48), ends_at: at(-48 + 5 / 60), ...roomOverride };
    const { rows: [r] } = await db.query('INSERT INTO video_rooms(status,created_at,ends_at) VALUES($1,$2,$3) RETURNING *',
      [room.status, room.created_at, room.ends_at]);
    let event = null;
    if (eventOverride !== null) {
      event = { host_id: 'host', status: 'active', start_date: at(-1 / 60), end_date: at(2), ...eventOverride };
      const { rows: [e] } = await db.query('INSERT INTO events(lynk_room_id,host_id,status,start_date,end_date,location_type,ticketing_enabled) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [r.uuid, event.host_id, event.status, event.start_date, event.end_date, event.location_type ?? null, event.ticketing_enabled ?? null]);
      event.id = e.id;
      event.lynk_room_id = r.uuid;
      if (state) await db.query('INSERT INTO event_lynk_lifecycle VALUES($1,$2)', [e.id, state]);
    }
    return { id: r.id, uuid: r.uuid, room, event, state };
  };
  const admit = async (id, user, anonymous = false) => (await db.query(
    'SELECT lynk_admit_member_atomic($1,$2,$3) AS result', [id, user, anonymous],
  )).rows[0].result;
  return { db, now, at, add, admit };
}

test('scheduled event admission matches event access after the original room deadline, without reopening ended rooms', async () => {
  const h = await fixture();
  try {
    const cases = [
      ['created two days ahead, now at event start', {}, {}, 'live', true],
      ['host starts early', {}, { start_date: h.at(24), end_date: h.at(26) }, 'scheduled', true],
      ['free hosting window elapsed', {}, { start_date: h.at(-1) }, 'live', false],
      ['event ended before the plan window', { ends_at: h.at(-24) }, { end_date: h.at(-1 / 120) }, 'live', false],
      ['manual room end', { status: 'ended' }, {}, 'live', false],
      ['lifecycle ended', {}, {}, 'ended', false],
      ['lifecycle cancelled', {}, {}, 'cancelled', false],
      ['event cancelled', {}, { status: 'cancelled' }, 'live', false],
      ['event deleted', {}, { status: 'deleted' }, 'live', false],
      ['missing schedule', {}, { start_date: null }, 'live', false],
      ['no end date retains existing six-hour policy', {}, { start_date: h.at(-1), end_date: null }, 'live', true],
      ['no end date past six-hour window', {}, { start_date: h.at(-7), end_date: null }, 'live', false],
      ['room created after event start uses its own deadline', { created_at: h.at(-1), ends_at: h.at(-55 / 60) }, { start_date: h.at(-2) }, 'live', false],
      ['unlimited room still ends with its event', { ends_at: null }, { end_date: h.at(-1 / 60) }, 'live', false],
      ['ordinary explicit expired deadline', { created_at: h.at(-2), ends_at: h.at(-1) }, null, null, false],
      ['ordinary live deadline', { ends_at: h.at(1) }, null, null, true],
      ['ordinary unlimited room', { ends_at: null }, null, null, true],
    ];
    for (const [label, room, event, state, expected] of cases) {
      const row = await h.add(room, event, state);
      if (event !== null) {
        const decision = policy.exports.decideEventRoomAccess(row.event,
          { organizer: true, ticket: false, invited: false }, row.room, h.now, state === 'live', state);
        assert.equal(decision.ok, expected, `${label}: production TS policy`);
      }
      const got = await h.admit(row.id, 'host');
      assert.equal(got.ok, expected, `${label}: SQL admission ${JSON.stringify(got)}`);
      if (!expected) assert.equal(got.reason, 'room_ended', label);
      const stored = (await h.db.query('SELECT status, created_at, ends_at FROM video_rooms WHERE id=$1', [row.id])).rows[0];
      assert.equal(stored.status, row.room.status, `${label}: no reopened status`);
      assert.equal(stored.ends_at?.toISOString() ?? null, row.room.ends_at, `${label}: no deadline mutation`);
      assert.equal(stored.created_at?.toISOString() ?? null, row.room.created_at, `${label}: no duration inflation`);
    }
    const duplicate = await h.add();
    await h.db.query('INSERT INTO events(lynk_room_id,start_date,end_date) VALUES($1,$2,$3)', [duplicate.uuid, h.at(-1/60), h.at(2)]);
    assert.equal((await h.admit(duplicate.id, 'host')).ok, false, 'ambiguous event link fails closed');
  } finally { await h.db.close(); }
});

test('event host/cohost acceptance keeps capacity, bans, stable anonymous identity and service-only permissions', async () => {
  const h = await fixture();
  try {
    const row = await h.add();
    assert.equal((await h.admit(row.id, 'host')).ok, true);
    await h.db.query("UPDATE video_room_members SET role='host' WHERE room_id=$1 AND user_id='host'", [row.id]);
    const invite = (await h.db.query("INSERT INTO lynk_cohost_invites(room_id,inviter_id,invitee_id) VALUES($1,'host','cohost') RETURNING id", [row.id])).rows[0].id;
    const accepted = (await h.db.query("SELECT lynk_accept_cohost_atomic($1,'cohost') AS r", [invite])).rows[0].r;
    assert.equal(accepted.ok, true, 'event cohost may accept after original creation-time expiry');
    assert.equal(accepted.role, 'co-host');
    assert.equal((await h.admit(row.id, 'late')).reason, 'room_full', 'invite does not create extra capacity');
    assert.equal((await h.admit(row.id, 'cohost')).memberRole, 'co-host', 'rejoin keeps accepted role');
    await h.db.query("UPDATE event_lynk_lifecycle SET state='ended' WHERE event_id=$1", [row.event.id]);
    assert.equal((await h.admit(row.id, 'host')).reason, 'room_ended', 'active membership cannot revive ended lifecycle');

    const privacy = await h.add();
    const first = await h.admit(privacy.id, 'member', true);
    const again = await h.admit(privacy.id, 'member', false);
    assert.equal(first.isAnonymous, true);
    assert.equal(again.isAnonymous, true);
    assert.equal(again.anonLabel, first.anonLabel);
    assert.equal(again.current, 1);
    await h.db.query("INSERT INTO video_room_bans(room_id,user_id) VALUES($1,'banned')", [privacy.id]);
    assert.equal((await h.admit(privacy.id, 'banned')).reason, 'member_banned');
    for (const signature of ['lynk_admission_window_open(integer)', 'lynk_admit_member_atomic(integer,text,boolean)', 'lynk_accept_cohost_atomic(integer,text)']) {
      const p = (await h.db.query("SELECT has_function_privilege('anon',$1,'execute') AS anon, has_function_privilege('authenticated',$1,'execute') AS authenticated, has_function_privilege('service_role',$1,'execute') AS service", [signature])).rows[0];
      assert.deepEqual(p, { anon: false, authenticated: false, service: true }, signature);
    }
  } finally { await h.db.close(); }
});

test('paid Lynk ticket records, scan, refund/rejoin, and host waiting', async () => {
  const h = await fixture();
  try {
    await h.db.exec('ALTER TABLE events ADD COLUMN visibility text DEFAULT \'public\'; CREATE TABLE event_co_organizers (id serial,event_id int,user_id text,accepted boolean); CREATE TABLE event_invites(id serial,event_id int,invited_user_id text,status text);');
    const row=await h.add({ends_at:null}, {ticketing_enabled:true}, 'scheduled');
    const room={...row.room, uuid:row.uuid, room_kind:'lynk'};
    const db={from(table){
      const filters=[];
      const q={select(){return q},eq(k,v){filters.push([k,'=',v]);return q},in(k,v){filters.push([k,'= ANY',v]);return q},limit(n){q.n=n;return q},maybeSingle(){q.single=true;return q},then(resolve,reject){
        const expr=filters.map(([k,op],i)=> k+' '+op+(op.includes('ANY')?'($'+(i+1)+')':' $'+(i+1))).join(' AND ');
        return h.db.query('SELECT * FROM '+table+(expr?' WHERE '+expr:'')+(q.n?' LIMIT '+q.n:''),filters.map(f=>f[2]))
         .then(r=>({data:q.single?r.rows[0]??null:r.rows,error:null})).then(resolve,reject);
      }};return q;
    }};
    const verify=user=>policy.exports.resolveEventRoomAccess(db,room,user);
    const denied=async (user, reason)=>{const result=await verify(user);assert.equal(result.ok,false, user);assert.equal(result.detail.reason,reason,user)};
    const update=async(status)=>h.db.query('UPDATE tickets SET status=$1 WHERE user_id=\'guest\'',[status]);
    await h.db.query("INSERT INTO tickets(event_id,user_id,status,category) VALUES ($1,'guest','active','admission'),($1,'add-on','active','add_on')",[row.event.id]);
    await h.db.query("INSERT INTO event_invites(event_id,invited_user_id,status) VALUES ($1,'invite-only','accepted')",[row.event.id]);
    await h.db.query("INSERT INTO event_co_organizers(event_id,user_id,accepted) VALUES ($1,'cohost',true)",[row.event.id]);
    await denied('guest','waiting_for_host');
    assert.equal((await verify('host')).ok,true);
    assert.equal((await verify('cohost')).ok,true);
    await h.db.exec("UPDATE event_lynk_lifecycle SET state='live'");
    assert.equal((await verify('guest')).ok,true);
    const initial=await h.admit(row.id,'guest',true);
    assert.equal(initial.ok,true);
    assert.equal(initial.memberRole,'participant');
    await update('scanned');
    assert.equal((await verify('guest')).ok,true);
    const again=await h.admit(row.id,'guest',false);
    assert.equal(again.ok,true);
    assert.equal(again.current,1);
    assert.equal(again.anonLabel,initial.anonLabel);
    for(const state of ['refunded','cancelled','transferred','pending']){
      await update(state);
      await denied('guest','event_ticket_required');
    }
    await denied('invite-only','event_ticket_required');
    await denied('add-on','event_ticket_required');
    await denied('shared-link','event_ticket_required');
    await update('active');
    await h.db.exec("UPDATE event_lynk_lifecycle SET state='ended'");
    await denied('guest','room_ended');
    assert.equal((await h.admit(row.id,'guest')).ok,false);
  } finally { await h.db.close(); }
});

test('RTC token leases follow event admission at claim, bind and commit, without widening room roles', async () => {
  const h = await fixture();
  try {
    await h.db.exec(`
      ALTER TABLE video_rooms ADD COLUMN has_video boolean DEFAULT true, ADD COLUMN is_public boolean DEFAULT false,
        ADD COLUMN app_only boolean DEFAULT false, ADD COLUMN fishjam_room_id text;

      -- Minimal dependencies for the earlier RTC migration's roster creation.
      -- The tests below do not exercise these fixture-only roster shims.
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
      CREATE FUNCTION public.viewer_in_lynk_room(integer) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE FUNCTION public.viewer_hosts_lynk_room(integer) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE FUNCTION public.lynk_room_roster(integer,integer) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
      CREATE FUNCTION public.is_user_banned_from_room(p_user_id text,p_room_id integer)
      RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS (SELECT 1 FROM video_room_bans WHERE room_id=p_room_id AND user_id=p_user_id) $$;
    `);
    for (const name of ["20261208211832_lynk_rtc_conference.sql","20261209033441_lynk_rtc_public_web.sql","20261209035723_lynk_rtc_provider_id_width.sql","20261210032816_lynk_rtc_every_room.sql"]) await h.db.exec(migration(name));
    await h.db.exec(migration('20261210200943_lynk_rtc_event_publisher_window.sql'));
    const addRTC = async ({ linked, isPublic=false, expires=h.at(-2), eventEnd=h.at(2), hasVideo=true }) => {
      const created = linked ? h.at(-48) : h.at(-4);
      const { rows: [r] } = await h.db.query("INSERT INTO video_rooms(created_at,ends_at,is_public,has_video,media_transport) VALUES($1,$2,$3,$4,'fishjam-webrtc') RETURNING id,uuid", [created,expires,isPublic,hasVideo]);
      if (linked) {
        const { rows: [e] }=await h.db.query("INSERT INTO events(lynk_room_id,host_id,start_date,end_date) VALUES($1,'host',$2,$3) RETURNING id", [r.uuid,h.at(-1/60),eventEnd]);
        r.eventId = e.id;
        await h.db.query("INSERT INTO event_lynk_lifecycle VALUES($1,'live')", [r.eventId]);
      }
      return r;
    };
    const claim = async (r,user) => (await h.db.query("SELECT claim_lynk_rtc_media($1,$2,gen_random_uuid()) AS result",[r.uuid,user])).rows[0].result;
    const bind = async (r,user) => (await h.db.query("SELECT bind_lynk_rtc_room($1,$2,(SELECT lease_id FROM lynk_rtc_media_leases WHERE room_id=$3),'provider-room') AS ok",[r.uuid,user,r.id])).rows[0].ok;
    const commit = async (r,user) => (await h.db.query("SELECT commit_lynk_rtc_peer($1,$2,(SELECT lease_id FROM lynk_rtc_media_leases WHERE room_id=$3),'provider-room','provider-peer') AS role",[r.uuid,user,r.id])).rows[0].role;
    const testRole = (r,user,role) => h.db.query("UPDATE video_room_members SET role=$1 WHERE room_id=$2 AND user_id=$3",[role,r.id,user]);
    // A room linked before the event originally expired five minutes after
    // creation. At its scheduled start atomic admission correctly opens it.
    for (const isPublic of [false,true]) {
      const event = await addRTC({linked:true,isPublic,expires:h.at(-48+5/60)});
      assert.equal((await h.admit(event.id,'ticket-holder',true)).ok,true);
      const lease = await claim(event,'ticket-holder');
      assert.equal(lease.ok,true,`publisher claim must match admission for linked room (public=${isPublic})`);
      assert.equal(await bind(event,'ticket-holder'),true);
      assert.equal(await commit(event,'ticket-holder'),'participant');
      await h.db.query("UPDATE event_lynk_lifecycle SET state='ended' WHERE event_id=$1",[event.eventId]);
      assert.equal(await commit(event,'ticket-holder'),null,'terminal lifecycle rechecked at commit');
      assert.equal((await h.admit(event.id,'ticket-holder')).ok,false);
    }
    const ended = await addRTC({linked:true, expires:null});
    await h.admit(ended.id,'host');
    await testRole(ended,'host','host');
    assert.equal((await claim(ended,'host')).ok,true);
    await h.db.query("UPDATE event_lynk_lifecycle SET state='cancelled' WHERE event_id=$1",[ended.eventId]);
    assert.equal(await bind(ended,'host'),false,'terminal event also rechecked before binding provider room');
    for (const [role, allowed] of [['host',true],['co-host',true],['speaker',true],['participant',true],['listener',false]]) {
      const ordinary = await addRTC({linked:false, isPublic:role!=='host', expires:h.at(1),hasVideo:role!=='speaker'});
      await h.admit(ordinary.id,'member');
      await testRole(ordinary,'member',role);
      assert.equal((await claim(ordinary,'stranger')).ok,false,'publisher requires the same active admitted member');
      assert.equal((await claim(ordinary,'member')).ok,allowed,role);
    }
    const expired = await addRTC({linked:false, expires:h.at(1)});
    await h.admit(expired.id,'member');
    await h.db.query("UPDATE video_rooms SET ends_at=$1 WHERE id=$2",[h.at(-1),expired.id]);
    assert.equal((await claim(expired,'member')).ok,false,'expired ordinary room stays closed');
    const banned = await addRTC({linked:true,expires:null});
    await h.admit(banned.id,'member');
    await h.db.query("INSERT INTO video_room_bans(room_id,user_id) VALUES($1,'member')",[banned.id]);
    assert.equal((await claim(banned,'member')).ok,false,'bans retain precedence');
    for (const signature of ['lynk_admission_window_open(integer)','lock_lynk_rtc_publisher(uuid,text)','claim_lynk_rtc_media(uuid,text,uuid)','bind_lynk_rtc_room(uuid,text,uuid,text)','commit_lynk_rtc_peer(uuid,text,uuid,text,text)']) {
      const p = (await h.db.query("SELECT has_function_privilege('anon',$1,'execute') AS anon, has_function_privilege('authenticated',$1,'execute') AS authenticated, has_function_privilege('service_role',$1,'execute') AS service", [signature])).rows[0];
      assert.deepEqual(p,{anon:false,authenticated:false,service:true},signature);
    }
  } finally { await h.db.close(); }
});

test('real $0 and positive admission classification keeps free, paid and generic deadlines aligned', async () => {
  const h = await fixture();
  try {
    const access = { organizer: false, ticket: true, invited: false };
    const rpc = { async rpc(name, {p_event_ids}) {
      assert.equal(name, 'event_lynk_deadlines');
      const {rows} = await h.db.query('SELECT event_id, room_uuid, deadline::text FROM event_lynk_deadlines($1)', [p_event_ids]);
      return { data: rows, error: null };
    }};
    await h.db.exec("INSERT INTO organizer_accounts VALUES ('host','stripe-test',true)");
    for (const [label, type, price, end, expectedAt, admits] of [
      ['free before five minutes', 'virtual', 0, null, h.at(4/60), true],
      ['free expired', 'virtual', 0, null, h.at(-55/60), false],
      ['paid survives old five-minute room window', 'virtual', 1000, null, h.at(5), true],
      ['paid honors explicit event end', 'virtual', 1000, h.at(2), h.at(2), true],
      ['ordinary no-end keeps six hours', 'physical', 0, null, h.at(5), true],
    ]) {
      const start = label === 'free before five minutes' ? h.at(-1/60) : h.at(-1);
      const row = await h.add({}, {location_type:type,start_date:start,end_date:end,ticketing_enabled:true});
      await h.db.query("INSERT INTO ticket_types(event_id,category,is_active,price_cents) VALUES ($1,'admission',true,$2)", [row.event.id,price]);
      await policy.exports.loadEventRoomDeadlines(rpc,[row.event]);
      assert.equal(policy.exports.eventRoomDeadline(row.event,row.room), Date.parse(expectedAt), label);
      const decision = policy.exports.decideEventRoomAccess(row.event,access,row.room,h.now,true,'live');
      assert.equal(decision.ok,admits,label);
      assert.equal((await h.admit(row.id,'guest')).ok,admits,label);
      if (admits) {
        assert.equal(decision.endsAt, new Date(expectedAt).toISOString(), label);
        const rejoin = policy.exports.decideEventRoomAccess(row.event,access,row.room,Date.parse(expectedAt),true,'live');
        assert.equal(rejoin.ok,false,label);
      }
    }
  } finally { await h.db.close(); }
});
