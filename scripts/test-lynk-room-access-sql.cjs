// Who may read a Sneaky Lynk room: host and admitted members yes; kicked,
// banned, departed members and outsiders no. Runs the real migrations on top of
// scripts/fixtures/lynk-room-access-baseline.sql (production's prior state).
//
//   PGlite (CI):   NODE_PATH=<dir with @electric-sql/pglite> node --test scripts/test-lynk-room-access-sql.cjs
//   Supabase branch: LYNK_ACCESS_PG_URL=<branch POSTGRES_URL_NON_POOLING> NODE_PATH=<dir with pg> \
//                    node --test scripts/test-lynk-room-access-sql.cjs
//
// Branch mode expects the baseline and migrations to be applied already (they
// are recorded through the migration history there), seeds its own rows under a
// run id, checks the migrated state only, and deletes its rows. It refuses the
// production project.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const migrationDir = path.join(root, 'apps/mobile/supabase/migrations');
const readText = (file) => readFileSync(file, "utf8");
const baseline = readText(path.join(__dirname, 'fixtures/lynk-room-access-baseline.sql'));
const before = [
  '20261003150200_video_room_members_user_id_private.sql',
  '20261027214500_lynk_chat_author_privacy_repair.sql',
  '20261208211832_lynk_rtc_conference.sql',
  '20261214195359_lynk_room_members_realtime.sql',
].map((name) => readText(path.join(migrationDir, name)));
const fix = readText(path.join(migrationDir, '20261214232641_lynk_room_access_admitted.sql'));

const PRODUCTION_REF = 'npfjanxturvmjyevoyfo';
const branchUrl = process.env.LYNK_ACCESS_PG_URL;

const prelude = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated, service_role;
`;

async function openPglite() {
  const { PGlite } = require('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(prelude);
  await db.exec(baseline);
  return {
    exec: (sql) => db.exec(sql),
    query: async (sql, params = []) => (await db.query(sql, params)).rows,
    close: () => db.close(),
  };
}

async function openBranch() {
  if (branchUrl.includes(PRODUCTION_REF)) throw new Error('Refusing to run against the production project');
  const { Client } = require('pg');
  const client = new Client({ connectionString: branchUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const [{ ref }] = (await client.query("select current_setting('cluster_name', true) as ref")).rows;
  if (String(ref ?? '').includes(PRODUCTION_REF)) throw new Error('Refusing to run against the production project');
  return {
    exec: (sql) => client.query(sql),
    query: async (sql, params = []) => (await client.query(sql, params)).rows,
    close: () => client.end(),
  };
}

// One request as `role` with JWT subject `sub`, rolled back afterwards.
async function as(db, role, sub, sql, params = []) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${role}`);
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(sub ? { role, sub } : { role })]);
    return await db.query(sql, params);
  } finally {
    await db.exec('rollback');
  }
}
async function denied(db, role, sub, sql, params) {
  await assert.rejects(() => as(db, role, sub, sql, params), (error) => error.code === '42501', `${role}/${sub ?? '-'} was allowed: ${sql}`);
}

// Seeds one private Fishjam Lynk with a member in every state.
async function seed(db, run) {
  const id = (who) => `${who}-${run}`;
  const people = {
    host: id('host'), member: id('member'), anonymous: id('anonymous'), kicked: id('kicked'),
    banned: id('banned'), left: id('left'), banRowOnly: id('ban-row-only'), expiredBan: id('expired-ban'),
    outsider: id('outsider'),
  };
  const [room] = await db.query(
    `insert into public.video_rooms (created_by, title, room_kind, media_transport, has_video, is_public, app_only, status)
     values ($1, 'Room access proof', 'lynk', 'fishjam-webrtc', true, false, false, 'open') returning id, uuid::text`,
    [people.host],
  );
  const members = [
    [people.host, 'host', 'active', false], [people.member, 'participant', 'active', false],
    [people.anonymous, 'participant', 'active', true], [people.kicked, 'participant', 'kicked', false],
    [people.banned, 'participant', 'banned', false], [people.left, 'participant', 'left', false],
    [people.banRowOnly, 'participant', 'active', false], [people.expiredBan, 'participant', 'active', false],
  ];
  for (const [user, role, status, anonymous] of members) {
    await db.query(
      `insert into public.video_room_members (room_id, user_id, role, status, is_anonymous, anon_label, rtc_peer_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [room.id, user, role, status, anonymous, anonymous ? 'Anon 3' : null, `peer-${user}`],
    );
  }
  await db.query(
    `insert into public.video_room_bans (room_id, user_id, banned_by, reason, expires_at) values
     ($1, $2, $5, 'fixture', null), ($1, $3, $5, 'fixture', null), ($1, $4, $5, 'fixture', now() - interval '1 hour')`,
    [room.id, people.banned, people.banRowOnly, people.expiredBan, people.host],
  );
  await db.query(
    `insert into public.room_comments (room_id, author_id, body) values ($1, $2, 'hello'), ($1, $3, 'anonymous hello')`,
    [room.uuid, people.member, people.anonymous],
  );
  await db.query(
    `insert into public.video_room_events (room_id, type, actor_id, target_id) values
     ($1, 'member_joined', $2, null), ($1, 'member_kicked', $3, $4), ($1, 'member_banned', $3, $5)`,
    [room.id, people.member, people.host, people.kicked, people.banned],
  );
  await db.query(
    `insert into public.video_room_tokens (room_id, user_id, token_jti, is_revoked, revoked_at) values ($1, $2, $3, true, now())`,
    [room.id, people.kicked, `jti-${run}`],
  );
  return { room, people, memberCount: members.length };
}

const reads = {
  roster: (room) => ['select member_id, user_id, status, rtc_peer_id from public.lynk_room_roster($1)', [room.id]],
  chat: (room) => ['select id, author_handle, body from public.room_comments where room_id = $1', [room.uuid]],
  members: (room) => ['select id, status from public.video_room_members where room_id = $1', [room.id]],
  events: (room) => ['select id, type from public.video_room_events where room_id = $1', [room.id]],
  room: (room) => ['select id from public.video_rooms where id = $1', [room.id]],
};
async function read(db, sub, what, room) {
  const [sql, params] = reads[what](room);
  return as(db, 'authenticated', sub, sql, params);
}

// The audience after 20261214232641.
async function assertMigratedAccess(db, { room, people, memberCount }) {
  for (const who of ['host', 'member', 'anonymous', 'expiredBan']) {
    const sub = people[who];
    const roster = await read(db, sub, 'roster', room);
    assert.equal(roster.length, memberCount, `${who} roster`);
    assert.ok(roster.every((row) => row.user_id !== people.anonymous || sub === people.anonymous), `${who} unmasked the anonymous member`);
    assert.equal((await read(db, sub, 'chat', room)).length, 2, `${who} chat`);
    assert.equal((await read(db, sub, 'members', room)).length, memberCount, `${who} member rows`);
    assert.equal((await read(db, sub, 'events', room)).length, 3, `${who} events`);
    assert.equal((await read(db, sub, 'room', room)).length, 1, `${who} room row`);
  }

  for (const who of ['kicked', 'banned', 'left', 'banRowOnly', 'outsider']) {
    const sub = people[who];
    assert.equal((await read(db, sub, 'roster', room)).length, 0, `${who} read the roster`);
    assert.equal((await as(db, 'authenticated', sub, 'select * from public.lynk_room_roster($1, $2)', [room.id, 1])).length, 0, `${who} read one roster row`);
    assert.equal((await read(db, sub, 'chat', room)).length, 0, `${who} read the chat`);
    const rows = await read(db, sub, 'members', room);
    assert.equal(rows.length, who === 'outsider' ? 0 : 1, `${who} saw other members' rows`);
  }
  // Events that name the removed member still reach them; nothing else does.
  assert.deepEqual((await read(db, people.kicked, 'events', room)).map((e) => e.type), ['member_kicked']);
  assert.deepEqual((await read(db, people.banned, 'events', room)).map((e) => e.type), ['member_banned']);
  assert.equal((await read(db, people.left, 'events', room)).length, 0);
  assert.equal((await read(db, people.outsider, 'events', room)).length, 0);
  // The private room row stays readable for a member who left (rejoin), not for a removed one.
  assert.equal((await read(db, people.left, 'room', room)).length, 1, 'left member lost the room row');
  for (const who of ['kicked', 'banned', 'banRowOnly', 'outsider']) {
    assert.equal((await read(db, people[who], 'room', room)).length, 0, `${who} read the private room row`);
  }

  // Tokens and bans are service_role only.
  for (const [role, sub] of [['anon', null], ['authenticated', people.kicked], ['authenticated', people.host]]) {
    await denied(db, role, sub, 'select token_jti from public.video_room_tokens');
    await denied(db, role, sub, 'update public.video_room_tokens set is_revoked = false, revoked_at = null');
    await denied(db, role, sub, 'insert into public.video_room_tokens (room_id, user_id, token_jti) values ($1, $2, $3)', [room.id, people.kicked, 'forged']);
    await denied(db, role, sub, 'select user_id, reason from public.video_room_bans');
    await denied(db, role, sub, 'delete from public.video_room_bans');
  }
  assert.equal((await as(db, 'service_role', null, 'select is_revoked from public.video_room_tokens where room_id = $1', [room.id]))[0].is_revoked, true);
  assert.equal((await as(db, 'service_role', null, 'select count(*)::int as n from public.video_room_bans where room_id = $1', [room.id]))[0].n, 3);

  // video_join_room readmits a member who left; access comes back with the row.
  await db.query("update public.video_room_members set status = 'active', left_at = null where room_id = $1 and user_id = $2", [room.id, people.left]);
  assert.equal((await read(db, people.left, 'roster', room)).length, memberCount, 'rejoined member cannot read the roster');
  assert.equal((await read(db, people.left, 'chat', room)).length, 2, 'rejoined member cannot read the chat');
  await db.query("update public.video_room_members set status = 'left', left_at = now() where room_id = $1 and user_id = $2", [room.id, people.left]);
}

if (!branchUrl) {
  test('before the fix: kicked, banned and departed members read the roster, chat and events', async () => {
    const db = await openPglite();
    try {
      for (const sql of before) await db.exec(sql);
      const fixture = await seed(db, 'fixture');
      const { room, people, memberCount } = fixture;
      for (const who of ['kicked', 'banned', 'left']) {
        assert.equal((await read(db, people[who], 'roster', room)).length, memberCount, `${who} roster`);
        assert.equal((await read(db, people[who], 'chat', room)).length, 2, `${who} chat`);
        assert.equal((await read(db, people[who], 'events', room)).length, 3, `${who} events`);
      }
      assert.equal((await as(db, 'anon', null, 'select token_jti from public.video_room_tokens')).length, 1);
      assert.equal((await read(db, people.outsider, 'roster', room)).length, 0);
    } finally {
      await db.close();
    }
  });

  test('after 20261214232641: host and admitted members read the room; kicked, banned, departed and outsiders do not', async () => {
    const db = await openPglite();
    try {
      for (const sql of before) await db.exec(sql);
      await db.exec(fix);
      await assertMigratedAccess(db, await seed(db, 'fixture'));
      // Re-applying is safe.
      await db.exec(fix);
      await assertMigratedAccess(db, await seed(db, 'again'));
    } finally {
      await db.close();
    }
  });

  test('active hosts, co-hosts and guests edit only their own room appearance', async () => {
    const db = await openPglite();
    try {
      for (const sql of before) await db.exec(sql);
      await db.exec(fix);
      await db.exec(readText(path.join(migrationDir, '20261215221800_lynk_room_appearance.sql')));
      const upgrade = readText(path.join(migrationDir, '20261216181738_lynk_self_appearance_for_active_members.sql'));
      await db.exec(upgrade);
      await db.exec(upgrade);
      const { room, people } = await seed(db, 'appearance');
      const cohost = 'cohost-appearance';
      await db.query("insert into public.video_room_members (room_id, user_id, role, status, rtc_peer_id) values ($1,$2,'co-host','active','cohost-peer')", [room.id, cohost]);
      const readAppearance = 'select * from public.lynk_room_roster_with_appearance($1)';
      const changeAppearance = 'select public.lynk_set_my_room_appearance($1,$2,$3,$4) as changed';
      const [old] = (await as(db, 'authenticated', people.member, readAppearance, [room.id])).filter((row) => row.is_anonymous);
      const selection = [room.id, old.member_id, 'Space Scout', 'nova'];
      for (const [actor, nickname] of [[people.host, 'Host Pilot'], [cohost, 'Co-host Pilot'], [people.member, 'Guest Pilot']]) {
        const row = (await as(db, 'authenticated', actor, readAppearance, [room.id])).find(m => m.user_id === actor);
        assert.equal(row.is_anonymous, false);
        await db.exec('begin');
        try {
          await db.exec('set local role authenticated');
          await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'authenticated', sub: actor })]);
          assert.equal((await db.query(changeAppearance, [room.id, row.member_id, nickname, 'ivy']))[0].changed, true);
          await db.exec('commit');
        } catch (e) { await db.exec('rollback'); throw e; }
        const reread = (await as(db, 'authenticated', people.anonymous, readAppearance, [room.id])).find(m => m.user_id === actor);
        assert.deepEqual(reread, { ...row, room_nickname: nickname, room_avatar_preset: 'ivy' });
        assert.equal((await as(db, 'authenticated', actor, changeAppearance, [room.id + 1, row.member_id, 'Other Room', 'nova']))[0].changed, false);
      }
      assert.deepEqual(await db.query('select title, created_by from public.video_rooms where id = $1', [room.id]), [
        { title: 'Room access proof', created_by: people.host },
      ]);
      for (const actor of [people.kicked, people.left, people.banned, people.banRowOnly]) {
        const [member] = await db.query('select id from public.video_room_members where room_id=$1 and user_id=$2', [room.id, actor]);
        assert.equal((await as(db, 'authenticated', actor, changeAppearance, [room.id, member.id, 'Blocked', 'nova']))[0].changed, false);
      }
      assert.equal((await as(db, 'authenticated', people.member, changeAppearance, selection))[0].changed, false);
      assert.equal((await as(db, 'authenticated', people.host, changeAppearance, selection))[0].changed, false);
      assert.equal((await as(db, 'authenticated', people.anonymous, changeAppearance, selection))[0].changed, true);
      await denied(db, 'anon', null, changeAppearance, selection);
      await denied(db, 'authenticated', people.anonymous, 'select room_nickname from public.video_room_members');
      await assert.rejects(() => as(db, 'authenticated', people.anonymous, changeAppearance, [room.id, old.member_id, 'Safe', 'https://tracker.test/avatar']), { code: '23514' });
      await assert.rejects(() => as(db, 'authenticated', people.anonymous, changeAppearance, [room.id, old.member_id, '<b>name</b>', 'nova']), { code: '23514' });
      assert.deepEqual(await as(db, 'authenticated', people.outsider, readAppearance, [room.id]), []);
      assert.deepEqual(await as(db, 'authenticated', people.left, readAppearance, [room.id]), []);
      await db.query('begin');
      await db.exec('set local role authenticated');
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'authenticated', sub: people.anonymous })]);
      assert.equal((await db.query(changeAppearance, selection))[0].changed, true);
      await db.exec('commit');
      const [updated] = (await as(db, 'authenticated', people.member, readAppearance, [room.id])).filter((row) => row.is_anonymous);
      assert.deepEqual(updated, { ...old, room_nickname: 'Space Scout', room_avatar_preset: 'nova' });
      assert.equal(updated.user_id, 'member:' + old.member_id);
      await db.query("update public.video_rooms set ends_at = now() - interval '1 second' where id = $1", [room.id]);
      assert.equal((await as(db, 'authenticated', people.anonymous, changeAppearance, selection))[0].changed, false);
    } finally {
      await db.close();
    }
  });

  test('private room chat is same-room pair-only, never All chat, and closes on leave, block and expiry', async () => {
    const db = await openPglite();
    try {
      for (const sql of before) await db.exec(sql);
      await db.exec(fix);
      await db.exec("create table public.users (id serial primary key, auth_id text unique); create table public.blocks (blocker_id integer, blocked_id integer)");
      await db.exec(readText(path.join(migrationDir, '20261215222400_lynk_private_chat.sql')));
      // Private chat exposes guarded RPCs, never direct table access.
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const [grants] = await db.query(
          "select has_table_privilege('service_role', 'public.lynk_private_messages', $1) as service, has_table_privilege('authenticated', 'public.lynk_private_messages', $1) as member, has_table_privilege('anon', 'public.lynk_private_messages', $1) as guest",
          [privilege],
        );
        assert.deepEqual(grants, { service: false, member: false, guest: false });
      }
      const { room, people } = await seed(db, 'private');
      const second = await seed(db, 'other-room');
      for (const user of [...Object.values(people), ...Object.values(second.people)]) await db.query('insert into public.users(auth_id) values ($1)', [user]);
      const memberId = async (r, person) => (await db.query('select id from public.video_room_members where room_id=$1 and user_id=$2', [r.id, person]))[0].id;
      const a = await memberId(room, people.anonymous);
      const b = await memberId(room, people.member);
      const third = await memberId(room, people.host);
      const other = await memberId(second.room, second.people.member);
      const readDm = 'select * from public.lynk_private_chat_read($1,$2,$3)';
      const sendDm = 'select public.lynk_private_chat_send($1,$2,$3,$4,$5) as sent';
      const args = [room.id, a, b, randomUUID(), 'Private 🎉'];
      const sendAs = async (who, parameters) => {
        await db.exec('begin');
        try {
          await db.exec('set local role authenticated');
          await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'authenticated', sub: who })]);
          const [row] = await db.query(sendDm, parameters);
          await db.exec('commit');
          return row.sent;
        } catch (error) {
          await db.exec('rollback');
          throw error;
        }
      };
      assert.equal(await sendAs(people.host, args), false, 'host cannot impersonate sender');
      assert.equal(await sendAs(people.anonymous, [room.id, a, other, randomUUID(), 'cross-room']), false);
      assert.equal(await sendAs(people.anonymous, [room.id, a, a, randomUUID(), 'self']), false);
      assert.equal(await sendAs(people.anonymous, [room.id, a, b, randomUUID(), '  ']), false);
      assert.equal(await sendAs(people.anonymous, args), true);
      assert.equal(await sendAs(people.anonymous, args), true, 'network retry idempotent');
      assert.equal(await sendAs(people.anonymous, [room.id, a, b, args[3], 'changed']), false);
      assert.equal(await sendAs(people.member, [room.id, b, a, randomUUID(), 'Private reply']), true);
      const sender = await as(db, 'authenticated', people.anonymous, readDm, [room.id, a, b]);
      const recipient = await as(db, 'authenticated', people.member, readDm, [room.id, b, a]);
      assert.deepEqual(sender.map(({ body, mine }) => ({ body, mine })), [{ body:'Private reply', mine:false }, { body:'Private 🎉', mine:true }]);
      assert.deepEqual(recipient.map(({ body, mine }) => ({ body, mine })), [{ body:'Private reply', mine:true }, { body:'Private 🎉', mine:false }]);
      assert.deepEqual(Object.keys(recipient[0]).sort(), ['body','created_at','message_id','mine','peer_member_id']);
      assert.equal(recipient[0].peer_member_id, a, 'recipient gets room-local id only');
      assert.deepEqual(await as(db, 'authenticated', people.host, readDm, [room.id, third, null]), []);
      assert.deepEqual(await as(db, 'authenticated', people.host, readDm, [room.id, a, b]), []);
      assert.deepEqual(await as(db, 'authenticated', people.outsider, readDm, [room.id, a, b]), []);
      assert.deepEqual(await as(db, 'authenticated', second.people.member, readDm, [room.id, other, null]), []);
      await denied(db, 'authenticated', people.member, 'select * from public.lynk_private_messages');
      await denied(db, 'anon', null, readDm, [room.id, b, a]);
      assert.ok(!(await read(db, people.member, 'chat', room)).some((row) => row.body.includes('Private')));
      assert.deepEqual((await as(db, 'authenticated', people.member, readDm, [room.id, b, null])).map((row) => row.body), ['Private reply']);
      await db.query("update public.video_room_members set status='left' where id=$1", [a]);
      assert.equal(await sendAs(people.member, [room.id,b,a,randomUUID(),'after leave']), false);
      assert.deepEqual(await as(db, 'authenticated', people.member, readDm, [room.id,b,a]), []);
      await db.query("update public.video_room_members set status='active' where id=$1", [a]);
      assert.deepEqual(await as(db, 'authenticated', people.member, readDm, [room.id,b,a]), recipient, 'fresh authorized reconnect resumes');
      await db.query('insert into public.blocks select x.id,y.id from public.users x, public.users y where x.auth_id=$1 and y.auth_id=$2',[people.anonymous,people.member]);
      assert.deepEqual(await as(db, 'authenticated', people.member, readDm, [room.id,b,a]), []);
      assert.equal(await sendAs(people.anonymous, [room.id,a,b,randomUUID(),'blocked']), false);
      await db.exec('delete from public.blocks');
      await db.query("update public.video_rooms set ends_at=now()-interval '1 second' where id=$1", [room.id]);
      assert.deepEqual(await as(db, 'authenticated', people.member, readDm, [room.id,b,a]), []);
      assert.equal(await sendAs(people.anonymous, [room.id,a,b,randomUUID(),'expired']), false);
    } finally {
      await db.close();
    }
  });

  test('event attendees use opaque profiles, chat history and moderation even after leaving', async () => {
    const db = await openPglite();
    try {
      for (const sql of before) await db.exec(sql);
      await db.exec(fix);
      await db.exec("create table public.events (id serial primary key, lynk_room_id uuid, hide_attendees boolean default false, host_id text)");
      const e = await seed(db, 'event-alias');
      const s = await seed(db, 'standalone-alias');
      await db.query('insert into public.events(lynk_room_id) values ($1)', [e.room.uuid]);
      await db.query("update public.room_comments set mentions = $1::jsonb where room_id = $2 and author_id = $3",
        [JSON.stringify([{ userId: e.people.member, username: 'private-profile', start: 1, end: 2 }]), e.room.uuid, e.people.member]);
      await db.exec(readText(path.join(migrationDir, '20261215232700_event_lynk_attendee_privacy.sql')));
      assert.equal((await db.query('select hide_attendees from public.events where lynk_room_id=$1',[e.room.uuid]))[0].hide_attendees,true);
      await db.query('update public.events set hide_attendees=false where lynk_room_id=$1',[e.room.uuid]);
      assert.equal((await db.query('select hide_attendees from public.events where lynk_room_id=$1',[e.room.uuid]))[0].hide_attendees,true);
      await db.exec('insert into public.events (lynk_room_id) values (null)');
      assert.equal((await db.query('select hide_attendees from public.events where lynk_room_id is null'))[0].hide_attendees,false);
      const roster = await read(db, e.people.host, 'roster', e.room);
      const member = roster.find((row) => row.user_id.startsWith('member:') && row.rtc_peer_id === 'peer-' + e.people.member);
      assert.ok(member, 'formerly named attendee is backfilled without replacing the media peer');
      await db.exec(readText(path.join(migrationDir, '20261215221800_lynk_room_appearance.sql')));
      await db.exec(readText(path.join(migrationDir, '20261216181738_lynk_self_appearance_for_active_members.sql')));
      await db.exec('begin');
      await db.exec('set local role authenticated');
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'authenticated', sub: e.people.member })]);
      assert.equal((await db.query('select public.lynk_set_my_room_appearance($1,$2,$3,$4) as changed', [e.room.id, member.member_id, 'Event Pilot', 'nova']))[0].changed, true);
      await db.exec('commit');
      const appearance = await as(db, 'authenticated', e.people.host, 'select * from public.lynk_room_roster_with_appearance($1)', [e.room.id]);
      const edited = appearance.find(r => r.member_id === member.member_id);
      assert.equal(edited.user_id, member.user_id);
      assert.equal(edited.is_anonymous, true);
      assert.equal(edited.rtc_peer_id, member.rtc_peer_id);
      assert.equal(edited.room_nickname, 'Event Pilot');
      assert.equal(edited.room_avatar_preset, 'nova');
      assert.ok(!appearance.find(r => r.user_id === e.people.member));
      assert.equal(roster.find((row) => row.user_id === e.people.host).user_id, e.people.host);
      assert.ok((await read(db, s.people.host, 'roster', s.room)).find((row) => row.user_id === s.people.member));
      await db.query("update public.video_room_members set is_anonymous=false,status='active' where id=$1", [member.member_id]);
      const [stored] = await db.query("select is_anonymous, anon_label from public.video_room_members where id=$1", [member.member_id]);
      assert.equal(stored.is_anonymous, true);
      assert.match(stored.anon_label, /^Anon [0-9]+$/);
      const [chat] = await as(db, 'authenticated', e.people.host, "select author_handle,mentions from public.room_comments where room_id=$1 and body='hello'", [e.room.uuid]);
      assert.deepEqual(chat, { author_handle: member.user_id, mentions: [] });
      const [recent] = await read(db, e.people.host, 'chat', e.room);
      assert.ok(recent.author_handle !== e.people.member);
      await db.query("insert into public.video_room_events(room_id,type,actor_id,target_id) values ($1, 'mute_peer', $2,$3)", [e.room.id, e.people.host, e.people.member]);
      const [targeted] = await as(db, 'authenticated', e.people.host, "select actor_id,target_id from public.video_room_events where room_id=$1 and type='mute_peer'", [e.room.id]);
      assert.deepEqual(targeted, { actor_id: e.people.host, target_id: member.user_id });
      await db.query("update public.video_room_members set status='left' where id=$1", [member.member_id]);
      const [selfHandle] = await as(db, 'authenticated', e.people.member, 'select public.my_lynk_event_handle($1) as id', [e.room.id]);
      assert.equal(selfHandle.id, member.user_id);
      assert.equal((await as(db, 'authenticated', e.people.member, "select id from public.video_room_events where room_id=$1 and type='mute_peer'", [e.room.id])).length, 1);
      assert.equal((await as(db, 'authenticated', e.people.outsider, "select id from public.video_room_events where room_id=$1 and type='mute_peer'", [e.room.id])).length, 0);
      await db.query('insert into public.events(lynk_room_id) values ($1)', [s.room.uuid]);
      const newlyLinked = await read(db, s.people.host, 'roster', s.room);
      assert.ok(!newlyLinked.find((row) => row.user_id === s.people.member), 'linking an existing room seals existing attendees');
      assert.ok(newlyLinked.find((row) => row.user_id === s.people.host), 'linking does not hide or demote the host');
    } finally {
      await db.close();
    }
  });

  test('a failure before commit leaves the previous helpers and grants in place', async () => {
    const db = await openPglite();
    try {
      for (const sql of before) await db.exec(sql);
      await assert.rejects(() => db.exec(fix.replace(/commit;\s*$/i, 'select 1/0; commit;')));
      await db.exec('rollback');
      const { room, people } = await seed(db, 'rollback');
      assert.ok((await read(db, people.kicked, 'roster', room)).length > 0);
      assert.equal((await as(db, 'anon', null, 'select token_jti from public.video_room_tokens')).length, 1);
    } finally {
      await db.close();
    }
  });
} else {
  test('Supabase branch: host and admitted members read the room; kicked, banned, departed and outsiders do not', async () => {
    const db = await openBranch();
    const run = randomUUID().slice(0, 8);
    let fixture;
    try {
      fixture = await seed(db, run);
      await assertMigratedAccess(db, fixture);
      console.log(`branch proof passed for room ${fixture.room.id} (run ${run})`);
    } finally {
      if (fixture) await db.query('delete from public.room_comments where room_id = $1', [fixture.room.uuid]);
      if (fixture) await db.query('delete from public.video_rooms where id = $1', [fixture.room.id]);
      await db.close();
    }
  });
}
