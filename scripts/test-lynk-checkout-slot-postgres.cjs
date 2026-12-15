#!/usr/bin/env node
// Uses only a new database on a caller-provided local disposable PG socket.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync, execFile } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { promisify } = require('node:util');
const { join } = require('node:path');

const socket = process.env.LYNK_CHECKOUT_TEST_SOCKET;
assert.ok(socket?.startsWith('/'), 'set LYNK_CHECKOUT_TEST_SOCKET to a disposable local PostgreSQL socket');
const bin = process.env.LYNK_CHECKOUT_TEST_PSQL ?? 'psql';
const db = 'lynk_checkout_' + randomUUID().replaceAll('-', '');
const args = (database) => ['-X', '--no-password', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-d', database];
const query = (database, sql) => execFileSync(bin, [...args(database), '-c', sql], { encoding: 'utf8' }).trim();
const run = (sql) => query(db, sql);
const race = async (query, repeats = 8) => Promise.all(Array.from({ length: repeats }, () =>
  promisify(execFile)(bin, [...args(db), '-c', query]).then(({ stdout }) => stdout.trim())));
const migration = readFileSync(join(__dirname, '../apps/mobile/supabase/migrations/20261204035000_sneaky_checkout_slots.sql'), 'utf8');

async function main() {
  query('postgres', 'CREATE DATABASE ' + db);
  try {
    // Safe reruns: Supabase-compatible roles exist once in this disposable cluster.
    for (const [role, config] of [['anon','NOLOGIN'], ['authenticated','NOLOGIN'], ['service_role','NOLOGIN BYPASSRLS']]) {
      if (query('postgres', `SELECT count(*) FROM pg_roles WHERE rolname='${role}'`) === '0') {
        query('postgres', `CREATE ROLE ${role} ${config}`);
      }
    }
    run(`CREATE TABLE public.orders(
      user_id text, type text, status text, subtotal_cents int, total_cents int CHECK (total_cents < 3000),
      fee_policy_version text, stripe_checkout_session_id text
    ); GRANT INSERT, SELECT ON public.orders TO service_role;`);
    execFileSync(bin, args(db), { input: migration, stdio: ['pipe', 'pipe', 'pipe'] });

    assert.equal(run(`SELECT
      NOT has_table_privilege('anon','public.sneaky_checkout_slots','SELECT')
      AND NOT has_table_privilege('authenticated','public.sneaky_checkout_slots','INSERT')
      AND NOT has_function_privilege('authenticated','public.record_sneaky_checkout_session(text,uuid,text,integer)','EXECUTE')
      AND NOT has_function_privilege('anon','public.record_sneaky_checkout_session(text,uuid,text,integer)','EXECUTE')`), 't');

    const holds = await race(`SET ROLE service_role;
      INSERT INTO public.sneaky_checkout_slots(host_id,plan_id,attempt_id,stripe_customer_id,stripe_price_id)
      VALUES('host-race','host_25','attempt-123','cus_fixture','price_fixture') ON CONFLICT(host_id) DO NOTHING RETURNING slot_id`);
    assert.equal(holds.filter(Boolean).length, 1);
    const slot = holds.find(Boolean);
    const record = (session, cents = 1499) => `SET ROLE service_role;
      SELECT public.record_sneaky_checkout_session('host-race','${slot}','${session}',${cents})`;
    assert.throws(() => run(record('cs_rollback', 3000)));
    assert.equal(run("SELECT stripe_session_id IS NULL FROM public.sneaky_checkout_slots WHERE host_id='host-race'"), 't');
    assert.deepEqual(await race(record('cs_fixture')), Array(8).fill('t'));
    assert.equal(run("SELECT count(*) FROM public.orders WHERE stripe_checkout_session_id='cs_fixture'"), '1');
    assert.equal(run(record('cs_wrong')), 'f');
    assert.equal(run(`SELECT public.record_sneaky_checkout_session('not-the-owner','${slot}','cs_fixture',1499)`), 'f');
    assert.equal(run(`SELECT public.record_sneaky_checkout_session('host-race','${randomUUID()}','cs_fixture',1499)`), 'f');
    assert.equal(run("SELECT count(*) FROM public.orders"), '1');
    console.log('PASS: role separation, concurrent slot claims and provider result replays, stale binding, and atomic rollback.');
  } finally {
    query('postgres', 'DROP DATABASE ' + db);
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
