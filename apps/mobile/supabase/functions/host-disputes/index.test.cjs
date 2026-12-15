// node --test apps/mobile/supabase/functions/host-disputes/index.test.cjs
// Runs the real host-disputes handler with an in-memory database and a stubbed
// Stripe API, and checks that a dispute list is only reported complete when
// every source answered.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('../_shared/payment-safety.test.cjs');

function database({ tables, failTable } = {}) {
  return { from(table) {
    const filters = []; let single = false; let limit = Infinity; const orders = [];
    const run = () => {
      if (table === failTable) return { data: null, error: { message: `${table} unavailable` } };
      let rows = (tables[table] || []).filter(r => filters.every(f => f(r)));
      if (orders.length) rows = [...rows].sort((a, b) => {
        for (const [k, asc] of orders) { if (a[k] !== b[k]) return (a[k] < b[k] ? -1 : 1) * (asc ? 1 : -1); }
        return 0;
      });
      rows = rows.slice(0, limit);
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const q = {
      select: () => q, not: () => q,
      order: (k, o) => { orders.push([k, o?.ascending !== false]); return q; },
      // Keyset filter as the handler writes it: created_at.lt."T",and(created_at.eq."T",id.lt."I")
      or: expr => {
        const m = /^created_at\.lt\."([^"]+)",and\(created_at\.eq\."\1",id\.lt\."([^"]+)"\)$/.exec(expr);
        assert.ok(m, `unexpected or() filter: ${expr}`);
        filters.push(r => r.created_at < m[1] || (r.created_at === m[1] && String(r.id) < m[2]));
        return q;
      },
      eq: (k, v) => { filters.push(r => r[k] === v); return q; },
      in: (k, vs) => { filters.push(r => vs.includes(r[k])); return q; },
      limit: n => { limit = n; return q; },
      maybeSingle: async () => { single = true; return run(); },
      single: async () => { single = true; return run(); },
      then: (ok, bad) => Promise.resolve(run()).then(ok, bad),
    };
    return q;
  } };
}

const due = Math.floor(Date.parse('2026-12-20T23:59:59Z') / 1000);
const platformDispute = { id: 'du_order', status: 'needs_response', amount: 4250, currency: 'usd', reason: 'product_not_received', created: 1765000000, evidence_details: { due_by: due } };

function setup({ orders, orgAccount = { host_id: 'staff', stripe_account_id: 'acct_test' }, connected = { data: [], has_more: false }, perIntent, failTable, stripeThrows, intentDelay } = {}) {
  const tables = {
    organizer_accounts: orgAccount ? [orgAccount] : [],
    events: [{ id: 7, host_id: 'staff' }, { id: 8, host_id: 'someone-else' }],
    orders: orders ?? [{ id: 'ord_1', event_id: 7, status: 'disputed', total_cents: 4250, created_at: '2026-12-01T00:00:00Z', stripe_payment_intent_id: 'pi_1', events: { title: 'Fixture Night' } }],
  };
  const stripeCalls = [];
  const h = harness({
    database: database({ tables, failTable }),
    stripeFetch: async (url, init) => {
      stripeCalls.push({ url, account: init.headers['Stripe-Account'] || null });
      if (stripeThrows) throw new Error('network down');
      if (url.includes('payment_intent=')) {
        if (intentDelay) await intentDelay(new URL(url).searchParams.get('payment_intent'));
        if (typeof perIntent === 'function') return Response.json(perIntent(new URL(url).searchParams.get('payment_intent')));
        return Response.json(perIntent ?? { data: [platformDispute], has_more: false });
      }
      return Response.json(typeof connected === 'function' ? connected(new URL(url).searchParams.get('starting_after')) : connected);
    },
  });
  return { h, stripeCalls };
}

async function list(f, cursor) {
  const response = await f.h.invoke('host-disputes', { action: 'list', ...(cursor === undefined ? {} : { cursor }) });
  return { status: response.status, body: await response.json() };
}

test('a matched order and a complete Stripe listing report a verified, complete queue', async () => {
  const f = setup();
  const { status, body } = await list(f);
  assert.equal(status, 200);
  assert.equal(body.coverageIncomplete, false);
  assert.equal(body.data.length, 1);
  const [d] = body.data;
  assert.equal(d.id, 'du_order');
  assert.equal(d.providerVerified, true);
  assert.equal(d.orderId, 'ord_1');
  assert.equal(d.amountCents, 4250);
  assert.equal(d.actionRequired, true);
  assert.equal(d.evidenceDueBy, '2026-12-20T23:59:59.000Z');
  assert.equal(d.resolvedAt, null, 'never invents a resolution date');
  assert.ok(f.stripeCalls.some(c => c.account === 'acct_test'), 'connected account is listed');
  assert.equal(body.hasMore, false);
  assert.equal(body.cursor, undefined);
});

test('an order Stripe cannot match is unverified and marks the queue incomplete', async () => {
  const f = setup({ perIntent: { data: [] } });
  const { body } = await list(f);
  assert.equal(body.coverageIncomplete, true);
  const [d] = body.data;
  assert.equal(d.providerVerified, false);
  assert.equal(d.status, 'unverified', 'no fabricated Stripe status');
  assert.equal(d.amountCents, null, 'the order total is not reported as the disputed amount');
  assert.equal(d.currency, null);
  assert.equal(d.reason, null, 'no fabricated reason');
  assert.equal(d.actionRequired, false);
  assert.equal(d.evidenceDueBy, null);
  assert.equal(d.orderId, 'ord_1');
});

test('payment-intent lookups go to the platform account, where destination-charge disputes live', async () => {
  const f = setup();
  await list(f);
  const piCalls = f.stripeCalls.filter(c => c.url.includes('payment_intent='));
  assert.equal(piCalls.length, 1);
  assert.equal(piCalls[0].account, null, 'no Stripe-Account header');
  assert.ok(piCalls[0].url.includes('payment_intent=pi_1'));
});

test('a dispute found on both accounts is listed once', async () => {
  const { body } = await list(setup({ connected: { data: [platformDispute], has_more: false } }));
  assert.deepEqual(body.data.map(d => d.id), ['du_order']);
  assert.equal(body.data[0].orderId, 'ord_1', 'the order link is kept');
});

test('a Stripe error object or network failure never yields a complete list', async () => {
  for (const scenario of [{ perIntent: { error: { message: 'rate limited' } } }, { stripeThrows: true }]) {
    const { body } = await list(setup(scenario));
    assert.equal(body.coverageIncomplete, true, JSON.stringify(scenario));
  }
  const { body } = await list(setup({ orders: [], connected: { error: { message: 'no access' } } }));
  assert.equal(body.data.length, 0);
  assert.equal(body.coverageIncomplete, true, 'an empty list after a Stripe error is not a verified empty list');
});

test('connected-account disputes page with starting_after until Stripe has no more', async () => {
  const pages = { '': { data: [{ ...platformDispute, id: 'du_direct1', status: 'appeal_needs_response' }], has_more: true },
    du_direct1: { data: [{ ...platformDispute, id: 'du_direct2', status: 'won' }], has_more: false } };
  const f = setup({ orders: [], connected: after => pages[after ?? ''] });
  const first = (await list(f)).body;
  assert.equal(first.hasMore, true);
  assert.equal(first.coverageIncomplete, false, 'more pages is not a failure');
  assert.equal(first.data[0].actionRequired, true, 'appeals that need a response are actionable');
  assert.equal(first.data[0].orderId, null);
  const second = (await list(f, first.cursor)).body;
  assert.deepEqual(second.data.map(d => d.id), ['du_direct2']);
  assert.equal(second.hasMore, false);
  assert.equal(second.cursor, undefined);
  assert.ok(f.stripeCalls.some(c => c.url.includes('starting_after=du_direct1')));
});

test('disputed orders page by (created_at, id) without gaps or repeats', async () => {
  const orders = Array.from({ length: 60 }, (_, i) => ({
    id: `ord_${String(i).padStart(3, '0')}`, event_id: 7, status: 'disputed', total_cents: 1000,
    // Pairs share a timestamp so the id tiebreak is exercised.
    created_at: `2026-11-${String(1 + Math.floor(i / 2)).padStart(2, '0')}T00:00:00Z`,
    stripe_payment_intent_id: `pi_${i}`, events: { title: 'Fixture Night' },
  }));
  const f = setup({ orders, perIntent: pi => ({ data: [{ ...platformDispute, id: `du_${pi.slice(3)}`, payment_intent: pi }], has_more: false }) });
  const seen = [];
  let cursor, pagesRead = 0;
  do {
    const { status, body } = await list(f, cursor);
    assert.equal(status, 200);
    assert.ok(body.data.length <= 25, 'page size is bounded');
    seen.push(...body.data.map(d => d.orderId));
    assert.equal(body.coverageIncomplete, false);
    cursor = body.hasMore ? body.cursor : undefined;
    pagesRead++;
  } while (cursor && pagesRead < 10);
  assert.equal(pagesRead, 3);
  assert.equal(new Set(seen).size, 60, 'every order exactly once');
  assert.equal(seen.length, 60);
});

test('a malformed or injected cursor is rejected, not treated as page one', async () => {
  for (const bad of ['not json', JSON.stringify({ orders: { createdAt: '2026-01-01T00:00:00Z,id.gt.0', id: 'x' }, stripe: 'done' }),
    JSON.stringify({ orders: 'done', stripe: 'ch_123' }), 42]) {
    assert.equal((await list(setup(), bad)).status, 400, String(bad));
  }
});

test('no disputed orders and an empty connected listing is a verified empty queue', async () => {
  const { body } = await list(setup({ orders: [] }));
  assert.deepEqual(body.data, []);
  assert.equal(body.coverageIncomplete, false);
});

test('an organizer without a connected Stripe account gets their local cases, not a 403', async () => {
  const f = setup({ orgAccount: null, orders: [] });
  const { status, body } = await list(f);
  assert.equal(status, 200);
  assert.equal(body.coverageIncomplete, false);
  assert.ok(!f.stripeCalls.some(c => c.account), 'no connected-account call without an account');
});

test('a database read failure is an error, never an empty list', async () => {
  for (const table of ['events', 'orders', 'organizer_accounts']) {
    const { status } = await list(setup({ failTable: table }));
    assert.equal(status, 500, table);
  }
});

test('only the signed-in host\'s events are read', async () => {
  const f = setup({ orders: [{ id: 'other', event_id: 8, status: 'disputed', total_cents: 1, created_at: '2026-12-01T00:00:00Z', stripe_payment_intent_id: 'pi_x' }] });
  const { body } = await list(f);
  assert.equal(body.data.length, 0);
});

test('payment-intent lookups run at most five at a time and keep order and per-order failures', async () => {
  const orders = Array.from({ length: 25 }, (_, i) => ({
    id: `ord_${String(i).padStart(2, '0')}`, event_id: 7, status: 'disputed', total_cents: 1000,
    created_at: `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00Z`,
    stripe_payment_intent_id: `pi_${i}`, events: { title: 'Fixture Night' },
  }));
  let inFlight = 0, peak = 0;
  const f = setup({
    orders,
    // Later intents answer sooner, so completion order differs from page order.
    intentDelay: async pi => { inFlight++; peak = Math.max(peak, inFlight); await new Promise(r => setTimeout(r, 30 - Number(pi.slice(3)))); inFlight--; },
    perIntent: pi => pi === 'pi_7' ? { error: { message: 'rate limited' } } : { data: [{ ...platformDispute, id: `du_${pi.slice(3)}` }], has_more: false },
  });
  const started = Date.now();
  const { status, body } = await list(f);
  assert.equal(status, 200);
  assert.equal(peak, 5, 'five lookups in flight, never more');
  assert.ok(Date.now() - started < 25 * 30, 'lookups overlap instead of running one by one');
  assert.deepEqual(body.data.map(d => d.orderId).sort(), orders.map(o => o.id), 'one row per order, none dropped or doubled');
  for (const d of body.data.filter(x => x.status !== 'unverified')) assert.equal(d.id, `du_${Number(d.orderId.slice(4))}`, `${d.orderId} keeps its own dispute`);
  const failed = body.data.find(d => d.orderId === 'ord_07');
  assert.equal(failed.status, 'unverified', 'a failed lookup stays attached to its own order');
  assert.equal(body.data.find(d => d.orderId === 'ord_08').id, 'du_8', 'neighbours keep their own dispute');
  assert.equal(body.coverageIncomplete, true);
});
