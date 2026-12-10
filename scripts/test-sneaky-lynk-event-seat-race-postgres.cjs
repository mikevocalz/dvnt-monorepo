#!/usr/bin/env node
// Two-session races on the Sneaky Lynk event inventory lock, against a real
// disposable PostgreSQL (PGlite has one session). Synthetic rows only.
//   LYNK_CHECKOUT_TEST_SOCKET=/path/to/socket/dir node scripts/test-sneaky-lynk-event-seat-race-postgres.cjs
// Each case holds one transaction open after its write and starts the rival
// in a second psql session, then checks the rival waited and saw the commit.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFile, execFileSync } = require('node:child_process');
const { setTimeout: pause } = require('node:timers/promises');
const { promisify } = require('node:util');
const { migration, MIGRATIONS, WS5, SCHEMA } = require('./sneaky-lynk-event-schema.cjs');

const runFile = promisify(execFile);
const socket = process.env.LYNK_CHECKOUT_TEST_SOCKET;
assert.ok(socket?.startsWith('/'), 'provide a disposable local PostgreSQL socket');
const psql = process.env.LYNK_CHECKOUT_TEST_PSQL ?? 'psql';
const db = 'lynk_event_seat_race_' + randomUUID().replaceAll('-', '');
const args = (name) => ['-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-d', name];
const query = (name, sql) => execFileSync(psql, [...args(name), '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (sql) => query(db, sql);
const load = (sql) => execFileSync(psql, args(db), { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
// A second session. Resolves with stdout, or with the error text on failure.
const worker = (sql) => runFile(psql, [...args(db), '-c', sql])
  .then(({ stdout }) => ({ ok: true, out: stdout.trim() }))
  .catch((error) => ({ ok: false, out: String(error.stderr) }));

async function waitForLock(key) {
  for (let i = 0; i < 50; i++) {
    if (run(`SELECT pg_try_advisory_lock(${key})`) === 'f') return;
    await pause(20);
  }
  assert.fail('expected the first transaction to take its marker lock');
}
// The rival must be blocked (not finished) while the first session is open.
async function assertBlocked(promise) {
  const settled = await Promise.race([promise.then(() => 'done'), pause(400).then(() => 'waiting')]);
  assert.equal(settled, 'waiting', 'the rival session must wait for the event inventory lock');
}

function event({ total, sold = 0, convert = true }) {
  const room = run(`INSERT INTO video_rooms DEFAULT VALUES RETURNING id || ',' || uuid`).split(',');
  const id = run(`INSERT INTO events(start_date) VALUES (now() + interval '1 hour') RETURNING id`);
  const tier = run(`INSERT INTO ticket_types(event_id,quantity_total,quantity_sold) VALUES (${id},${total},${sold}) RETURNING id`);
  if (sold) run(`INSERT INTO tickets(event_id,ticket_type_id,user_id,purchase_amount_cents) SELECT ${id},'${tier}','buyer-'||g,1500 FROM generate_series(1,${sold}) g`);
  if (convert) run(`UPDATE events SET location_type='virtual', lynk_room_id='${room[1]}' WHERE id=${id}`);
  return { id, room: room[0], uuid: room[1], tier };
}
const convertSql = (e) => `UPDATE events SET location_type='virtual', lynk_room_id='${e.uuid}' WHERE id=${e.id};`;

async function main() {
  query('postgres', 'CREATE DATABASE ' + db);
  try {
    load(SCHEMA);
    for (const name of MIGRATIONS) load(migration(name));
    load(migration(WS5));
    run(`INSERT INTO organizer_accounts VALUES ('owner','acct_fixture',true)`);

    // 1. Conversion first, tier second: the tier waits, then sees a Sneaky
    //    Lynk event and is refused (40 + 10 > 49).
    const a = event({ total: 40, convert: false });
    const conversion = worker(`BEGIN; ${convertSql(a)} SELECT pg_advisory_xact_lock(715001); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(715001);
    const tier = worker(`INSERT INTO ticket_types(event_id,quantity_total) VALUES (${a.id},10);`);
    await assertBlocked(tier);
    assert.equal((await conversion).ok, true);
    const tierResult = await tier;
    assert.equal(tierResult.ok, false);
    assert.match(tierResult.out, /up to 49 guests; issued and available tickets add up to 50/);

    // 2. Tier first, conversion second: the conversion waits, then counts the
    //    committed tier and is refused.
    const b = event({ total: 40, convert: false });
    const tierFirst = worker(`BEGIN; INSERT INTO ticket_types(event_id,quantity_total) VALUES (${b.id},10); SELECT pg_advisory_xact_lock(715002); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(715002);
    const lateConversion = worker(convertSql(b));
    await assertBlocked(lateConversion);
    assert.equal((await tierFirst).ok, true);
    const lateResult = await lateConversion;
    assert.equal(lateResult.ok, false);
    assert.match(lateResult.out, /tickets add up to 50/);
    assert.equal(run(`SELECT location_type FROM events WHERE id=${b.id}`), 'physical');

    // 3. Co-host named first, tier raise second: the raise waits, then meets
    //    the 48 cap.
    const c = event({ total: 48, sold: 30 });
    run(`INSERT INTO event_co_organizers(event_id,user_id,role) VALUES (${c.id},'staff','admin')`);
    const naming = worker(`BEGIN; UPDATE event_co_organizers SET accepted=true WHERE event_id=${c.id}; SELECT pg_advisory_xact_lock(715003); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(715003);
    const raise = worker(`UPDATE ticket_types SET quantity_total=49 WHERE id='${c.tier}';`);
    await assertBlocked(raise);
    assert.equal((await naming).ok, true);
    const raiseResult = await raise;
    assert.equal(raiseResult.ok, false);
    assert.match(raiseResult.out, /up to 48 guests/);

    // 4. Tier raise first, co-host second: naming waits for the tier row,
    //    then trims the committed 49 back to 48.
    const d = event({ total: 48, sold: 30 });
    run(`INSERT INTO event_co_organizers(event_id,user_id,role) VALUES (${d.id},'staff','editor')`);
    const raiseFirst = worker(`BEGIN; UPDATE ticket_types SET quantity_total=49 WHERE id='${d.tier}'; SELECT pg_advisory_xact_lock(715004); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(715004);
    const lateNaming = worker(`UPDATE event_co_organizers SET accepted=true WHERE event_id=${d.id};`);
    await assertBlocked(lateNaming);
    assert.equal((await raiseFirst).ok, true);
    assert.equal((await lateNaming).ok, true);
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${d.tier}'`), '48');
    assert.equal(run(`SELECT host_seats FROM lynk_room_seats(${d.room})`), '2');

    // 5. Two co-host namings at 48 sold: both may proceed (one seat, already
    //    held by the first), and inventory never exceeds 48.
    const f = event({ total: 49, sold: 48 });
    run(`INSERT INTO event_co_organizers(event_id,user_id,role) VALUES (${f.id},'one','admin'),(${f.id},'two','admin')`);
    const [one, two] = await Promise.all([
      worker(`UPDATE event_co_organizers SET accepted=true WHERE event_id=${f.id} AND user_id='one';`),
      worker(`UPDATE event_co_organizers SET accepted=true WHERE event_id=${f.id} AND user_id='two';`),
    ]);
    assert.equal(one.ok && two.ok, true, one.out + two.out);
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${f.tier}'`), '48');
    console.log('PASS: conversion and tier races in both orders, co-host naming against tier raises in both orders, concurrent namings.');
  } finally {
    query('postgres', 'DROP DATABASE ' + db);
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
