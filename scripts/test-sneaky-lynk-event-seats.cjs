// Sneaky Lynk event matrix (lane WS-5) against the real migrations in
// isolated PostgreSQL-WASM. Synthetic rows only; never points at a live DB.
//   NODE_PATH=<directory with @electric-sql/pglite> node --test scripts/test-sneaky-lynk-event-seats.cjs
// LYNK_EVENT_SEATS_BASELINE=1 runs the same cases without the WS-5 migration,
// to show which ones the 2026-12-07 rules fail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');

const { migration, WS5, SEAT_CAP, FOLLOWUPS, SKIP_LOCKED, SKIP_LOCKED_BASELINE, BASELINE, FOLLOWUPS_BASELINE, MIGRATIONS, NEVER_STARTED, SHORT_SESSION, SCHEMA } = require('./sneaky-lynk-event-schema.cjs');

async function fixture() {
  const db = new PGlite();
  await db.exec(SCHEMA);
  for (const name of MIGRATIONS) await db.exec(migration(name));
  // Re-applying the WS-5, seat cap and follow-up migrations, in order, must be harmless.
  if (!BASELINE) {
    // 20261215030000 adds a column to lynk_event_seat_overage; replaying the
    // older file over it needs the view gone first, as a fresh database has.
    await db.exec('DROP VIEW IF EXISTS public.lynk_event_seat_overage');
    for (const name of [WS5, SEAT_CAP, ...(FOLLOWUPS_BASELINE ? [] : [FOLLOWUPS]),
      ...(FOLLOWUPS_BASELINE || SKIP_LOCKED_BASELINE ? [] : [SKIP_LOCKED])]) await db.exec(migration(name));
  }
  const q = (sql, args) => db.query(sql, args);
  const one = async (sql, args) => (await q(sql, args)).rows[0];
  const val = async (sql, args) => Object.values(await one(sql, args))[0];
  const h = {
    db, q, one, val,
    // A ticketed Sneaky Lynk event with one paid tier of `total` and `sold`
    // issued tickets, organizer able to charge, owner seated as host.
    async event({ total = 49, sold = 0, start = "now() + interval '1 hour'", paid = true } = {}) {
      const room = await one(`INSERT INTO video_rooms DEFAULT VALUES RETURNING id, uuid`);
      await q(`INSERT INTO video_room_members(room_id,user_id,role,status) VALUES ($1,'owner','host','left')`, [room.id]);
      const ev = await one(`INSERT INTO events(start_date) VALUES (${start}) RETURNING id`);
      const tier = await one(
        `INSERT INTO ticket_types(event_id,quantity_total,quantity_sold,price_cents) VALUES ($1,$2,$3,$4) RETURNING id`,
        [ev.id, total, sold, paid ? 1500 : 0]);
      if (sold) {
        await q(`INSERT INTO tickets(event_id,ticket_type_id,user_id,purchase_amount_cents)
          SELECT $1,$2,'buyer-'||g,$3 FROM generate_series(1,$4) g`, [ev.id, tier.id, paid ? 1500 : 0, sold]);
      }
      await q(`UPDATE events SET location_type='virtual', lynk_room_id=$2 WHERE id=$1`, [ev.id, room.uuid]);
      await q(`INSERT INTO organizer_accounts VALUES ('owner','acct_fixture',true) ON CONFLICT DO NOTHING`);
      return { id: ev.id, room: room.id, uuid: room.uuid, tier: tier.id };
    },
    seats: (room) => one('SELECT * FROM lynk_room_seats($1)', [room]),
    sized: (id) => val('SELECT paid_event_lynk_ticket_seats($1)', [id]),
    start: async (e, actor = 'owner') =>
      (await one('SELECT start_event_lynk_atomic($1,$2,$3) AS r', [e.id, actor, e.uuid])).r,
    claim: (id) => val('SELECT claim_event_lynk_no_show_cancellation($1)', [id]),
    join: (e, user, role = 'participant') => q(
      `INSERT INTO video_room_members(room_id,user_id,role,status) VALUES ($1,$2,$3,'active')
       ON CONFLICT (room_id,user_id) DO UPDATE SET status='active', role=EXCLUDED.role`, [e.room, user, role]),
    leave: (e, user) => q(`UPDATE video_room_members SET status='left' WHERE room_id=$1 AND user_id=$2`, [e.room, user]),
    lifecycle: (id) => one('SELECT * FROM event_lynk_lifecycle WHERE event_id=$1', [id]),
    tierTotal: (tier) => val('SELECT quantity_total FROM ticket_types WHERE id=$1', [tier]),
  };
  return h;
}

const rejects = async (promise, pattern) => {
  await assert.rejects(promise, (error) => { assert.match(String(error.message), pattern); return true; });
};
const caseTest = BASELINE ? (name, fn) => test(`[baseline] ${name}`, fn) : test;

caseTest('49 sold with one host: the room seats 49 guests and a 50th ticket cannot exist', async () => {
  const h = await fixture();
  const e = await h.event({ total: 49, sold: 49 });
  assert.equal(await h.sized(e.id), 50);
  await rejects(h.q(`UPDATE ticket_types SET quantity_total=50 WHERE id=$1`, [e.tier]), /tickets add up to 50/);
  await rejects(h.q(`INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES ($1,1,0)`, [e.id]),
    /tickets add up to 50/);
  await h.val('SELECT apply_paid_event_lynk_limits($1)', [e.id]);
  assert.deepEqual(await h.seats(e.room), { total_seats: 50, host_seats: 1, guest_seats: 49 });
});

caseTest('48 sold, then a co-host: the 49th unsold seat is taken off sale and the room still seats 48 guests', async () => {
  const h = await fixture();
  const e = await h.event({ total: 49, sold: 48 });
  await h.val('SELECT apply_paid_event_lynk_limits($1)', [e.id]);
  await h.join(e, 'owner', 'host');
  await h.join(e, 'buyer-1');
  const invite = await h.val(`SELECT lynk_invite_cohost_atomic($1,'owner','buyer-1')`, [e.room]);
  assert.equal(invite.ok, true, JSON.stringify(invite));
  assert.equal(await h.tierTotal(e.tier), 48, 'unsold inventory trimmed to 48');
  assert.deepEqual(await h.seats(e.room), { total_seats: 50, host_seats: 2, guest_seats: 48 });
  assert.equal(await h.sized(e.id), 50);
  await rejects(h.q(`UPDATE ticket_types SET quantity_total=49 WHERE id=$1`, [e.tier]), /up to 48 guests/);

  // Smaller event: naming a co-host grows the paid room by one seat.
  const small = await h.event({ total: 20, sold: 10 });
  await h.val('SELECT apply_paid_event_lynk_limits($1)', [small.id]);
  assert.equal((await h.seats(small.room)).total_seats, 21);
  await h.join(small, 'owner', 'host');
  await h.join(small, 'buyer-2');
  assert.equal((await h.val(`SELECT lynk_change_role_atomic($1,'owner','buyer-2','co-host')`, [small.room])).ok, true);
  assert.deepEqual(await h.seats(small.room), { total_seats: 22, host_seats: 2, guest_seats: 20 });
  assert.equal(await h.tierTotal(small.tier), 20, 'nothing trimmed below 48');
});

caseTest('a co-host is refused once 49 tickets are sold or held, on every path', async () => {
  const h = await fixture();
  const e = await h.event({ total: 49, sold: 49 });
  await h.join(e, 'owner', 'host');
  await h.join(e, 'buyer-1');
  await rejects(h.val(`SELECT lynk_invite_cohost_atomic($1,'owner','buyer-1')`, [e.room]), /event_seats_sold/);
  await rejects(h.val(`SELECT lynk_change_role_atomic($1,'owner','buyer-1','co-host')`, [e.room]), /event_seats_sold/);
  const coorg = await h.one(`INSERT INTO event_co_organizers(event_id,user_id,role) VALUES ($1,'staff-admin','admin') RETURNING id`, [e.id]);
  await rejects(h.q(`UPDATE event_co_organizers SET accepted=true WHERE id=$1`, [coorg.id]), /event_seats_sold/);
  assert.equal(await h.val(`SELECT count(*)::int FROM lynk_cohost_invites WHERE room_id=$1`, [e.room]), 0);
  assert.equal(await h.val(`SELECT role FROM video_room_members WHERE room_id=$1 AND user_id='buyer-1'`, [e.room]), 'participant');
  assert.equal(await h.tierTotal(e.tier), 49);

  // 48 sold plus one live checkout hold is 49 sold or held.
  const held = await h.event({ total: 49, sold: 48 });
  await h.q(`INSERT INTO ticket_holds VALUES ($1,1,'active',now()+interval '10 minutes')`, [held.tier]);
  const heldCoorg = await h.one(`INSERT INTO event_co_organizers(event_id,user_id,role) VALUES ($1,'staff-editor','editor') RETURNING id`, [held.id]);
  await rejects(h.q(`UPDATE event_co_organizers SET accepted=true WHERE id=$1`, [heldCoorg.id]), /event_seats_sold/);
  // Once the hold expires the co-organizer can be named, and the tier drops to 48.
  await h.q(`UPDATE ticket_holds SET expires_at=now()-interval '1 minute' WHERE ticket_type_id=$1`, [held.tier]);
  await h.q(`UPDATE event_co_organizers SET accepted=true WHERE id=$1`, [heldCoorg.id]);
  assert.equal(await h.tierTotal(held.tier), 48);
  assert.equal((await h.seats(held.room)).host_seats, 2);
  // A scanner is staff, not a host: no seat held.
  const scanner = await h.event({ total: 49, sold: 49 });
  await h.q(`INSERT INTO event_co_organizers(event_id,user_id,role,accepted) VALUES ($1,'door','scanner',true)`, [scanner.id]);
  assert.equal((await h.seats(scanner.room)).host_seats, 1);
});

caseTest('comp tickets count toward the 50', async () => {
  const h = await fixture();
  const e = await h.event({ total: 48, sold: 48 });
  const comp = await h.one(`INSERT INTO ticket_types(event_id,quantity_total,quantity_sold,price_cents) VALUES ($1,1,1,0) RETURNING id`, [e.id]);
  await h.q(`INSERT INTO tickets(event_id,ticket_type_id,user_id,purchase_amount_cents) VALUES ($1,$2,'comp-guest',0)`, [e.id, comp.id]);
  assert.equal(await h.val('SELECT sneaky_lynk_sold_or_held($1)', [e.id]), 49);
  await rejects(h.q(`INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES ($1,1,0)`, [e.id]), /tickets add up to 50/);
  await h.join(e, 'owner', 'host');
  await h.join(e, 'comp-guest');
  await rejects(h.val(`SELECT lynk_invite_cohost_atomic($1,'owner','comp-guest')`, [e.room]), /event_seats_sold/);
  // A comp reserved on the tier but not issued yet also counts.
  const reserved = await h.event({ total: 49, sold: 47 });
  await h.q(`UPDATE ticket_types SET quantity_reserved_comp=2 WHERE id=$1`, [reserved.tier]);
  assert.equal(await h.val('SELECT sneaky_lynk_sold_or_held($1)', [reserved.id]), 49);
});

caseTest('early start is refused until 15 minutes before the start time', async () => {
  const h = await fixture();
  const early = await h.event({ start: "now() + interval '20 minutes'" });
  const r = await h.start(early);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'too_early');
  assert.ok(r.opensAt, 'opensAt returned');
  assert.equal((await h.lifecycle(early.id)).state, 'scheduled');

  const inWindow = await h.event({ start: "now() + interval '10 minutes'" });
  const started = await h.start(inWindow);
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal((await h.lifecycle(inWindow.id)).state, 'live');

  // Ordinary events (an in-person event with a companion Lynk) keep starting any time.
  const room = await h.one(`INSERT INTO video_rooms DEFAULT VALUES RETURNING id, uuid`);
  const ordinary = await h.one(`INSERT INTO events(start_date, lynk_room_id) VALUES (now()+interval '3 days', $1) RETURNING id`, [room.uuid]);
  assert.equal((await h.start({ id: ordinary.id, uuid: room.uuid })).ok, true);
  assert.equal(await h.val('SELECT lynk_event_room_held_open($1)', [room.id]), false, 'no hold on ordinary events');
});

caseTest('a Sneaky Lynk event room is held open until its scheduled end', async () => {
  const h = await fixture();
  const e = await h.event({ start: "now() - interval '5 minutes'" });
  assert.equal(await h.val('SELECT lynk_event_room_held_open($1)', [e.room]), true);
  await h.q(`UPDATE events SET end_date=now()-interval '1 minute' WHERE id=$1`, [e.id]);
  assert.equal(await h.val('SELECT lynk_event_room_held_open($1)', [e.room]), false);
  const cancelled = await h.event({ start: "now() - interval '5 minutes'" });
  await h.q(`UPDATE events SET status='cancelled' WHERE id=$1`, [cancelled.id]);
  assert.equal(await h.val('SELECT lynk_event_room_held_open($1)', [cancelled.room]), false);
});

caseTest('a room that drops within 10 minutes of going live is refunded once the restart window passes', async () => {
  const h = await fixture();
  const e = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  await h.join(e, 'owner', 'host');
  assert.equal((await h.start(e)).ok, true);
  await h.leave(e, 'owner');
  const dropped = await h.lifecycle(e.id);
  assert.equal(dropped.state, 'live');
  assert.ok(dropped.host_left_at, 'the drop is recorded');
  assert.equal(await h.claim(e.id), 'not_no_show', 'inside the restart window');
  assert.equal(await h.val('SELECT event_lynk_refund_due($1)', [e.id]), null);
  // 16 minutes later, no restart.
  await h.q(`UPDATE event_lynk_lifecycle SET live_at=live_at-interval '16 minutes', host_left_at=host_left_at-interval '16 minutes' WHERE event_id=$1`, [e.id]);
  await h.q(`UPDATE events SET start_date=start_date-interval '16 minutes' WHERE id=$1`, [e.id]);
  assert.equal(await h.val('SELECT event_lynk_refund_due($1)', [e.id]), 'claim');
  assert.equal(await h.claim(e.id), 'cancelled');
  assert.equal(await h.val('SELECT cancel_reason FROM events WHERE id=$1', [e.id]), SHORT_SESSION);

  // An explicit end 5 minutes after going live cannot be restarted: refunded at once.
  const ended = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  await h.join(ended, 'owner', 'host');
  assert.equal((await h.start(ended)).ok, true);
  await h.q(`UPDATE event_lynk_lifecycle SET live_at=now()-interval '5 minutes' WHERE event_id=$1`, [ended.id]);
  await h.q(`UPDATE video_rooms SET status='ended', ended_at=now() WHERE id=$1`, [ended.room]);
  await h.leave(ended, 'owner');
  assert.equal(await h.claim(ended.id), 'cancelled');

  // Live for 12 minutes is a held session, not a no-show.
  const held = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  await h.join(held, 'owner', 'host');
  assert.equal((await h.start(held)).ok, true);
  await h.q(`UPDATE event_lynk_lifecycle SET live_at=now()-interval '12 minutes' WHERE event_id=$1`, [held.id]);
  await h.leave(held, 'owner');
  await h.q(`UPDATE event_lynk_lifecycle SET host_left_at=now()-interval '1 hour', live_at=now()-interval '72 minutes' WHERE event_id=$1`, [held.id]);
  assert.equal(await h.claim(held.id), 'not_no_show');

  // A Start nobody joins counts as the host being absent from the start.
  const absent = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  assert.equal((await h.start(absent)).ok, true);
  assert.ok((await h.lifecycle(absent.id)).host_left_at, 'absent from the start');
});

caseTest('a restart in the same room keeps the event live and unrefunded', async () => {
  const h = await fixture();
  const e = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  await h.join(e, 'owner', 'host');
  assert.equal((await h.start(e)).ok, true);
  await h.leave(e, 'owner');
  await h.join(e, 'owner', 'host');
  const back = await h.lifecycle(e.id);
  assert.equal(back.state, 'live');
  assert.equal(back.host_left_at, null);
  await h.q(`UPDATE event_lynk_lifecycle SET live_at=live_at-interval '40 minutes' WHERE event_id=$1`, [e.id]);
  await h.q(`UPDATE events SET start_date=start_date-interval '40 minutes' WHERE id=$1`, [e.id]);
  assert.equal(await h.claim(e.id), 'not_no_show');
  // A co-host coming back counts as a restart too.
  await h.join(e, 'buyer-1');
  await h.leave(e, 'owner');
  assert.ok((await h.lifecycle(e.id)).host_left_at);
  await h.q(`UPDATE video_room_members SET role='co-host' WHERE room_id=$1 AND user_id='buyer-1'`, [e.room]);
  await h.leave(e, 'buyer-1');
  await h.join(e, 'buyer-1', 'co-host');
  assert.equal((await h.lifecycle(e.id)).host_left_at, null);
});

caseTest('a never-started event becomes a no-show exactly at the 15-minute grace the client shows', async () => {
  // Moved here from packages/app/lib/events/event-lynk.test.ts when WS-5 put
  // the verdict in SQL (event_lynk_no_show_kind).
  const h = await fixture();
  const kind = (id) => h.val('SELECT event_lynk_no_show_kind($1)', [id]);
  const inGrace = await h.event({ total: 49, sold: 10, start: "now() - interval '14 minutes 55 seconds'" });
  await h.val('SELECT sync_event_lynk_lifecycle($1)', [inGrace.id]);
  assert.equal(await kind(inGrace.id), null, 'still inside the grace');
  assert.equal(await h.claim(inGrace.id), 'not_no_show');
  const pastGrace = await h.event({ total: 49, sold: 10, start: "now() - interval '15 minutes 5 seconds'" });
  await h.val('SELECT sync_event_lynk_lifecycle($1)', [pastGrace.id]);
  assert.equal(await kind(pastGrace.id), 'never_started');
});

caseTest('the no-show sweep is idempotent and resumes until the refund run is complete', async () => {
  const h = await fixture();
  const e = await h.event({ total: 49, sold: 10, start: "now() - interval '20 minutes'" });
  await h.val('SELECT sync_event_lynk_lifecycle($1)', [e.id]);
  assert.equal(await h.val('SELECT event_lynk_refund_due($1)', [e.id]), 'claim');
  assert.equal(await h.claim(e.id), 'cancelled');
  assert.equal(await h.val('SELECT cancel_reason FROM events WHERE id=$1', [e.id]), NEVER_STARTED);
  assert.equal(await h.claim(e.id), 'resumed');
  // Past the old two-hour cap the run still resumes while it is unfinished.
  await h.q(`UPDATE events SET cancelled_at=now()-interval '3 hours' WHERE id=$1`, [e.id]);
  assert.equal(await h.claim(e.id), 'resumed');
  assert.equal(await h.val('SELECT event_lynk_refund_due($1)', [e.id]), 'resume');
  const page = async () => (await h.q('SELECT event_id FROM event_lynk_sweep_page(0, 500)')).rows.map((r) => r.event_id);
  assert.ok((await page()).includes(e.id));
  assert.equal(await h.val('SELECT complete_event_lynk_no_show_refund($1)', [e.id]), true);
  assert.equal(await h.val('SELECT complete_event_lynk_no_show_refund($1)', [e.id]), false);
  assert.equal(await h.claim(e.id), 'not_no_show');
  assert.equal(await h.val('SELECT event_lynk_refund_due($1)', [e.id]), null);
  // The room is still open, so the sweep keeps it until the room is closed.
  await h.q(`UPDATE video_rooms SET status='ended' WHERE id=$1`, [e.room]);
  await h.q(`UPDATE event_lynk_lifecycle SET state='cancelled' WHERE event_id=$1`, [e.id]);
  assert.equal((await page()).includes(e.id), false, 'a settled event leaves the sweep');
  // A cancelled-by-owner event is never claimed.
  const owner = await h.event({ start: "now() - interval '20 minutes'" });
  await h.q(`UPDATE events SET status='cancelled', cancel_reason='owner cancelled' WHERE id=$1`, [owner.id]);
  assert.equal(await h.claim(owner.id), 'not_no_show');
});

caseTest('an accepted admin co-organizer joining takes the co-host seat; a second one needs a ticket', async () => {
  const h = await fixture();
  const e = await h.event({ total: 40, sold: 40, start: "now() - interval '1 minute'" });
  await h.q(`INSERT INTO event_co_organizers(event_id,user_id,role,accepted) VALUES ($1,'admin-a','admin',true),($1,'admin-b','editor',true)`, [e.id]);
  assert.equal((await h.seats(e.room)).host_seats, 2, 'held from acceptance');
  const first = await h.val(`SELECT lynk_admit_event_cohost_atomic($1,'admin-a')`, [e.room]);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.memberRole, 'co-host');
  const second = await h.val(`SELECT lynk_admit_event_cohost_atomic($1,'admin-b')`, [e.room]);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'cohost_taken');
  await h.q(`INSERT INTO tickets(event_id,user_id,purchase_amount_cents) VALUES ($1,'admin-b',0)`, [e.id]);
  const withTicket = await h.val(`SELECT lynk_admit_event_cohost_atomic($1,'admin-b')`, [e.room]);
  assert.equal(withTicket.ok, true);
  assert.equal(withTicket.memberRole, 'participant');
  // The owner goes through ordinary admission into the host seat.
  const owner = await h.val(`SELECT lynk_admit_event_cohost_atomic($1,'owner')`, [e.room]);
  assert.equal(owner.memberRole, 'host');
});

caseTest('signed-out and signed-in clients can no longer read co-host invites', async () => {
  const h = await fixture();
  assert.equal(await h.val(`SELECT has_table_privilege('anon','public.lynk_cohost_invites','select')`), false);
  assert.equal(await h.val(`SELECT has_table_privilege('authenticated','public.lynk_cohost_invites','select')`), false);
  for (const fn of ['sneaky_lynk_hold_cohost_seat(integer)', 'apply_paid_event_lynk_limits(integer)',
    'lynk_admit_event_cohost_atomic(integer,text)', 'event_lynk_sweep_page(integer,integer)',
    'complete_event_lynk_no_show_refund(integer)', 'lynk_event_room_held_open(integer)']) {
    assert.equal(await h.val(`SELECT has_function_privilege('authenticated','public.${fn}','execute')`), false, fn);
  }
});

caseTest('paid room limits apply only to a ticketed, paid Sneaky Lynk event of a charge-enabled organizer', async () => {
  const h = await fixture();
  const e = await h.event({ total: 30, sold: 5 });
  assert.equal(await h.val('SELECT apply_paid_event_lynk_limits($1)', [e.id]), 31);
  assert.deepEqual(await h.one('SELECT max_participants, ends_at FROM video_rooms WHERE id=$1', [e.room]),
    { max_participants: 31, ends_at: null });
  const free = await h.event({ total: 30, paid: false });
  await h.q(`UPDATE video_rooms SET ends_at=now()+interval '5 minutes' WHERE id=$1`, [free.room]);
  assert.equal(await h.val('SELECT apply_paid_event_lynk_limits($1)', [free.id]), null, 'free keeps the plan');
  assert.equal(await h.val('SELECT max_participants FROM video_rooms WHERE id=$1', [free.room]), 5);
  const inPerson = await h.event({ total: 30 });
  await h.q(`UPDATE events SET location_type='physical' WHERE id=$1`, [inPerson.id]);
  assert.equal(await h.val('SELECT apply_paid_event_lynk_limits($1)', [inPerson.id]), null, 'companion Lynk keeps the plan');
  const noCharges = await h.event({ total: 30 });
  await h.q(`UPDATE events SET host_id='other' WHERE id=$1`, [noCharges.id]);
  await h.q(`INSERT INTO organizer_accounts VALUES ('other','acct_other',false)`);
  assert.equal(await h.val('SELECT apply_paid_event_lynk_limits($1)', [noCharges.id]), null, 'charges disabled');
  const closed = await h.event({ total: 30 });
  await h.q(`UPDATE video_rooms SET status='ended' WHERE id=$1`, [closed.room]);
  await h.val('SELECT apply_paid_event_lynk_limits($1)', [closed.id]);
  assert.equal(await h.val('SELECT max_participants FROM video_rooms WHERE id=$1', [closed.room]), 5, 'an ended room is not rewritten');
});

caseTest('a host whose app crashes 3 minutes after going live counts as gone for no-show timing; the seat stays held', async () => {
  const h = await fixture();
  const e = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  await h.join(e, 'owner', 'host');
  assert.equal((await h.start(e)).ok, true);
  // Live 20 minutes ago; the last heartbeat came 3 minutes after going live,
  // then nothing. The member row is still active: nobody called leave.
  await h.q(`UPDATE event_lynk_lifecycle SET live_at=now()-interval '20 minutes' WHERE event_id=$1`, [e.id]);
  await h.q(`UPDATE events SET start_date=now()-interval '21 minutes' WHERE id=$1`, [e.id]);
  await h.q(`UPDATE video_room_members SET last_seen_at=now()-interval '17 minutes', joined_at=now()-interval '20 minutes'
    WHERE room_id=$1 AND user_id='owner'`, [e.room]);
  assert.equal((await h.lifecycle(e.id)).host_left_at, null, 'no leave was recorded');
  assert.equal(await h.val('SELECT event_lynk_refund_due($1)', [e.id]), 'claim');
  assert.equal(await h.claim(e.id), 'cancelled');
  assert.equal(await h.val('SELECT cancel_reason FROM events WHERE id=$1', [e.id]), SHORT_SESSION);
  assert.deepEqual(await h.one(`SELECT status, role FROM video_room_members WHERE room_id=$1 AND user_id='owner'`, [e.room]),
    { status: 'active', role: 'host' }, 'the host keeps the seat');
  assert.equal((await h.seats(e.room)).host_seats, 1);

  // Inside the restart window after the crash, nothing is claimed yet.
  const recent = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  await h.join(recent, 'owner', 'host');
  assert.equal((await h.start(recent)).ok, true);
  await h.q(`UPDATE event_lynk_lifecycle SET live_at=now()-interval '8 minutes' WHERE event_id=$1`, [recent.id]);
  await h.q(`UPDATE video_room_members SET last_seen_at=now()-interval '5 minutes' WHERE room_id=$1 AND user_id='owner'`, [recent.room]);
  assert.equal(await h.claim(recent.id), 'not_no_show');

  // A host still sending heartbeats is present, however long ago they joined.
  const steady = await h.event({ total: 49, sold: 10, start: "now() - interval '1 minute'" });
  await h.join(steady, 'owner', 'host');
  assert.equal((await h.start(steady)).ok, true);
  await h.q(`UPDATE event_lynk_lifecycle SET live_at=now()-interval '40 minutes' WHERE event_id=$1`, [steady.id]);
  await h.q(`UPDATE events SET start_date=now()-interval '41 minutes' WHERE id=$1`, [steady.id]);
  await h.q(`UPDATE video_room_members SET last_seen_at=now()-interval '20 seconds', joined_at=now()-interval '40 minutes'
    WHERE room_id=$1 AND user_id='owner'`, [steady.room]);
  assert.equal(await h.claim(steady.id), 'not_no_show');
});

test('one seat cap: lowering lynk_room_config.seat_cap to 12 moves every seat rule with it', async () => {
  if (BASELINE) return;
  const h = await fixture();
  assert.equal(await h.val('SELECT lynk_room_seat_cap()'), 50);
  await h.q('UPDATE lynk_room_config SET seat_cap=12');
  assert.equal(await h.val('SELECT lynk_room_seat_cap()'), 12);

  // Room rows: a Lynk is held to the cap as it is written; a call is not.
  const big = await h.one(`INSERT INTO video_rooms(max_participants) VALUES (50) RETURNING id, max_participants`);
  assert.equal(big.max_participants, 12);
  assert.equal(await h.val(`UPDATE video_rooms SET max_participants=40 WHERE id=$1 RETURNING max_participants`, [big.id]), 12);
  assert.equal(await h.val(`INSERT INTO video_rooms(room_kind,max_participants) VALUES ('call',20) RETURNING max_participants`), 20);
  await h.q(`ALTER TABLE video_rooms DISABLE TRIGGER clamp_lynk_room_seats`);
  await h.q(`UPDATE video_rooms SET max_participants=50 WHERE id=$1`, [big.id]);
  await h.q(`ALTER TABLE video_rooms ENABLE TRIGGER clamp_lynk_room_seats`);
  assert.deepEqual(await h.seats(big.id), { total_seats: 12, host_seats: 1, guest_seats: 11 },
    'a row written before the cap changed still seats no more than the cap');

  // Event tickets: cap - 1 with one host.
  const e = await h.event({ total: 11, sold: 0 });
  await rejects(h.q(`UPDATE ticket_types SET quantity_total=12 WHERE id=$1`, [e.tier]), /up to 11 guests; issued and available tickets add up to 12/);
  assert.equal(await h.sized(e.id), 12);
  assert.equal(await h.val('SELECT apply_paid_event_lynk_limits($1)', [e.id]), 12);
  assert.deepEqual(await h.seats(e.room), { total_seats: 12, host_seats: 1, guest_seats: 11 });

  // A co-host: cap - 2 tickets, unsold inventory trimmed to fit.
  await h.join(e, 'owner', 'host');
  await h.join(e, 'buyer-x');
  assert.equal((await h.val(`SELECT lynk_invite_cohost_atomic($1,'owner','buyer-x')`, [e.room])).ok, true);
  assert.equal(await h.tierTotal(e.tier), 10);
  assert.deepEqual(await h.seats(e.room), { total_seats: 12, host_seats: 2, guest_seats: 10 });

  // Eleven sold leaves no seat for a co-host.
  const full = await h.event({ total: 11, sold: 11 });
  await h.join(full, 'owner', 'host');
  await h.join(full, 'buyer-1');
  await rejects(h.val(`SELECT lynk_invite_cohost_atomic($1,'owner','buyer-1')`, [full.room]),
    /event_seats_sold: 11 tickets are sold or held/);

  // Converting an event that already sells more than the cap allows is refused.
  const ev = await h.one(`INSERT INTO events DEFAULT VALUES RETURNING id`);
  await h.q(`INSERT INTO ticket_types(event_id,quantity_total) VALUES ($1,30)`, [ev.id]);
  const room = await h.one(`INSERT INTO video_rooms DEFAULT VALUES RETURNING uuid`);
  await rejects(h.q(`UPDATE events SET location_type='virtual', lynk_room_id=$2 WHERE id=$1`, [ev.id, room.uuid]), /up to 11 guests/);

  await rejects(h.q('UPDATE lynk_room_config SET seat_cap=51'), /check/i);
  await rejects(h.q('UPDATE lynk_room_config SET seat_cap=1'), /check/i);
});

test('the seat cap row is the only one and clients can read but never write it', async () => {
  if (BASELINE) return;
  const h = await fixture();
  await rejects(h.q(`INSERT INTO lynk_room_config(id,seat_cap) VALUES (false,12)`), /check/i);
  for (const role of ['anon', 'authenticated']) {
    await h.q(`SET ROLE ${role}`);
    assert.equal(await h.val('SELECT lynk_room_seat_cap()'), 50);
    await rejects(h.q('SELECT seat_cap FROM lynk_room_config'), /permission denied/);
    await rejects(h.q('UPDATE lynk_room_config SET seat_cap=12'), /permission denied/);
    await h.q('RESET ROLE');
  }
});

// ── #355 review follow-ups (20261215001000) ─────────────────────────────────
const followupTest = (name, fn) => test(name, async () => { if (BASELINE || FOLLOWUPS_BASELINE) return; await fn(); });

followupTest('lynk_room_config.updated_at moves on every update', async () => {
  const h = await fixture();
  await h.q(`ALTER TABLE lynk_room_config DISABLE TRIGGER touch_lynk_room_config`);
  await h.q(`UPDATE lynk_room_config SET updated_at = now() - interval '3 days'`);
  await h.q(`ALTER TABLE lynk_room_config ENABLE TRIGGER touch_lynk_room_config`);
  const stale = await h.val('SELECT updated_at FROM lynk_room_config');
  await h.q('UPDATE lynk_room_config SET seat_cap = 50');
  const touched = await h.val('SELECT updated_at FROM lynk_room_config');
  assert.ok(touched > stale, 'a same-value write still stamps the row');
  assert.ok(Date.now() - touched.getTime() < 60_000, 'stamped with the write time');
  await h.q(`UPDATE lynk_room_config SET updated_at = now() - interval '1 day'`);
  const written = await h.val('SELECT updated_at FROM lynk_room_config');
  assert.ok(Date.now() - written.getTime() < 60_000, 'a caller cannot backdate it');
});

followupTest('lowering the cap to 12 trims unsold inventory and reports oversold events without touching sold tickets', async () => {
  const h = await fixture();
  // Open Sneaky Lynk events sold under the 50 cap.
  const roomy = await h.event({ total: 40, sold: 5 }); // 35 unsold: trimmed to 11
  const oversold = await h.event({ total: 30, sold: 20 }); // 20 sold > 11: reported
  const cohost = await h.event({ total: 30, sold: 3 });
  await h.q(`INSERT INTO event_co_organizers(event_id,user_id,role,accepted) VALUES ($1,'staff','admin',true)`, [cohost.id]);
  const held = await h.event({ total: 20, sold: 8 });
  await h.q(`INSERT INTO ticket_holds VALUES ($1,4,'active',now()+interval '10 minutes')`, [held.tier]);
  const split = await h.event({ total: 20, sold: 2 });
  await h.q(`INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES ($1,6,0)`, [split.id]);
  const emptied = await h.event({ total: 11, sold: 11 });
  const spare = await h.one(`INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES ($1,5,1500) RETURNING id`, [emptied.id]);
  const done = await h.event({ total: 40, sold: 30 });
  await h.q(`UPDATE events SET status='cancelled', cancelled_at=now() WHERE id=$1`, [done.id]);
  const past = await h.event({ total: 40, sold: 30, start: "now() - interval '5 hours'" });
  await h.q(`UPDATE events SET end_date=now()-interval '2 hours' WHERE id=$1`, [past.id]);
  const big = await h.one(`INSERT INTO video_rooms(max_participants) VALUES (40) RETURNING id`);
  const call = await h.one(`INSERT INTO video_rooms(room_kind,max_participants) VALUES ('call',40) RETURNING id`);
  const ticketsBefore = await h.val(`SELECT count(*)::int FROM tickets`);

  assert.equal(await h.val('SELECT count(*)::int FROM lynk_event_seat_overage'), 0, 'nothing over at 50');
  await h.q('UPDATE lynk_room_config SET seat_cap = 12');

  assert.equal(await h.tierTotal(roomy.tier), 11, '49 guest seats became 11; unsold seats came off sale');
  assert.equal(await h.tierTotal(oversold.tier), 20, 'only unsold inventory is trimmed: 20 sold stay');
  assert.equal(await h.tierTotal(cohost.tier), 10, 'a co-host leaves 10 guest seats');
  assert.equal(await h.tierTotal(held.tier), 12, '8 sold + 4 held stay; nothing else is left to trim');
  assert.equal(await h.val(`SELECT sum(quantity_total)::int FROM ticket_types WHERE event_id=$1`, [split.id]), 11);
  assert.deepEqual(await h.one('SELECT quantity_total, is_active FROM ticket_types WHERE id=$1', [spare.id]),
    { quantity_total: 5, is_active: false }, 'a tier with nothing left on sale is switched off, never left at 0');
  assert.equal(await h.val('SELECT open_ended::int FROM sneaky_lynk_projected_admissions($1)', [emptied.id]), 0);
  assert.equal(await h.val('SELECT projected::int FROM sneaky_lynk_projected_admissions($1)', [emptied.id]), 11);
  assert.equal(await h.tierTotal(done.tier), 40, 'a cancelled event is left alone');
  assert.equal(await h.tierTotal(past.tier), 40, 'an event that is over is left alone');
  assert.equal(await h.val(`SELECT count(*)::int FROM tickets`), ticketsBefore, 'no ticket was cancelled');
  assert.equal(await h.val(`SELECT count(*)::int FROM tickets WHERE status <> 'active'`), 0);
  assert.equal(await h.val('SELECT max_participants FROM video_rooms WHERE id=$1', [big.id]), 12, 'open Lynk room held to the cap');
  assert.equal(await h.val('SELECT max_participants FROM video_rooms WHERE id=$1', [call.id]), 40, 'calls are not Lynk rooms');

  const report = (await h.q(`SELECT event_id, guest_seats, sold_or_held::int, over_by::int
    FROM lynk_event_seat_overage ORDER BY event_id`)).rows;
  assert.deepEqual(report, [
    { event_id: oversold.id, guest_seats: 11, sold_or_held: 20, over_by: 9 },
    { event_id: held.id, guest_seats: 11, sold_or_held: 12, over_by: 1 },
  ]);

  // The function form the owner can call again: same events, nothing left to trim.
  const again = (await h.q('SELECT event_id, trimmed, over_by, trim_error FROM reconcile_lynk_event_seats() ORDER BY event_id')).rows;
  assert.deepEqual(again.map((r) => [r.event_id, Number(r.trimmed), Number(r.over_by), r.trim_error]),
    [[oversold.id, 0, 9, null], [held.id, 0, 1, null]]);

  // The report empties as the owner resolves it: the hold expires.
  await h.q(`UPDATE ticket_holds SET expires_at=now()-interval '1 minute' WHERE ticket_type_id=$1`, [held.tier]);
  assert.deepEqual((await h.q('SELECT event_id FROM lynk_event_seat_overage')).rows.map((r) => r.event_id), [oversold.id]);

  // Raising the cap back never re-adds inventory on its own.
  await h.q('UPDATE lynk_room_config SET seat_cap = 50');
  assert.equal(await h.tierTotal(roomy.tier), 11);
  assert.equal(await h.val('SELECT count(*)::int FROM lynk_event_seat_overage'), 0);
});

followupTest('an event a trigger refuses to trim is reported, and the cap change still lands for the rest', async () => {
  const h = await fixture();
  const stuck = await h.event({ total: 30, sold: 0 });
  const fine = await h.event({ total: 30, sold: 0 });
  await h.q(`CREATE FUNCTION refuse_stuck() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.event_id = ${stuck.id} THEN RAISE EXCEPTION 'tier locked for audit'; END IF; RETURN NEW; END $$`);
  await h.q(`CREATE TRIGGER refuse_stuck BEFORE UPDATE ON ticket_types FOR EACH ROW EXECUTE FUNCTION refuse_stuck()`);
  await h.q('UPDATE lynk_room_config SET seat_cap = 12');
  assert.equal(await h.val('SELECT lynk_room_seat_cap()'), 12);
  assert.equal(await h.tierTotal(fine.tier), 11);
  assert.equal(await h.tierTotal(stuck.tier), 30);
  const rows = (await h.q('SELECT event_id, trim_error FROM reconcile_lynk_event_seats()')).rows;
  assert.deepEqual(rows.map((r) => r.event_id), [stuck.id]);
  assert.match(rows[0].trim_error, /tier locked for audit/);
});

followupTest('the reconciliation and its report are service_role only', async () => {
  const h = await fixture();
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await h.val(`SELECT has_table_privilege('${role}','public.lynk_event_seat_overage','select')`), false, role);
    for (const fn of ['reconcile_lynk_event_seats()', 'sneaky_lynk_trim_unsold(integer,integer)',
      'sync_lynk_plan_room_size()', 'sneaky_lynk_open_events()']) {
      assert.equal(await h.val(`SELECT has_function_privilege('${role}','public.${fn}','execute')`), false, `${role} ${fn}`);
    }
  }
  assert.equal(await h.val(`SELECT has_table_privilege('service_role','public.lynk_event_seat_overage','select')`), true);
  assert.equal(await h.val(`SELECT has_function_privilege('service_role','public.reconcile_lynk_event_seats()','execute')`), true);
  assert.equal(await h.val(`SELECT has_function_privilege('service_role','public.sneaky_lynk_trim_unsold(integer,integer)','execute')`), false,
    'the trim runs only under the locks its definer callers take');
});

followupTest('plan rows describe the room cap, never a 5, 25 or 50 of their own, and prices stay put', async () => {
  const h = await fixture();
  await h.q(`CREATE TABLE sneaky_subscription_plans (id text PRIMARY KEY, name text, description text,
    price_cents integer, max_participants integer)`);
  await h.q(`INSERT INTO sneaky_subscription_plans VALUES
    ('free','Free','Up to 5 participants, 5 min max per session',0,5),
    ('host_25','Host 25','Up to 25 participants, unlimited duration',1500,25),
    ('host_50','Host 50','Up to 50 participants, unlimited duration',2500,50)`);
  await h.q('SELECT sync_lynk_plan_room_size()');
  const rows = async () => (await h.q('SELECT id, description, price_cents, max_participants FROM sneaky_subscription_plans ORDER BY id')).rows;
  assert.deepEqual(await rows(), [
    { id: 'free', description: 'Up to 50 participants, 5 min max per session', price_cents: 0, max_participants: 50 },
    { id: 'host_25', description: 'Up to 50 participants, unlimited duration', price_cents: 1500, max_participants: 50 },
    { id: 'host_50', description: 'Up to 50 participants, unlimited duration', price_cents: 2500, max_participants: 50 },
  ]);
  await h.q('UPDATE lynk_room_config SET seat_cap = 12');
  assert.deepEqual((await rows()).map((r) => [r.max_participants, r.price_cents]), [[12, 0], [12, 1500], [12, 2500]]);
  assert.match((await rows())[1].description, /^Up to 12 participants/);
});

followupTest('a free audio-only event with two tiers is trimmed at cap 12, not refused mid-way', async () => {
  const h = await fixture();
  const room = await h.one(`INSERT INTO video_rooms(has_video,max_participants) VALUES (false,50) RETURNING id, uuid`);
  const ev = await h.one(`INSERT INTO events DEFAULT VALUES RETURNING id`);
  const a = await h.one(`INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES ($1,30,0) RETURNING id`, [ev.id]);
  const b = await h.one(`INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES ($1,19,0) RETURNING id`, [ev.id]);
  await h.q(`INSERT INTO tickets(event_id,ticket_type_id,user_id,purchase_amount_cents)
    SELECT $1,$2,'early-'||g,0 FROM generate_series(1,5) g`, [ev.id, a.id]);
  await h.q(`UPDATE ticket_types SET quantity_sold=5 WHERE id=$1`, [a.id]);
  await h.q(`UPDATE events SET location_type='virtual', lynk_room_id=$2 WHERE id=$1`, [ev.id, room.uuid]);
  // Tier A is cut first (25 unsold) while B still holds 19: the per-row
  // guest-seat sum would be 24 > 11 half-way through.
  await h.q('UPDATE lynk_room_config SET seat_cap = 12');
  const rows = (await h.q('SELECT event_id, trimmed::int, over_by::int, trim_error FROM reconcile_lynk_event_seats() WHERE event_id=$1', [ev.id])).rows;
  assert.deepEqual(rows, [], 'nothing left to trim or report after the cap change');
  assert.equal(await h.tierTotal(a.id), 5, '5 sold stay, unsold seats came off sale');
  assert.equal(await h.tierTotal(b.id), 6);
  assert.equal(await h.val(`SELECT sum(quantity_total)::int FROM ticket_types WHERE event_id=$1 AND is_active`, [ev.id]), 11);
  assert.equal(await h.val(`SELECT count(*)::int FROM lynk_event_seat_trims WHERE event_id=$1`, [ev.id]), 2);
  // A raise on the audio event is still held to the guest seats.
  await rejects(h.q(`UPDATE ticket_types SET quantity_total=7 WHERE id=$1`, [b.id]), /11 guest seats|up to 11 guests/);
});

followupTest('a paid event whose paid tiers were all trimmed off sale keeps a sized room', async () => {
  const h = await fixture();
  const e = await h.event({ total: 30, sold: 0 });
  const free = await h.one(`INSERT INTO ticket_types(event_id,quantity_total,price_cents) VALUES ($1,11,0) RETURNING id`, [e.id]);
  await h.q(`INSERT INTO tickets(event_id,ticket_type_id,user_id,purchase_amount_cents)
    SELECT $1,$2,'rsvp-'||g,0 FROM generate_series(1,11) g`, [e.id, free.id]);
  await h.q(`UPDATE ticket_types SET quantity_sold=11 WHERE id=$1`, [free.id]);
  assert.equal(await h.val('SELECT apply_paid_event_lynk_limits($1)', [e.id]), 42);
  // A host who switches a paid tier off by hand still turns the event free.
  const manual = await h.event({ total: 20, sold: 0 });
  await h.q(`UPDATE ticket_types SET is_active=false WHERE id=$1`, [manual.tier]);
  assert.equal(await h.sized(manual.id), null);
  await h.q('UPDATE lynk_room_config SET seat_cap = 12');
  assert.equal(await h.val('SELECT is_active FROM ticket_types WHERE id=$1', [e.tier]), false, 'the paid tier had nothing sold');
  assert.deepEqual(await h.one('SELECT seats, deactivated, seat_cap FROM lynk_event_seat_trims WHERE ticket_type_id=$1', [e.tier]),
    { seats: 30, deactivated: true, seat_cap: 12 }, 'the trim is recorded for the owner');
  assert.equal(await h.sized(e.id), 12, 'still a paid room: 11 tickets + the host');
  assert.equal(await h.val('SELECT apply_paid_event_lynk_limits($1)', [e.id]), 12);
  assert.equal(await h.val('SELECT max_participants FROM video_rooms WHERE id=$1', [e.room]), 12);
  assert.equal(await h.val(`SELECT has_table_privilege('authenticated','public.lynk_event_seat_trims','select')`), false);
});

caseTest('free ticket deadline closes normal completion without paid no-show cancellation', async () => {
  const h = await fixture();
  try {
    await h.db.exec('CREATE TABLE IF NOT EXISTS video_room_tokens(room_id integer, is_revoked boolean, revoked_at timestamptz); CREATE TABLE IF NOT EXISTS video_room_events(room_id integer, type text, actor_id text, payload jsonb)');
    await h.db.exec(migration('20261216001000_event_lynk_ticket_deadline.sql'));
    const free = await h.event({total: 2, sold: 1, paid: false, start: "now()-interval '1 minute'"});
    await h.q("UPDATE video_rooms SET created_at=now()-interval '30 minutes', ends_at=NULL WHERE id=$1", [free.room]);
    assert.equal((await h.start(free)).ok, true);
    assert.equal(await h.val('SELECT lynk_event_room_held_open($1)', [free.room]), true);
    await h.q('INSERT INTO video_room_tokens(room_id,is_revoked) VALUES($1,false)',[free.room]);
    const end = await h.one('SELECT scheduled_end - scheduled_start = interval \'5 minutes\' AS capped FROM event_lynk_lifecycle WHERE event_id=$1',[free.id]);
    assert.equal(end.capped,true);
    await h.q("UPDATE events SET start_date=now()-interval '6 minutes' WHERE id=$1",[free.id]);
    assert.equal(await h.val('SELECT expire_event_lynk_room($1)', [free.id]), true);
    assert.equal(await h.val('SELECT event_lynk_no_show_kind($1)', [free.id]), null);
    assert.equal((await h.lifecycle(free.id)).state,'ended');
    assert.equal(await h.val('SELECT is_revoked FROM video_room_tokens WHERE room_id=$1',[free.room]),true);
  } finally { await h.db.close(); }
});
