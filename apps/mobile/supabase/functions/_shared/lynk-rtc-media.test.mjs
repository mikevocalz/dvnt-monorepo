import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { canCreateLynkRtc, closeLynkRtcRoom, provisionLynkRtc, revokeLynkRtcPeer } from "./lynk-rtc-media.ts";

const key = "12345678-2222-4222-8222-222222222222";
const oldKey = "12345678-2222-4222-8222-222222222223";
const lease = "12345678-2222-4222-8222-222222222224";
// Synthetic IDs with the shape and width of the provider's current IDs.
const providerRoom = "region-org-app-room-id-".padEnd(147, "R");
const providerPeer = (n) => (`region-org-app-room-peer-${n}-`).padEnd(165, "P");
const idWidth = readFileSync(new URL("../../migrations/20261209035723_lynk_rtc_provider_id_width.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../migrations/20261208211832_lynk_rtc_conference.sql", import.meta.url), "utf8");

test("every Lynk is created on the conference and a call never is", () => {
  assert.equal(canCreateLynkRtc({ roomKind: "lynk" }), true);
  assert.equal(canCreateLynkRtc({ roomKind: "call" }), false);
});

const everyRoomMigration = readFileSync(new URL("../../migrations/20261210032816_lynk_rtc_every_room.sql", import.meta.url), "utf8");
const publicMigration = readFileSync(new URL("../../migrations/20261209033441_lynk_rtc_public_web.sql", import.meta.url), "utf8");

for (const isPublic of [false, true]) test(`Postgres ${isPublic ? "public" : "private"} admission, concurrency, no room reset and protected roster`, {
  skip: !process.env.LYNK_PGLITE_MODULE && "Set LYNK_PGLITE_MODULE to the installed @electric-sql/pglite entrypoint",
}, async () => {
  const { PGlite } = await import(process.env.LYNK_PGLITE_MODULE);
  const pg = new PGlite();
  try {
    await pg.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.jwt() returns jsonb language sql stable as
        $$select jsonb_build_object('sub',current_setting('fixture.viewer',true))$$;
      create table video_rooms (id int primary key, uuid uuid, room_kind text, has_video boolean,
        is_public boolean, app_only boolean, status text, ends_at timestamptz, fishjam_room_id text);
      create table video_room_members (id int primary key,room_id int, user_id text,role text,
        status text,hand_raised boolean,joined_at timestamptz,left_at timestamptz,is_anonymous boolean,anon_label text);
      create table events (lynk_room_id uuid);
      create table bans (room_id int,user_id text);
      create function public.is_user_banned_from_room(p_user text,p_room int) returns boolean language sql as
        $$select exists(select 1 from bans where user_id=p_user and room_id=p_room)$$;
      create function public.viewer_in_lynk_room(p_room int) returns boolean language sql as
        $$select exists(select 1 from video_room_members where room_id=p_room and user_id=(select auth.jwt()->>'sub') and status='active')$$;
      create function public.viewer_hosts_lynk_room(p_room int) returns boolean language sql as $$select false$$;
      create function public.lynk_room_roster(int,int) returns int language sql as $$select 0$$;
      grant all on all tables in schema public to service_role;
      insert into video_rooms values (2,'${oldKey}','lynk',true,false,false,'open',null,'legacy-room');
    `);
    await pg.exec(migration);
    assert.equal((await pg.query("select media_transport from video_rooms where id=2")).rows[0].media_transport,"moq");
    await assert.rejects(pg.query("update video_rooms set media_transport='fishjam-webrtc' where id=2"));
    await assert.rejects(pg.query("insert into video_rooms values (9,$1,'lynk',true,true,false,'open',null,null,'fishjam-webrtc')",[key]));
    await pg.exec(publicMigration);
    assert.equal((await pg.query("select media_transport from video_rooms where id=2")).rows[0].media_transport,"moq");
    await assert.rejects(pg.query("update video_rooms set media_transport='fishjam-webrtc' where id=2"));
    for (const [kind, video, web] of [["call",true,true],["lynk",false,true],["lynk",true,false]]) {
      await assert.rejects(pg.query("insert into video_rooms values (9,$1,$2,$3,true,$4,'open',null,null,'fishjam-webrtc')",
        [key,kind,video,!web]));
    }
    await pg.query("insert into video_rooms values (1,$1,'lynk',true,$2,false,'open',null,null,'fishjam-webrtc')",[key,isPublic]);
    await pg.exec(`
      insert into video_room_members values
        (1,1,'owner','host','active',false,now(),null,false,null),
        (2,1,'guest','participant','active',false,now(),null,true,'Anon 1'),
        (3,1,'guest2','co-host','active',false,now(),null,false,null),
        (4,1,'listener','listener','active',false,now(),null,false,null);
    `);
    const names = {
      claim_lynk_rtc_media: [], bind_lynk_rtc_room: ["p_fishjam_room_id"],
      commit_lynk_rtc_peer: ["p_fishjam_room_id","p_peer_id"], release_lynk_rtc_media: [],
    };
    const rpc = async (name,args) => {
      const params = ["p_room_uuid","p_user_id","p_lease_id",...names[name]];
      try {
        const sql = `select public.${name}(${params.map((_,i) => "$"+(i+1)).join(",")}) as result`;
        return { data: (await pg.query(sql,params.map(key => args[key]))).rows[0].result };
      } catch (error) { return { error }; }
    };
    await pg.exec("set role service_role");
    const beforeFix = {p_room_uuid:key,p_user_id:"owner",p_lease_id:lease};
    assert.equal((await rpc("claim_lynk_rtc_media",beforeFix)).data.ok,true);
    assert.equal((await rpc("bind_lynk_rtc_room",{...beforeFix,p_fishjam_room_id:providerRoom})).data,false,
      "reproduces the pre-fix SQL rejection of a provider-shaped room id");
    await rpc("release_lynk_rtc_media",beforeFix);
    await pg.exec("reset role");
    await pg.exec(idWidth);
    await pg.exec("set role service_role");
    assert.equal((await rpc("claim_lynk_rtc_media",beforeFix)).data.ok,true);
    for (const invalid of ["", "has/slash", "contains%20escape", "trailing\n", "x".repeat(513)]) {
      assert.equal((await rpc("bind_lynk_rtc_room",{...beforeFix,p_fishjam_room_id:invalid})).data,false);
    }
    await rpc("release_lynk_rtc_media",beforeFix);
    let next = 0;
    let failPeer = false;
    const calls = [];
    const request = async (url,opts) => {
      const path = new URL(url).pathname;
      calls.push([opts.method,path]);
      if (path === "/room" && opts.method === "POST") {
        assert.deepEqual(JSON.parse(opts.body), { roomType: "conference", maxPeers: 5, videoCodec: "h264" });
        await new Promise(resolve => setTimeout(resolve,7));
        return Response.json({ data: { room: { id: providerRoom } } });
      }
      if (opts.method === "DELETE") return new Response(null,{status:204});
      assert.deepEqual(JSON.parse(opts.body), {type:"webrtc",options:{}});
      return failPeer ? new Response(null,{status:503}) :
        Response.json({data:{peer:{id:providerPeer(++next)},token:`fixture-token-${next}`}});
    };
    const join = (userId, stillVerified = async () => true) => provisionLynkRtc({
      baseUrl:"https://synthetic.invalid", apiKey:"unused-fixture", request, roomId:key,
      userId, rpc, maxParticipants:5, stillVerified, wait: () => new Promise(resolve => setTimeout(resolve,5)),
    });
    assert.deepEqual(await join("listener"),{ok:false,reason:"forbidden"});
    assert.equal(calls.length,0);
    const results = await Promise.all([join("owner"), join("guest"), join("guest2")]);
    assert.ok(results.every(result => result.ok && result.roomId === providerRoom));
    assert.equal(new Set(results.map(result => result.peerId)).size,3);
    assert.equal(calls.filter(([method, url]) => method==="POST" && url==="/room").length,1);
    assert.ok(results.every(result => result.peerId.length > 128), "provider-shaped peer IDs reach every authorized member");
    for (const invalid of ["a/b","leading space","trailing\n","abc%2fadmin","x".repeat(513)]) {
      const requestCount = calls.length;
      assert.equal(await revokeLynkRtcPeer({baseUrl:"https://synthetic.invalid",apiKey:"fixture",request},providerRoom,invalid),false);
      assert.equal(await closeLynkRtcRoom({baseUrl:"https://synthetic.invalid",apiKey:"fixture",request},invalid),false);
      assert.equal(calls.length,requestCount,"invalid paths never reach the provider");
    }
    failPeer = true;
    assert.equal((await join("guest")).reason,"media_unavailable");
    failPeer = false;
    assert.equal(calls.filter(([method, url]) => method==="DELETE" && url===`/room/${providerRoom}`).length,0);
    assert.equal((await join("guest")).roomId,providerRoom);
    assert.equal((await join("guest",async () => false)).reason,"forbidden");
    assert.deepEqual(calls.at(-1),["DELETE",`/room/${providerRoom}/peer/${providerPeer(next)}`]);
    const moderated = await join("guest2",async () => {
      await pg.exec("update video_room_members set status='kicked' where user_id='guest2'");
      return true;
    });
    assert.equal(moderated.reason,"forbidden");
    await assert.rejects(pg.exec("update video_room_members set status='active' where user_id='guest2'"));
    await pg.exec("insert into bans values (1,'guest')");
    assert.equal((await join("guest")).reason,"forbidden");

    const ownership = {p_room_uuid:key,p_user_id:"owner",p_lease_id:lease};
    assert.equal((await rpc("claim_lynk_rtc_media",ownership)).data.ok,true);
    await pg.exec("update lynk_rtc_media_leases set expires_at=clock_timestamp()-interval '1 sec'");
    const renewed = {...ownership,p_lease_id:oldKey};
    assert.equal((await rpc("claim_lynk_rtc_media", renewed)).data.ok,true);
    await rpc("release_lynk_rtc_media",ownership);
    assert.equal((await rpc("commit_lynk_rtc_peer", {...ownership,p_fishjam_room_id:providerRoom,p_peer_id:"stale-peer"})).data,null);
    assert.equal((await rpc("commit_lynk_rtc_peer", {...renewed,p_fishjam_room_id:providerRoom,p_peer_id:"final-peer"})).data,"host");
    await pg.query("insert into events values ($1)",[key]);
    assert.equal((await rpc("claim_lynk_rtc_media",ownership)).data.reason,"forbidden");
    await pg.exec("reset role; set role authenticated; set fixture.viewer='guest'");
    const roster = (await pg.query("select * from lynk_room_roster(1)")).rows;
    assert.equal(roster.find(x => x.user_id==="owner").rtc_peer_id,"final-peer");
    assert.equal(roster.find(x => x.user_id==="guest2").rtc_peer_id,null);
    assert.equal(roster.find(x => x.user_id==="listener").rtc_peer_id,null);
    await assert.rejects(pg.query("select user_id from video_room_members"));
    await assert.rejects(pg.query("select claim_lynk_rtc_media($1,'owner',$2)",[key,lease]));
    await pg.exec("set fixture.viewer='owner'");
    assert.equal((await pg.query("select user_id from lynk_room_roster(1,2)")).rows[0].user_id,"member:2");
    await pg.exec("set fixture.viewer='outsider'");
    assert.equal((await pg.query("select * from lynk_room_roster(1)")).rows.length,0);
    await pg.exec(`
      reset role;
      alter table video_rooms add column created_by text default 'owner',add column ended_at timestamptz,
        add column participant_count int default 2;
      create table video_room_events (room_id int,type text,actor_id text,payload jsonb);
      grant insert on video_room_events to service_role;
    `);
    await pg.exec(readFileSync(new URL("../../migrations/20261208212218_lynk_rtc_provider_expiry.sql", import.meta.url), "utf8"));
    assert.equal((await pg.query("select * from claim_lynk_rtc_provider_cleanup()")).rows.length,0);
    const revoked = (await pg.query("select * from claim_lynk_rtc_peer_cleanup()")).rows;
    assert.deepEqual(revoked.map(x=>x.member_id),[2,3]);
    assert.ok(revoked.every(x=>x.provider_room_id===providerRoom));
    assert.equal((await pg.query("select * from claim_lynk_rtc_peer_cleanup()")).rows.length,0);
    await pg.exec("update video_room_members set rtc_revoke_attempt_at=now()-interval '1 minute' where id=3");
    assert.deepEqual((await pg.query("select * from claim_lynk_rtc_peer_cleanup()")).rows.map(x=>x.member_id),[3]);
    await pg.exec("update video_room_members set rtc_revoked_at=now() where id=3");
    assert.equal((await pg.query("select * from claim_lynk_rtc_peer_cleanup()")).rows.length,0);
    await pg.exec("update video_rooms set ends_at=now()-interval '1 minute'");
    const cleanup = (await pg.query("select * from claim_lynk_rtc_provider_cleanup()")).rows;
    assert.equal(await closeLynkRtcRoom({baseUrl:"https://synthetic.invalid",apiKey:"fixture",request},providerRoom),true);
    assert.deepEqual(calls.at(-1),["DELETE",`/room/${providerRoom}`]);
    assert.deepEqual(cleanup,[{room_id:1,provider_room_id:providerRoom}]);
    assert.equal((await pg.query("select status from video_rooms where id=2")).rows[0].status,"open");
    assert.equal((await pg.query("select status from video_rooms where id=1")).rows[0].status,"ended");
    assert.equal((await pg.query("select payload from video_room_events")).rows[0].payload.reason,"session_expired");
    assert.equal((await pg.query("select * from claim_lynk_rtc_provider_cleanup()")).rows.length,0);
    await pg.exec("update video_rooms set rtc_close_attempt_at=now()-interval '1 minute' where id=1");
    assert.deepEqual((await pg.query("select * from claim_lynk_rtc_provider_cleanup()")).rows,cleanup);
    await pg.exec("update video_rooms set rtc_closed_at=now() where id=1");
    assert.equal((await pg.query("select * from claim_lynk_rtc_provider_cleanup()")).rows.length,0);
    await pg.exec("set role authenticated");
    await assert.rejects(pg.query("select * from claim_lynk_rtc_provider_cleanup()"));
  } finally {
    await pg.close();
  }
});

test("Postgres every Lynk kind takes the conference, calls cannot, MoQ rooms keep MoQ, event rooms get media", {
  skip: !process.env.LYNK_PGLITE_MODULE && "Set LYNK_PGLITE_MODULE to the installed @electric-sql/pglite entrypoint",
}, async () => {
  const { PGlite } = await import(process.env.LYNK_PGLITE_MODULE);
  const pg = new PGlite();
  try {
    await pg.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
      create table video_rooms (id int primary key, uuid uuid, room_kind text, has_video boolean,
        is_public boolean, app_only boolean, status text, ends_at timestamptz, fishjam_room_id text);
      create table video_room_members (id int primary key,room_id int, user_id text,role text,
        status text,hand_raised boolean,joined_at timestamptz,left_at timestamptz,is_anonymous boolean,anon_label text);
      create table events (lynk_room_id uuid);
      create function public.is_user_banned_from_room(p_user text,p_room int) returns boolean language sql as $$select false$$;
      create function public.viewer_in_lynk_room(p_room int) returns boolean language sql as $$select false$$;
      create function public.viewer_hosts_lynk_room(p_room int) returns boolean language sql as $$select false$$;
      create function public.lynk_room_roster(int,int) returns int language sql as $$select 0$$;
      grant all on all tables in schema public to service_role;
      insert into video_rooms values (2,'${oldKey}','lynk',true,false,false,'open',null,'legacy-room');
    `);
    for (const sql of [migration, publicMigration, idWidth, everyRoomMigration]) await pg.exec(sql);
    // [room_kind, has_video, is_public, app_only]: audio-only, app-only, public, private and event rooms.
    const kinds = [["lynk",false,true,false],["lynk",true,false,true],["lynk",false,false,true],["lynk",true,true,false]];
    for (const [i, [kind, video, isPublic, appOnly]] of kinds.entries()) {
      await pg.query("insert into video_rooms values ($1,gen_random_uuid(),$2,$3,$4,$5,'open',null,null,'fishjam-webrtc')",
        [10 + i, kind, video, isPublic, appOnly]);
    }
    await assert.rejects(pg.query("insert into video_rooms values (20,gen_random_uuid(),'call',true,false,false,'open',null,null,'fishjam-webrtc')"));
    assert.equal((await pg.query("select media_transport from video_rooms where id=2")).rows[0].media_transport, "moq");
    await assert.rejects(pg.query("update video_rooms set media_transport='fishjam-webrtc' where id=2"));
    await assert.rejects(pg.query("update video_rooms set media_transport='moq' where id=10"));
    // A room an event links to now issues media to its admitted members.
    await pg.query("insert into video_rooms values (1,$1,'lynk',true,false,false,'open',null,null,'fishjam-webrtc')", [key]);
    await pg.query("insert into events values ($1)", [key]);
    await pg.exec(`insert into video_room_members values
      (1,1,'owner','host','active',false,now(),null,false,null),
      (2,1,'listener','listener','active',false,now(),null,false,null)`);
    await pg.exec("set role service_role");
    const claim = async (user) => (await pg.query("select public.claim_lynk_rtc_media($1,$2,$3) as r", [key, user, lease])).rows[0].r;
    assert.equal((await claim("owner")).ok, true);
    await pg.query("select public.release_lynk_rtc_media($1,'owner',$2)", [key, lease]);
    assert.equal((await claim("listener")).reason, "forbidden", "a role that does not publish still gets no media");
    assert.equal((await claim("stranger")).reason, "forbidden");
    await pg.exec("reset role");
    await pg.exec("update video_rooms set status='ended' where id=1; set role service_role");
    assert.equal((await claim("owner")).reason, "forbidden", "an ended event room issues nothing");
  } finally {
    await pg.close();
  }
});
