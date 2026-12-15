// node --test apps/mobile/supabase/functions/host-payouts/summary.test.cjs
// Runs the real host-payouts summary with an in-memory database and a stubbed
// Stripe balance, and checks that unconfirmed numbers are flagged rather than
// reported as $0.00 or as a confirmed release.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('../_shared/payment-safety.test.cjs');

function database({ payouts, failTable }) {
  return { from(table) {
    const filters = []; let single = false;
    const run = () => {
      if (table === failTable) return { data: null, error: { message: `${table} unavailable` } };
      const source = table === 'organizer_accounts'
        ? [{ host_id: 'staff', stripe_account_id: 'acct_test', charges_enabled: true, payouts_enabled: true }]
        : table === 'payouts' ? payouts : [];
      let rows = source.filter(r => filters.every(f => f(r)));
      if (table === 'payouts') rows = [...rows].sort((a, b) => String(a.release_at).localeCompare(String(b.release_at)));
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const q = {
      select: () => q, order: () => q, limit: () => q, in: () => q, gte: () => q, lte: () => q, range: () => q,
      eq: (k, v) => { filters.push(r => r[k] === v); return q; },
      not: (k, op, v) => { if (op === 'is' && v === null) filters.push(r => r[k] != null); return q; },
      maybeSingle: async () => { single = true; return run(); },
      single: async () => { single = true; return run(); },
      then: (ok, bad) => Promise.resolve(run()).then(ok, bad),
    };
    return q;
  } };
}

const payouts = [
  { host_id: 'staff', status: 'paid', net_cents: 9000, release_at: '2026-11-01T17:00:00Z', event_id: 1 },
  { host_id: 'staff', status: 'pending', net_cents: 12345, release_at: '2026-12-18T17:00:00Z', event_id: 2 },
  { host_id: 'staff', status: 'pending', net_cents: 500, release_at: null, event_id: 3 },
  { host_id: 'other', status: 'pending', net_cents: 99999, release_at: '2026-12-01T00:00:00Z', event_id: 4 },
];

async function summary({ balance, failTable, stripeThrows } = {}) {
  const h = harness({
    database: database({ payouts, failTable }),
    stripeFetch: async () => {
      if (stripeThrows) throw new Error('network down');
      return Response.json(balance ?? { available: [{ currency: 'usd', amount: 2500 }], pending: [{ currency: 'usd', amount: 700 }], instant_available: [] });
    },
  });
  const response = await h.invoke('host-payouts', { action: 'summary' });
  return { status: response.status, body: await response.json() };
}

test('a readable Stripe balance is reported as verified with the host\'s next dated payout', async () => {
  const { status, body } = await summary();
  assert.equal(status, 200);
  assert.equal(body.balanceVerified, true);
  assert.equal(body.availableBalanceCents, 2500);
  assert.equal(body.pendingBalanceCents, 700);
  assert.equal(body.payoutHistoryVerified, true);
  assert.equal(body.nextPayoutVerified, true);
  assert.equal(body.nextReleaseAt, '2026-12-18T17:00:00Z', 'undated and other hosts\' payouts are skipped');
  assert.equal(body.nextRecordedNetCents, 12345);
});

test('a Stripe error or outage leaves the balance unverified instead of a confirmed $0', async () => {
  for (const scenario of [{ balance: { error: { message: 'account not accessible' } } }, { stripeThrows: true }, { balance: { available: null } }]) {
    const { status, body } = await summary(scenario);
    assert.equal(status, 200);
    assert.equal(body.balanceVerified, false, JSON.stringify(scenario));
  }
});

test('a payouts read failure is flagged and never reported as a scheduled release', async () => {
  const { body } = await summary({ failTable: 'payouts' });
  assert.equal(body.payoutHistoryVerified, false);
  assert.equal(body.nextPayoutVerified, false);
  assert.equal(body.nextReleaseAt, null);
  assert.equal(body.nextRecordedNetCents, null);
});
