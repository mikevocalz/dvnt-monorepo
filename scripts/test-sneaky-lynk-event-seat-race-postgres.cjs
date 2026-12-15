#!/usr/bin/env node
// Two-session races on the Sneaky Lynk event inventory lock, against a real
// disposable PostgreSQL (PGlite has one session). Synthetic rows only.
//   LYNK_CHECKOUT_TEST_SOCKET=/path/to/socket/dir node scripts/test-sneaky-lynk-event-seat-race-postgres.cjs
// or, on an empty disposable Supabase branch (never production; the schema is
// created in its public schema and left there):
//   LYNK_SEAT_RACE_PG_URL=<branch POSTGRES_URL_NON_POOLING> node scripts/test-sneaky-lynk-event-seat-race-postgres.cjs
// LYNK_SEAT_FOLLOWUPS_BASELINE=1 leaves out 20261215001000 to show case 6 fail.
// Each case holds one transaction open after its write and starts the rival
// in a second psql session, then checks the rival waited and saw the commit.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFile, execFileSync } = require('node:child_process');
const { setTimeout: pause } = require('node:timers/promises');
const { promisify } = require('node:util');
const { migration, MIGRATIONS, SCHEMA } = require('./sneaky-lynk-event-schema.cjs');

const runFile = promisify(execFile);
// How long a holding session keeps its transaction open. A remote branch
// needs longer for the rival's connection to arrive; case 8 stays under the
// reconciliation's 2 s lock timeout.
const HOLD = process.env.LYNK_SEAT_RACE_PG_URL ? 3 : 1;
const HOLD_UNDER_LOCK_TIMEOUT = process.env.LYNK_SEAT_RACE_PG_URL ? 1.8 : 1;
const socket = process.env.LYNK_CHECKOUT_TEST_SOCKET;
const branchUrl = process.env.LYNK_SEAT_RACE_PG_URL;
assert.ok(branchUrl || socket?.startsWith('/'), 'provide a disposable local PostgreSQL socket or a Supabase branch URL');
assert.ok(!branchUrl || !/npfjanxturvmjyevoyfo/.test(branchUrl), 'never the production project');
const psql = process.env.LYNK_CHECKOUT_TEST_PSQL ?? 'psql';
const db = branchUrl ?? 'lynk_event_seat_race_' + randomUUID().replaceAll('-', '');
const args = (name) => ['-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1', ...(branchUrl ? ['-d', name] : ['-h', socket, '-d', name])];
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
  if (!branchUrl) query('postgres', 'CREATE DATABASE ' + db);
  try {
    load(SCHEMA);
    for (const name of MIGRATIONS) load(migration(name));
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

    // 6. Tier raise in flight while the paid room is sized. The sizer must
    //    wait for the tier row and size from the committed raise; before
    //    20261215001000 it read 20 tickets, the raise committed, and the
    //    room kept 21 seats until the next start or sweep.
    const g = event({ total: 20, sold: 5 });
    run(`SELECT apply_paid_event_lynk_limits(${g.id})`);
    assert.equal(run(`SELECT max_participants FROM video_rooms WHERE id=${g.room}`), '21');
    const raiseInFlight = worker(`BEGIN; UPDATE ticket_types SET quantity_total=30 WHERE id='${g.tier}'; SELECT pg_advisory_xact_lock(715006); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(715006);
    const sizer = worker(`SELECT apply_paid_event_lynk_limits(${g.id});`);
    assert.equal((await raiseInFlight).ok, true);
    const sized = await sizer;
    assert.equal(run(`SELECT max_participants FROM video_rooms WHERE id=${g.room}`), '31',
      'the room is sized from the committed raise, not the read before it');
    assert.equal(sized.ok, true, sized.out);
    assert.equal(sized.out, '31', 'the sizer returns the size of the committed inventory');

    // 7. The sizer first, then a tier raise: the raise waits for the sizer's
    //    transaction (room, tier rows, event lock) and is checked after it.
    const k = event({ total: 20, sold: 5 });
    const sizerFirst = worker(`BEGIN; SELECT apply_paid_event_lynk_limits(${k.id}); SELECT pg_advisory_xact_lock(715007); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(715007);
    const lateRaise = worker(`UPDATE ticket_types SET quantity_total=25 WHERE id='${k.tier}';`);
    await assertBlocked(lateRaise);
    assert.equal((await sizerFirst).ok, true);
    assert.equal((await lateRaise).ok, true);
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${k.tier}'`), '25');

    // 8. Lowering the cap to 12 while a checkout holds a tier row: the
    //    reconciliation does not wait for it. The held event is reported
    //    busy, the oversold one is reported over, nothing is cancelled, and
    //    a later call fits the busy event. Back to 50 afterwards.
    const roomy = event({ total: 40, sold: 5 });
    const oversold = event({ total: 30, sold: 20 });
    const ticketsBefore = run('SELECT count(*) FROM tickets');
    const checkout = worker(`BEGIN; SELECT 1 FROM ticket_types WHERE id='${roomy.tier}' FOR UPDATE; SELECT pg_advisory_xact_lock(715008); SELECT pg_sleep(${HOLD_UNDER_LOCK_TIMEOUT}); COMMIT;`);
    await waitForLock(715008);
    const lowered = await worker('UPDATE lynk_room_config SET seat_cap = 12;');
    assert.equal(lowered.ok, true, lowered.out);
    assert.equal(run('SELECT lynk_room_seat_cap()'), '12');
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${oversold.tier}'`), '20');
    assert.equal(run(`SELECT string_agg(event_id || ':' || guest_seats || ':' || sold_or_held || ':' || status, ',' ORDER BY event_id) FROM lynk_event_seat_overage WHERE event_id IN (${roomy.id},${oversold.id})`),
      `${roomy.id}:11:5:busy,${oversold.id}:11:20:over`);
    assert.equal((await checkout).ok, true);
    assert.equal(run(`SELECT trimmed FROM reconcile_lynk_event_seats() WHERE event_id=${roomy.id}`), '29');
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${roomy.tier}'`), '11');
    assert.equal(run(`SELECT string_agg(event_id || ':' || status, ',') FROM lynk_event_seat_overage WHERE event_id IN (${roomy.id},${oversold.id})`),
      `${oversold.id}:over`);
    assert.equal(run('SELECT count(*) FROM tickets'), ticketsBefore, 'no ticket was cancelled');
    assert.equal(run(`SELECT count(*) FROM tickets WHERE status <> 'active'`), '0');
    assert.equal(run(`SELECT updated_at > now() - interval '1 minute' FROM lynk_room_config`), 't');
    run('UPDATE lynk_room_config SET seat_cap = 50');

    // 9. A tier raise in flight when the cap is lowered: the cap change waits
    //    for the raise to commit, then reconciles the raised inventory. Before
    //    the tier triggers held the cap row, the reconciliation read 10
    //    tickets, skipped the event, and the raise to 30 landed after it.
    const m = event({ total: 10 });
    const raiseFirst9 = worker(`BEGIN; UPDATE ticket_types SET quantity_total=30 WHERE id='${m.tier}'; SELECT pg_advisory_xact_lock(715009); SELECT pg_sleep(${HOLD}); COMMIT;`);
    await waitForLock(715009);
    const lower9 = worker('UPDATE lynk_room_config SET seat_cap = 12;');
    await assertBlocked(lower9);
    assert.equal((await raiseFirst9).ok, true);
    assert.equal((await lower9).ok, true);
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${m.tier}'`), '11',
      'the raise committed before the cap change and was trimmed to the new seats');

    // 10. The cap is lowered first and its transaction stays open: a raise
    //     waits for it, then is checked against the new cap and refused.
    run('UPDATE lynk_room_config SET seat_cap = 50');
    const n = event({ total: 10 });
    const lower10 = worker(`BEGIN; UPDATE lynk_room_config SET seat_cap = 12; SELECT pg_advisory_xact_lock(715010); SELECT pg_sleep(${HOLD}); COMMIT;`);
    await waitForLock(715010);
    const raise10 = worker(`UPDATE ticket_types SET quantity_total=30 WHERE id='${n.tier}';`);
    await assertBlocked(raise10);
    assert.equal((await lower10).ok, true);
    const raised10 = await raise10;
    assert.equal(raised10.ok, false);
    assert.match(raised10.out, /up to 11 guests/);
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${n.tier}'`), '10');
    run('UPDATE lynk_room_config SET seat_cap = 50');

    // 11. A sale-side writer holds an event's tier row and inventory lock,
    //     then raises the tier while a cap-lowering transaction is open. The
    //     reconciliation must skip the event (busy) instead of waiting for
    //     that row: waiting closed a lock cycle (the raise waits for the cap
    //     row), and deadlock detection failed the writer with 40P01.
    const p = event({ total: 30 });
    const writer = worker(`BEGIN; UPDATE ticket_types SET quantity_total=quantity_total WHERE id='${p.tier}'; SELECT pg_advisory_xact_lock(715011); SELECT pg_sleep(${HOLD}); UPDATE ticket_types SET quantity_total=31 WHERE id='${p.tier}'; COMMIT;`);
    await waitForLock(715011);
    const capChange = worker(`BEGIN; ALTER TABLE lynk_room_config DISABLE TRIGGER lynk_room_config_cap_changed; UPDATE lynk_room_config SET seat_cap = 12; SELECT 'R:' || event_id || ':' || coalesce(trim_error, 'ok') FROM reconcile_lynk_event_seats() WHERE event_id = ${p.id}; ALTER TABLE lynk_room_config ENABLE TRIGGER lynk_room_config_cap_changed; SELECT pg_sleep(${HOLD + 1}); COMMIT;`);
    const [writerResult, capResult] = await Promise.all([writer, capChange]);
    assert.doesNotMatch(writerResult.out, /deadlock|40P01/, 'the writer never meets a deadlock');
    assert.equal(capResult.ok, true, capResult.out);
    assert.match(capResult.out, new RegExp(`R:${p.id}:busy`), 'the reconciliation skips the held event instead of waiting');
    assert.equal(writerResult.ok, false, 'the raise is checked against the new cap once the change commits');
    assert.match(writerResult.out, /up to 11 guests/);
    assert.equal(run(`SELECT status FROM lynk_event_seat_overage WHERE event_id=${p.id}`), 'busy');
    // A later call fits the busy event and clears it from the report.
    assert.equal(run(`SELECT trimmed FROM reconcile_lynk_event_seats() WHERE event_id=${p.id}`), '19');
    assert.equal(run(`SELECT quantity_total FROM ticket_types WHERE id='${p.tier}'`), '11');
    assert.equal(run(`SELECT count(*) FROM lynk_event_seat_overage WHERE event_id=${p.id}`), '0');
    run('UPDATE lynk_room_config SET seat_cap = 50');
    console.log('PASS: conversion and tier races in both orders, co-host naming against tier raises in both orders, concurrent namings, paid room sizing against tier raises in both orders, cap lowered to 12 under a held tier row, tier raises against a cap change in both orders, a held event skipped (busy) instead of a deadlock.');
  } finally {
    if (!branchUrl) query('postgres', 'DROP DATABASE ' + db);
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
