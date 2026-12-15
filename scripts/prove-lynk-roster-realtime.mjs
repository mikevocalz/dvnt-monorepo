#!/usr/bin/env node
/**
 * Proves a Sneaky Lynk roster insert and a chat message reach subscribers over
 * Supabase Realtime, and only the ones the video_room_members and
 * room_comments SELECT policies admit: the host and an active member, not a
 * kicked, banned or departed member or an outsider.
 *
 * Runs against an isolated Supabase branch, never production. It seeds one
 * room through Postgres, subscribes six identities to postgres_changes on
 * video_room_members and room_comments, inserts a member row and that
 * member's first message, and reports who received each.
 *
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET, POSTGRES_URL_NON_POOLING
 *     (`supabase branches get <branch> -o env`)
 *   node scripts/prove-lynk-roster-realtime.mjs
 *
 * Needs `pg` on NODE_PATH or in the workspace. Exits 1 when any expectation fails.
 */
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";

const require = createRequire(import.meta.url);
const { Client } = require("pg");
const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
const url = env("SUPABASE_URL");
if (/npfjanxturvmjyevoyfo/.test(url)) throw new Error("Refusing to run against the production project");

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, role: "authenticated", aud: "authenticated", iat: now, exp: now + 600 })}`;
  return `${body}.${createHmac("sha256", env("SUPABASE_JWT_SECRET")).update(body).digest("base64url")}`;
}

const run = randomUUID().slice(0, 8);
const ids = { host: `host-${run}`, member: `member-${run}`, kicked: `kicked-${run}`, banned: `banned-${run}`, left: `left-${run}`, outsider: `outsider-${run}`, joiner: `joiner-${run}` };
const expected = { host: true, member: true, kicked: false, banned: false, left: false, outsider: false };

const db = new Client({ connectionString: env("POSTGRES_URL_NON_POOLING"), ssl: { rejectUnauthorized: false } });
await db.connect();
const room = (await db.query(
  "insert into public.video_rooms (created_by, title, room_kind, media_transport, has_video, is_public, status) values ($1, 'Roster realtime proof', 'lynk', 'fishjam-webrtc', true, false, 'open') returning id, uuid::text",
  [ids.host],
)).rows[0];
await db.query(
  "insert into public.video_room_members (room_id, user_id, role, status) values ($1,$2,'host','active'),($1,$3,'participant','active'),($1,$4,'participant','kicked'),($1,$5,'participant','banned'),($1,$6,'participant','left')",
  [room.id, ids.host, ids.member, ids.kicked, ids.banned, ids.left],
);
await db.query("insert into public.video_room_bans (room_id, user_id, banned_by, reason) values ($1,$2,$3,'realtime proof')", [room.id, ids.banned, ids.host]);

const received = {};
const clients = [];
for (const who of Object.keys(expected)) {
  received[who] = { members: [], chat: [] };
  const client = createClient(url, env("SUPABASE_ANON_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  await client.realtime.setAuth(jwt(ids[who]));
  const channel = client.channel(`roster-proof-${who}-${run}`).on(
    "postgres_changes",
    { event: "INSERT", schema: "public", table: "video_room_members", filter: `room_id=eq.${room.id}` },
    (payload) => received[who].members.push(payload.new),
  ).on(
    "postgres_changes",
    { event: "INSERT", schema: "public", table: "room_comments", filter: `room_id=eq.${room.uuid}` },
    (payload) => received[who].chat.push(payload.new),
  );
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${who} did not subscribe`)), 15_000);
    channel.subscribe((status, error) => {
      if (status === "SUBSCRIBED") { clearTimeout(timer); resolve(); }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") { clearTimeout(timer); reject(error ?? new Error(`${who}: ${status}`)); }
    });
  });
  clients.push(client);
}
// postgres_changes subscriptions register asynchronously after SUBSCRIBED.
await new Promise((resolve) => setTimeout(resolve, 3_000));

const inserted = Date.now();
const joinerRow = (await db.query(
  "insert into public.video_room_members (room_id, user_id, role, status) values ($1,$2,'participant','active') returning id",
  [room.id, ids.joiner],
)).rows[0].id;
const commentRow = (await db.query(
  "insert into public.room_comments (room_id, author_id, body) values ($1,$2,'realtime proof') returning id",
  [room.uuid, ids.joiner],
)).rows[0].id;
const deadline = Date.now() + 10_000;
const delivered = () => ["host", "member"].every((who) => received[who].members.length && received[who].chat.length);
while (Date.now() < deadline && !delivered()) await new Promise((r) => setTimeout(r, 100));
const latency = Date.now() - inserted;
await new Promise((resolve) => setTimeout(resolve, 2_000));

let ok = true;
console.log(`room ${room.id}, inserted member row ${joinerRow} and message ${commentRow}`);
for (const [who, shouldReceive] of Object.entries(expected)) {
  const { members, chat } = received[who];
  const row = members.find((candidate) => candidate.id === joinerRow);
  const message = chat.find((candidate) => String(candidate.id) === String(commentRow));
  const leaked = members.some((r) => "user_id" in r) || chat.some((r) => "author_id" in r);
  const pass = !!row === shouldReceive && !!message === shouldReceive && !leaked;
  ok &&= pass;
  console.log(`${pass ? "PASS" : "FAIL"} ${who.padEnd(8)} expected ${shouldReceive ? "both inserts" : "nothing"}, received ${members.length} roster and ${chat.length} chat event(s)${row ? `, row ${row.id} status=${row.status}` : ""}${leaked ? ", PAYLOAD CARRIED AN AUTH ID" : ""}`);
}
console.log(`first delivery within ${latency} ms of the insert`);

for (const client of clients) await client.removeAllChannels();
await db.query("delete from public.room_comments where room_id = $1", [room.uuid]);
await db.query("delete from public.video_rooms where id = $1", [room.id]);
await db.end();
process.exit(ok ? 0 : 1);
