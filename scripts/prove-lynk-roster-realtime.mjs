#!/usr/bin/env node
/**
 * Proves a Sneaky Lynk roster insert reaches subscribers over Supabase Realtime,
 * and only the ones the video_room_members SELECT policy admits.
 *
 * Runs against an isolated Supabase branch, never production. It seeds one
 * room through Postgres, subscribes four identities to postgres_changes on
 * video_room_members, inserts a member row, and reports who received it.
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
const ids = { host: `host-${run}`, member: `member-${run}`, kicked: `kicked-${run}`, outsider: `outsider-${run}`, joiner: `joiner-${run}` };
const expected = { host: true, member: true, kicked: false, outsider: false };

const db = new Client({ connectionString: env("POSTGRES_URL_NON_POOLING"), ssl: { rejectUnauthorized: false } });
await db.connect();
const room = (await db.query(
  "insert into public.video_rooms (created_by, title, room_kind, media_transport, is_public, status) values ($1, 'Roster realtime proof', 'lynk', 'fishjam-webrtc', true, 'open') returning id",
  [ids.host],
)).rows[0].id;
await db.query(
  "insert into public.video_room_members (room_id, user_id, role, status) values ($1,$2,'host','active'),($1,$3,'participant','active'),($1,$4,'participant','kicked')",
  [room, ids.host, ids.member, ids.kicked],
);

const received = {};
const clients = [];
for (const who of Object.keys(expected)) {
  received[who] = [];
  const client = createClient(url, env("SUPABASE_ANON_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  await client.realtime.setAuth(jwt(ids[who]));
  const channel = client.channel(`roster-proof-${who}-${run}`).on(
    "postgres_changes",
    { event: "INSERT", schema: "public", table: "video_room_members", filter: `room_id=eq.${room}` },
    (payload) => received[who].push(payload.new),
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
  [room, ids.joiner],
)).rows[0].id;
const deadline = Date.now() + 10_000;
while (Date.now() < deadline && (!received.host.length || !received.member.length)) await new Promise((r) => setTimeout(r, 100));
const latency = Date.now() - inserted;
await new Promise((resolve) => setTimeout(resolve, 2_000));

let ok = true;
console.log(`room ${room}, inserted member row ${joinerRow}`);
for (const [who, shouldReceive] of Object.entries(expected)) {
  const rows = received[who];
  const row = rows.find((candidate) => candidate.id === joinerRow);
  const got = !!row;
  const leaked = rows.some((row) => "user_id" in row);
  const pass = got === shouldReceive && !leaked;
  ok &&= pass;
  console.log(`${pass ? "PASS" : "FAIL"} ${who.padEnd(8)} expected ${shouldReceive ? "the insert" : "nothing"}, received ${rows.length} event(s)${row ? `, row ${row.id} role=${row.role} status=${row.status}` : ""}${leaked ? ", PAYLOAD CARRIED user_id" : ""}`);
}
console.log(`first delivery within ${latency} ms of the insert`);

for (const client of clients) await client.removeAllChannels();
await db.query("delete from public.video_rooms where id = $1", [room]);
await db.end();
process.exit(ok ? 0 : 1);
