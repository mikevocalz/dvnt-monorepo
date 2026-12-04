const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness } = require('../_shared/payment-safety.test.cjs');

const id = '12345678-1234-4234-8234-123456789abc';
const cart = { id, user_id: 'staff', event_id: 133, status: 'paying', stripe_pi_id: 'pi_current' };
const cancelled = {
  cart_id: id, user_id: 'staff', event_id: 133, stripe_payment_intent_id: 'pi_current',
  status: 'payment_failed', checkout_failure_reason: 'checkout_abandoned',
};

async function run(overrides = {}) {
  const tables = {
    carts: [cart], cart_line_items: [], cart_holds: [], tickets: [], order_addons: [],
    orders: [cancelled], ...overrides.tables,
  };
  const queried = [];
  const h = harness({ unauthenticated: overrides.unauthenticated, database: {
    from(table) {
      queried.push(table);
      const predicates = [];
      const result = (single) => {
        const rows = tables[table].filter(row => predicates.every(predicate => predicate(row)));
        if (table === overrides.errorTable || (single && rows.length > 1)) {
          return { data: null, error: { message: 'fixture-only details' } };
        }
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      const q = {
        select: () => q, order: () => q,
        eq(key, value) { predicates.push(row => row[key] === value); return q; },
        gt(key, value) { predicates.push(row => row[key] > value); return q; },
        maybeSingle: async () => result(true),
        then: (resolve, reject) => Promise.resolve(result(false)).then(resolve, reject),
      };
      return q;
    },
  }});
  const response = await h.invoke('get-cart-status', { cartId: id });
  assert.deepEqual(h.requests, [], 'status must not call or change Stripe');
  return { status: response.status, json: await response.json(), queried };
}

test('the exact reconciled cancellation is retryable, without changing saved cart status', async () => {
  const { status, json } = await run();
  assert.equal(status, 200);
  assert.equal(json.cart.retryableCancellation, true);
  assert.equal(json.cart.status, 'paying');
  assert.equal(json.completed, false);
  assert.ok(!JSON.stringify(json).includes('checkout_abandoned'));
});

for (const [field, value] of Object.entries({
  cart_id: 'other', user_id: 'other', event_id: 42, stripe_payment_intent_id: 'pi_old', status: 'paid',
})) test(`a different order ${field} cannot justify restarting checkout`, async () => {
  const { json } = await run({ tables: { orders: [{ ...cancelled, [field]: value }] } });
  assert.equal(json.cart.retryableCancellation, false);
});

for (const reason of ['payment_declined', 'payment_attempt_failed', 'payment_reference_missing', 'technical_failure', null]) {
  test(`payment failure without terminal cancellation proof (${reason}) remains protected`, async () => {
    const { json } = await run({ tables: { orders: [{ ...cancelled, checkout_failure_reason: reason }] } });
    assert.equal(json.cart.retryableCancellation, false);
  });
}

for (const [table, row] of Object.entries({
  tickets: { cart_id: id, user_id: 'staff' },
  order_addons: { cart_id: id },
  cart_holds: { cart_id: id, released: false, expires_at: '2099-01-01T00:00:00.000Z' },
})) test(`existing ${table} blocks a fresh checkout`, async () => {
  const { json, queried } = await run({ tables: { [table]: [row] } });
  assert.equal(json.cart.retryableCancellation, false);
  assert.ok(!queried.includes('orders'));
});

for (const table of ['orders', 'order_addons']) test(`a failed ${table} read is not proof of cancellation`, async () => {
  const { json } = await run({ errorTable: table });
  assert.equal(json.cart.retryableCancellation, false);
  assert.ok(!JSON.stringify(json).includes('fixture-only'));
});

test('ambiguous order evidence does not allow a retry', async () => {
  const { json } = await run({ tables: { orders: [cancelled, cancelled] } });
  assert.equal(json.cart.retryableCancellation, false);
});

test('a completed order stays complete', async () => {
  const { json, queried } = await run({ tables: { carts: [{ ...cart, status: 'completed' }] } });
  assert.equal(json.completed, true);
  assert.equal(json.cart.retryableCancellation, false);
  assert.ok(!queried.includes('orders'));
});

test('another buyer cannot read order recovery status', async () => {
  const { status, queried } = await run({ tables: { carts: [{ ...cart, user_id: 'other' }] } });
  assert.equal(status, 404);
  assert.deepEqual(queried, ['carts']);
});
