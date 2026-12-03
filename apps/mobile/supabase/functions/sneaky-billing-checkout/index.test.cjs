// sneaky-billing-checkout must never start a second Stripe subscription while
// one is live or still being paid for, and every Stripe write it makes carries
// an Idempotency-Key that a retry of the same attempt repeats.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const SOURCE = path.join(__dirname, 'index.ts');
const USER = 'user-1';
const PLANS = {
  host_25: { id: 'host_25', name: 'Host 25', price_cents: 1500, interval: 'month', stripe_price_id: 'price_t1', stripe_product_id: 'prod_t1' },
  host_50: { id: 'host_50', name: 'Host 50', price_cents: 2500, interval: 'month', stripe_price_id: 'price_t2', stripe_product_id: 'prod_t2' },
};

/** One loaded copy of the function with a fake database and a fake Stripe. */
function harness({ existing = null, customer = 'cus_1', plans = PLANS } = {}) {
  let handler;
  const stripe = [];
  const orders = [];
  const db = {
    from(table) {
      const filters = {};
      let insert = null;
      const read = () => {
        if (table === 'sneaky_subscription_plans') return plans[filters.id] ?? null;
        if (table === 'sneaky_subscriptions') return existing;
        if (table === 'stripe_customers') return customer ? { stripe_customer_id: customer } : null;
        if (table === 'orders') return orders.find((o) => o.stripe_checkout_session_id === filters.stripe_checkout_session_id) ?? null;
        return null;
      };
      const q = {
        select: () => q,
        eq: (key, value) => { filters[key] = value; return q; },
        is: () => q,
        update: () => q,
        upsert: async () => ({ error: null }),
        insert: async (row) => { insert = row; if (table === 'orders') orders.push(row); return { error: null }; },
        single: async () => ({ data: read(), error: null }),
        maybeSingle: async () => ({ data: read(), error: null }),
        then: (resolve, reject) => Promise.resolve({ data: insert, error: null }).then(resolve, reject),
      };
      return q;
    },
  };
  const fetch = async (url, init = {}) => {
    const endpoint = String(url).replace('https://api.stripe.com/v1', '');
    const method = init.method ?? 'GET';
    if (method === 'POST') {
      stripe.push({ endpoint, key: init.headers['Idempotency-Key'], body: new URLSearchParams(init.body) });
    }
    if (method === 'GET' && endpoint.startsWith('/subscriptions/')) {
      return Response.json({ id: 'sub_1', items: { data: [{ id: 'si_1', price: { id: 'price_t1' } }] } });
    }
    if (endpoint.startsWith('/subscriptions/')) {
      return Response.json({ id: 'sub_1', status: 'active', items: { data: [{ price: { id: 'price_t2' } }] } });
    }
    if (endpoint === '/checkout/sessions') return Response.json({ id: 'cs_1', url: 'https://checkout.test/cs_1' });
    if (endpoint === '/customers') return Response.json({ id: 'cus_new' });
    if (endpoint === '/products') return Response.json({ id: 'prod_new' });
    if (endpoint === '/prices') return Response.json({ id: 'price_new' });
    return Response.json({ error: { message: `unexpected ${endpoint}` } });
  };
  const source = ts.transpileModule(fs.readFileSync(SOURCE, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: {}, Response, Request, URLSearchParams, crypto, fetch,
    console: { log() {}, error() {}, warn() {} },
    Deno: { env: { get: () => 'test' }, serve: (fn) => { handler = fn; } },
    require: (name) => {
      if (name.includes('supabase-js')) return { createClient: () => db };
      if (name.endsWith('verify-session.ts')) return { verifySession: async () => USER };
      throw new Error(`unexpected import ${name}`);
    },
  });
  return {
    stripe,
    orders,
    async call(body) {
      const res = await handler(new Request('http://test', { method: 'POST', body: JSON.stringify(body) }));
      return res.json();
    },
  };
}

const an = (word) => (/^[aeiu]/.test(word) ? `an ${word}` : `a ${word}`);
const sub = (status, extra = {}) => ({ status, plan_id: 'host_25', stripe_subscription_id: 'sub_1', ...extra });
const REQUEST = '7f3c1a2e-8b4d-4c1f-9a7e-2d5b6c7e8f90';

for (const status of ['past_due', 'incomplete', 'unpaid']) {
  for (const plan_id of ['host_25', 'host_50']) {
    test(`${an(status)} subscription blocks a new ${plan_id} subscription`, async () => {
      const h = harness({ existing: sub(status) });
      const body = await h.call({ plan_id, request_id: REQUEST });
      assert.equal(body.code, 'subscription_payment_pending');
      assert.match(body.error, /payment/);
      assert.equal(body.url, undefined);
      assert.deepEqual(h.stripe, [], 'no Stripe write of any kind');
    });
  }
}

for (const status of ['active', 'trialing']) {
  test(`${an(status)} subscription to the same plan is refused, not sold again`, async () => {
    const h = harness({ existing: sub(status) });
    const body = await h.call({ plan_id: 'host_25', request_id: REQUEST });
    assert.equal(body.code, 'already_subscribed');
    assert.deepEqual(h.stripe, []);
  });

  test(`${an(status)} subscription changes price in place instead of opening a checkout`, async () => {
    const h = harness({ existing: sub(status) });
    const body = await h.call({ plan_id: 'host_50', request_id: REQUEST });
    assert.equal(body.updated, true);
    assert.deepEqual(h.stripe.map((r) => r.endpoint), ['/subscriptions/sub_1']);
    assert.equal(h.stripe[0].body.get('items[0][price]'), 'price_t2');
  });
}

test('a live plan with no Stripe subscription to change is refused', async () => {
  const h = harness({ existing: sub('active', { stripe_subscription_id: null }) });
  const body = await h.call({ plan_id: 'host_50', request_id: REQUEST });
  assert.equal(body.code, 'already_subscribed');
  assert.deepEqual(h.stripe, []);
});

for (const status of ['canceled', 'incomplete_expired']) {
  test(`${an(status)} subscription allows a new checkout`, async () => {
    const h = harness({ existing: sub(status) });
    const body = await h.call({ plan_id: 'host_50', request_id: REQUEST });
    assert.equal(body.url, 'https://checkout.test/cs_1');
    assert.deepEqual(h.stripe.map((r) => r.endpoint), ['/checkout/sessions']);
  });
}

test('a retried checkout repeats its key, so Stripe returns the same session and one order', async () => {
  const h = harness();
  await h.call({ plan_id: 'host_25', request_id: REQUEST });
  await h.call({ plan_id: 'host_25', request_id: REQUEST });
  const [first, second] = h.stripe;
  assert.equal(first.key, `sneaky-checkout:${USER}:host_25:price_t1:${REQUEST}`);
  assert.equal(second.key, first.key);
  assert.equal(h.orders.length, 1, 'one pending order for one session');
});

test('a new attempt or another plan gets a new checkout key', async () => {
  const h = harness();
  await h.call({ plan_id: 'host_25', request_id: REQUEST });
  await h.call({ plan_id: 'host_25', request_id: 'a1b2c3d4-0000-4000-8000-000000000001' });
  await h.call({ plan_id: 'host_50', request_id: REQUEST });
  assert.equal(new Set(h.stripe.map((r) => r.key)).size, 3);
});

test('a retried plan change repeats its key; changing back later is a new key', async () => {
  const h = harness({ existing: sub('active') });
  await h.call({ plan_id: 'host_50', request_id: REQUEST });
  await h.call({ plan_id: 'host_50', request_id: REQUEST });
  assert.equal(h.stripe[0].key, `sneaky-plan-change:${USER}:sub_1:host_25:host_50:${REQUEST}`);
  assert.equal(h.stripe[1].key, h.stripe[0].key);
  await h.call({ plan_id: 'host_50', request_id: 'a1b2c3d4-0000-4000-8000-000000000002' });
  assert.notEqual(h.stripe[2].key, h.stripe[0].key);
});

test('every Stripe write carries a key; one-time setup keys are stable across retries', async () => {
  const unseeded = { host_25: { ...PLANS.host_25, stripe_price_id: null, stripe_product_id: null } };
  const keys = [];
  for (let i = 0; i < 2; i++) {
    const h = harness({ customer: null, plans: unseeded });
    await h.call({ plan_id: 'host_25', request_id: REQUEST });
    assert.deepEqual(h.stripe.map((r) => r.endpoint), ['/customers', '/products', '/prices', '/checkout/sessions']);
    for (const r of h.stripe) assert.ok(r.key, `${r.endpoint} has an Idempotency-Key`);
    keys.push(h.stripe.map((r) => r.key));
  }
  assert.deepEqual(keys[1], keys[0]);
  assert.deepEqual(keys[0].slice(0, 3), [
    `sneaky-customer:${USER}`,
    'sneaky-product:host_25',
    'sneaky-price:host_25:prod_new:1500:month',
  ]);
});

test('a missing or malformed request id still sends a key, unique to that call', async () => {
  const h = harness();
  await h.call({ plan_id: 'host_25' });
  await h.call({ plan_id: 'host_25', request_id: 'x' });
  const [a, b] = h.stripe.map((r) => r.key);
  assert.match(a, /^sneaky-checkout:user-1:host_25:price_t1:[0-9a-f-]{36}$/);
  assert.notEqual(a, b);
  assert.ok(!b.endsWith(':x'));
});

test('plan ids outside the two paid plans are refused before any Stripe call', async () => {
  const h = harness();
  const body = await h.call({ plan_id: 'sneaky_access', request_id: REQUEST });
  assert.match(body.error, /Invalid plan_id/);
  assert.deepEqual(h.stripe, []);
});
