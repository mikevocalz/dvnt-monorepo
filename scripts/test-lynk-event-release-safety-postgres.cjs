#!/usr/bin/env node
// Real disposable PostgreSQL, synthetic local rows. Never points at a live DB.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFile, execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { promisify } = require('node:util');
const runFile = promisify(execFile);
const socket = process.env.LYNK_CHECKOUT_TEST_SOCKET;
assert.ok(socket?.startsWith('/'), 'provide a disposable local PostgreSQL socket');
const psql = process.env.LYNK_CHECKOUT_TEST_PSQL ?? 'psql';
const db = 'lynk_safety_' + randomUUID().replaceAll('-', '');
const args = (name) => ['-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-d', name];
const query = (name, sql) => execFileSync(psql, [...args(name), '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (sql) => query(db, sql);
const worker = (sql) => runFile(psql, [...args(db), '-c', sql]).then(({ stdout }) => stdout.trim());
const load = (name) => execFileSync(psql, args(db), {
  input: readFileSync(join(__dirname, '../apps/mobile/supabase/migrations', name), 'utf8'),
  stdio: ['pipe', 'pipe', 'pipe'],
});
const room = (id) => '12345678-1234-4234-8234-' + String(id).padStart(12, '0');
const flip = (id) => `UPDATE events SET location_type='virtual', lynk_room_id='${room(id)}' WHERE id=${id}`;
const claim = (id) => `SET ROLE service_role; SELECT public.claim_event_lynk_no_show_cancellation(${id});`;
const start = (id) => `SET ROLE service_role; SELECT public.start_event_lynk_atomic(${id}, 'owner', '${room(id)}');`;
const reject = (sql, pattern) => assert.throws(() => run(sql), (error) => {
  assert.match(String(error.stderr), pattern); return true;
});
async function waitForLock(key) {
  for (let i = 0; i < 30; i++) {
    if (run(`SELECT pg_try_advisory_lock(${key})`) === 'f') return;
    await pause(20);
  }
  assert.fail('expected the pivotal transaction to take its lock');
}

async function main() {
  query('postgres', 'CREATE DATABASE ' + db);
  try {
    for (const [role, config] of [['anon', 'NOLOGIN'], ['authenticated', 'NOLOGIN'], ['service_role', 'NOLOGIN BYPASSRLS']]) {
      if (query('postgres', `SELECT count(*) FROM pg_roles WHERE rolname='${role}'`) === '0') {
        query('postgres', `CREATE ROLE ${role} ${config}`);
      }
    }
    run(`CREATE TABLE events(id integer PRIMARY KEY, location_type text DEFAULT 'physical',
      lynk_room_id uuid, ticketing_enabled boolean DEFAULT true, host_id text DEFAULT 'owner',
      status text DEFAULT 'published', start_date timestamptz DEFAULT now()-interval '20 min',
      end_date timestamptz DEFAULT now()+interval '1 hour', cancelled_at timestamptz, cancel_reason text);
      CREATE TABLE ticket_types(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id integer REFERENCES events(id),
        category text DEFAULT 'admission', price_cents integer DEFAULT 0, quantity_total integer, quantity_sold integer DEFAULT 0, is_active boolean DEFAULT true);
      CREATE TABLE tickets(event_id integer REFERENCES events(id), ticket_type_id uuid REFERENCES ticket_types(id),
        category text DEFAULT 'admission', purchase_amount_cents integer, status text DEFAULT 'active');
      CREATE TABLE video_rooms(uuid uuid PRIMARY KEY, room_kind text DEFAULT 'lynk', created_by text DEFAULT 'owner',
        is_public boolean DEFAULT false, status text DEFAULT 'open', created_at timestamptz DEFAULT now(), ends_at timestamptz);
      CREATE TABLE event_lynk_lifecycle(event_id integer PRIMARY KEY, room_uuid uuid NOT NULL, state text,
        scheduled_start timestamptz, scheduled_end timestamptz, live_at timestamptz, started_by text,
        ended_at timestamptz, updated_at timestamptz);
      CREATE TABLE event_lynk_waiting(event_id integer, admitted_at timestamptz);
      CREATE TABLE event_co_organizers(event_id integer, user_id text, accepted boolean, role text);`);
    load('20261202213000_sneaky_lynk_event_ticket_inventory.sql');
    run(`INSERT INTO events(id) SELECT generate_series(1,8);
      INSERT INTO ticket_types(event_id,quantity_total) VALUES(1,300),(2,300),(3,49),(4,49),(5,4),(6,49),(7,49),(8,48);
      INSERT INTO ticket_types(event_id,quantity_total,quantity_sold,is_active) VALUES(3,45,45,false),(4,45,45,false),(5,45,45,false);
      INSERT INTO tickets(event_id,ticket_type_id,status)
      SELECT t.event_id,t.id,'transfer_pending' FROM ticket_types t CROSS JOIN generate_series(1,45) WHERE NOT t.is_active;
      UPDATE ticket_types SET quantity_sold=20 WHERE event_id=6;
      INSERT INTO tickets(event_id,ticket_type_id) SELECT 6,t.id FROM ticket_types t CROSS JOIN generate_series(1,20) WHERE t.event_id=6;
      INSERT INTO tickets(event_id,ticket_type_id) SELECT 7,t.id FROM ticket_types t WHERE t.event_id=7;
      INSERT INTO tickets(event_id) VALUES(8);`);
    run(flip(1)); // Reproduces the original #314 omission.
    load('20261203100000_sneaky_lynk_event_conversion_inventory.sql');
    reject(flip(2), /these tiers add up to 300/);
    run(flip(3)); // Reproduces the separate-totals false pass in #321.
    load('20261204040000_sneaky_lynk_combined_seat_cap.sql');
    reject(flip(4), /tickets add up to 94/);
    run(flip(5));
    reject("UPDATE ticket_types SET quantity_total=5 WHERE event_id=5 AND is_active", /tickets add up to 50/);
    run("UPDATE ticket_types SET quantity_total=3 WHERE event_id=5 AND is_active");
    run(flip(6)); // Sold within an active 49-seat tier is not double-counted.
    reject(flip(7), /tickets add up to 50/); // Stale sold counter cannot hide a seat.
    run(flip(8)); // Untiered admission counts.
    reject("INSERT INTO ticket_types(event_id,quantity_total) VALUES(8,1)", /tickets add up to 50/);
    assert.equal(run("SELECT count(*) FROM tickets WHERE event_id=4"), '45'); // refusal changes no orders or tickets
    assert.equal(run("SELECT location_type FROM events WHERE id=4"), 'physical');
    console.log('PASS: historical negative controls, combined seat cap, transfers, stale counts, and safe tier edits.');

    load('20261107151000_event_lynk_terminal_start.sql');
    load('20261204041000_event_lynk_claim_no_show.sql');
    load('20261207163000_event_lynk_refund_and_seat_entitlement.sql');
    const seats=id=>run(`SET ROLE service_role; SELECT public.paid_event_lynk_ticket_seats(${id});`);
    assert.equal(run("SELECT NOT has_function_privilege('authenticated','public.paid_event_lynk_ticket_seats(integer)','execute')"), 't');
    assert.equal(seats(6),'','free-only admission retains the host plan');
    run("UPDATE ticket_types SET price_cents=1200 WHERE event_id IN(5,6)");
    assert.equal(seats(6),'50','active sold seats are not double counted');
    assert.equal(seats(5),'49','45 valid tickets on a deactivated tier plus 3 active seats and the host');
    run("UPDATE ticket_types SET is_active=false WHERE event_id=5 AND is_active");
    assert.equal(seats(5),'46','removing the last on-sale tier preserves all issued seats');
    run("UPDATE tickets SET status='refunded' WHERE event_id=5");
    assert.equal(seats(5),'','refunded tickets cannot grant paid room capacity');
    run("INSERT INTO tickets(event_id,purchase_amount_cents,status) VALUES(8,1200,'scanned')");
    assert.equal(seats(8),'50','untiered purchased admissions survive tier removal');
    const fixtures = [11,12,13,14,15,16,17,18,19,20,21,22];
    run(`INSERT INTO video_rooms(uuid) VALUES ${fixtures.map(i => "('" + room(i) + "')").join(',')};
      INSERT INTO events(id,location_type,lynk_room_id) VALUES ${fixtures.map(i => "(" + i + ",'virtual','" + room(i) + "')").join(',')};
      INSERT INTO event_lynk_lifecycle(event_id,room_uuid,state) SELECT id,lynk_room_id,'scheduled' FROM events WHERE id>=11;
      UPDATE events SET start_date=now()-interval '14 min' WHERE id=13;
      UPDATE events SET ticketing_enabled=false WHERE id=14;
      UPDATE events SET location_type='physical' WHERE id=15;
      UPDATE event_lynk_lifecycle SET room_uuid='${room(17)}' WHERE event_id=16;
      UPDATE event_lynk_lifecycle SET live_at=now()-interval '1 min' WHERE event_id=17;
      UPDATE events SET status='cancelled',cancel_reason='owner cancellation',cancelled_at=now() WHERE id=18;`);
    assert.equal(run("SELECT NOT has_function_privilege('authenticated','public.claim_event_lynk_no_show_cancellation(integer)','execute')"), 't');
    run("UPDATE events SET status='postponed' WHERE id=19");
    run("UPDATE events SET end_date=now()-interval '10 minutes' WHERE id IN(20,21,22)");
    run("UPDATE event_lynk_lifecycle SET state='ended' WHERE event_id IN(20,21,22)");
    run("UPDATE event_lynk_lifecycle SET started_by='host' WHERE event_id=21");
    run("UPDATE event_lynk_lifecycle SET live_at=now()-interval '15 minutes' WHERE event_id=22");
    assert.equal(run(claim(20)),'cancelled','claim a room which expired before the first eligible sweep');
    assert.equal(run(claim(20)),'resumed');
    for (const id of [13,14,15,16,17,18,19,21,22]) assert.equal(run(claim(id)), 'not_no_show', 'eligibility guard ' + id);

    // Start acquires/retains the real event lock; the competing no-show must
    // observe the committed live lifecycle, not its earlier scheduled state.
    const winningStart = worker(`BEGIN; ${start(11)} SELECT pg_advisory_xact_lock(614301); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(614301);
    const losingClaim = worker(claim(11));
    assert.match(await winningStart, /"started": true/);
    assert.equal(await losingClaim, 'not_no_show');
    assert.equal(run("SELECT status FROM events WHERE id=11"), 'published');

    const winningClaim = worker(`BEGIN; ${claim(12)} SELECT pg_advisory_xact_lock(614302); SELECT pg_sleep(1); COMMIT;`);
    await waitForLock(614302);
    const losingStart = worker(start(12));
    assert.match(await winningClaim, /^cancelled/);
    assert.equal(JSON.parse(await losingStart).ok, false);
    assert.equal(run(claim(12)), 'resumed');
    assert.equal(run("SELECT cancel_reason FROM events WHERE id=12"), 'The host did not start this Sneaky Lynk within 15 minutes of its start time.');
    console.log('PASS: service-only atomic no-show claim; both race orders, no-charge boundary checks, resumed claim.');
    run(`CREATE TABLE sneaky_subscription_plans(id text PRIMARY KEY,active boolean DEFAULT true, interval text DEFAULT 'month',
      price_cents integer,max_participants integer,stripe_product_id text,stripe_price_id text);
      CREATE TABLE sneaky_subscriptions(id uuid DEFAULT gen_random_uuid(),stripe_subscription_id text,stripe_price_id text);
      INSERT INTO sneaky_subscriptions(stripe_subscription_id,stripe_price_id) VALUES('sub_fixture','price_previous');
      INSERT INTO sneaky_subscription_plans(id,price_cents,max_participants,stripe_product_id,stripe_price_id)
      VALUES('free',0,7,NULL,NULL),('host_25',1500,15,'prod_fixture','price_fixture'),
            ('host_50',2500,999,'prod_tier2',NULL),('untouched',5000,77,NULL,NULL);`);
    const approvedCatalog = '20261204042000_sneaky_lynk_approved_catalog.sql';
    load(approvedCatalog);
    assert.equal(run("SELECT string_agg(id||':'||price_cents||':'||max_participants, ',' ORDER BY id) FROM sneaky_subscription_plans"),
      'free:0:5,host_25:1500:25,host_50:2500:50,untouched:5000:77');
    assert.equal(run("SELECT stripe_product_id||':'||stripe_price_id FROM sneaky_subscription_plans WHERE id='host_25'"), 'prod_fixture:price_fixture');
    assert.equal(run("SELECT stripe_product_id||':'||(stripe_price_id IS NULL) FROM sneaky_subscription_plans WHERE id='host_50'"), 'prod_tier2:true');
    assert.equal(run("SELECT stripe_subscription_id||':'||stripe_price_id FROM sneaky_subscriptions"), 'sub_fixture:price_previous');
    load(approvedCatalog);
    run("UPDATE sneaky_subscription_plans SET active=false WHERE id='host_50'; UPDATE sneaky_subscription_plans SET max_participants=19 WHERE id='host_25'");
    assert.throws(() => load(approvedCatalog), /Expected exactly the three active monthly Sneaky Lynk plan rows/);
    assert.equal(run("SELECT max_participants FROM sneaky_subscription_plans WHERE id='host_25'"), '19');
    console.log('PASS: approved catalog rows only, stable pins, no subscription changes, and atomic drift refusal.');

  } finally {
    query('postgres', 'DROP DATABASE ' + db);
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
