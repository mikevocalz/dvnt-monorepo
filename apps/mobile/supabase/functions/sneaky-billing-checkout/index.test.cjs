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
function harness({ existing = null, customer = 'cus_1', plans = PLANS, priceOverrides = {}, legacy = [], providerSubscriptions = [], slotError = false, dropNextResponse = false } = {}) {
  let handler;
  const stripe = [];
  const orders = [];
  const sessions = new Map();
  const sessionKeys = new Map();
  let slot;
  let writes = 0;
  const db = {
    async rpc(name, body) {
      if (name !== 'record_sneaky_checkout_session') throw new Error(`unknown rpc ${name}`);
      if (!slot || slot.host_id !== body.p_host || slot.slot_id !== body.p_slot) return { data: false };
      if (slot.stripe_session_id && slot.stripe_session_id !== body.p_session) return { data: false };
      if (!slot.stripe_session_id) {
        slot = { ...slot, stripe_session_id: body.p_session };
        orders.push({ stripe_checkout_session_id: body.p_session });
      }
      return { data: true };
    },
    from(table) {
      const filters = {};
      let insert = null;
      let pendingWrite;
      let deleting = false;
      const slotMatches = () => slot && Object.entries(filters).every(([k, v]) => slot[k] === v);
      const read = () => {
        if (table === 'sneaky_subscription_plans') return plans[filters.id] ?? null;
        if (table === 'sneaky_subscriptions') return existing;
        if (table === 'stripe_customers') return customer ? { stripe_customer_id: customer } : null;
        if (table === 'sneaky_checkout_slots') return slotMatches() ? slot : null;
        if (table === 'orders') return orders.find((o) => o.stripe_checkout_session_id === filters.stripe_checkout_session_id) ?? null;
        return null;
      };
      const q = {
        select: () => q,
        eq: (key, value) => { filters[key] = value; return q; },
        is: () => q,
        update: (row) => { pendingWrite = row; return q; },
        delete: () => { deleting = true; return q; },
        upsert: (row) => {
          if (table !== 'sneaky_checkout_slots') return Promise.resolve({ error: null });
          if (slotError) return { select: () => ({ maybeSingle: async () => ({ error: 'missing table' }) }) };
          let claimed;
          if (!slot) {
            slot = { ...row, slot_id: `slot-${++writes}`, created_at: new Date().toISOString(), stripe_session_id: null };
            claimed = slot;
          }
          return { select: () => ({ maybeSingle: async () => ({ data: claimed ?? null }) }) };
        },
        insert: async (row) => { insert = row; if (table === 'orders') orders.push(row); return { error: null }; },
        single: async () => ({ data: read(), error: null }),
        maybeSingle: async () => ({ data: read(), error: null }),
        then: (resolve, reject) => {
          if (table === 'sneaky_checkout_slots' && slotMatches()) {
            if (deleting) slot = undefined;
            else slot = { ...slot, ...pendingWrite };
          }
          return Promise.resolve({ data: insert, error: null }).then(resolve, reject);
        },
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
    if (method === 'GET' && endpoint.startsWith('/prices/')) {
      const id = endpoint.split('/').at(-1);
      const plan = Object.values(PLANS).find(p => p.stripe_price_id === id);
      if (!plan) return Response.json({ error: { message: 'unknown price' } }, { status: 404 });
      return Response.json({ id, active: true, currency: 'usd', unit_amount: plan.price_cents,
        product: plan.stripe_product_id, type: 'recurring', recurring: { interval: 'month', interval_count: 1 },
        ...priceOverrides });
    }
    if (method === 'GET' && endpoint.startsWith('/checkout/sessions?')) return Response.json({
      has_more: false, data: [...legacy, ...[...sessions.values()].filter(s => s.status === 'open')],
    });
    if (method === 'GET' && endpoint.startsWith('/checkout/sessions/')) {
      return Response.json(sessions.get(endpoint.split('/').at(-1)) ?? { error: { message: 'unknown session' } });
    }
    if (method === 'GET' && endpoint.startsWith('/subscriptions?')) {
      return Response.json({ has_more: false, data: providerSubscriptions });
    }
    if (method === 'GET' && endpoint.startsWith('/subscriptions/')) {
      return Response.json({ id: 'sub_1', items: { data: [{ id: 'si_1', price: { id: 'price_t1' } }] } });
    }
    if (endpoint.startsWith('/subscriptions/')) {
      return Response.json({ id: 'sub_1', status: 'active', items: { data: [{ price: { id: 'price_t2' } }] } });
    }
    if (endpoint === '/checkout/sessions') {
      const key = init.headers['Idempotency-Key'];
      let id = sessionKeys.get(key);
      if (!id) {
        id = `cs_${sessionKeys.size + 1}`;
        sessionKeys.set(key, id);
        const b = new URLSearchParams(init.body);
        sessions.set(id, {
          id, url: `https://checkout.test/${id}`, status: 'open', mode: 'subscription',
          customer: b.get('customer'),
          metadata: Object.fromEntries(['type','user_id','plan_id','checkout_slot_id'].map(k => [k, b.get(`metadata[${k}]`)])),
        });
      }
      if (dropNextResponse) {
        dropNextResponse = false;
        throw new Error('lost provider response after create');
      }
      return Response.json(sessions.get(id));
    }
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
    sessions,
    expire(id) { sessions.get(id).status = 'expired'; },
    finish(id) { sessions.get(id).status = 'complete'; },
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

test('sequential retries and separate tabs use the existing payable link', async () => {
  const h = harness();
  const first = await h.call({ plan_id: 'host_25', request_id: REQUEST });
  const second = await h.call({ plan_id: 'host_25', request_id: 'another-tab' });
  assert.equal(first.session_id, second.session_id);
  assert.match(h.stripe[0].key, /^sneaky-checkout-slot:/);
  assert.equal(h.stripe.length, 1);
  assert.equal(h.orders.length, 1);
});

test('different plans racing cannot create two payable links', async () => {
  const h = harness();
  const results = await Promise.all([
    h.call({ plan_id: 'host_25', request_id: REQUEST }),
    h.call({ plan_id: 'host_50', request_id: 'another-tab' }),
  ]);
  assert.equal(results.filter(r => r.url).length, 1);
  assert.equal(results.filter(r => r.code === 'checkout_pending').length, 1);
  assert.equal(h.sessions.size, 1);
});

test('same-plan requests racing use one provider idempotency key', async () => {
  const h = harness();
  const results = await Promise.all([
    h.call({ plan_id: 'host_25', request_id: REQUEST }),
    h.call({ plan_id: 'host_25', request_id: 'another-tab' }),
  ]);
  assert.equal(new Set(results.map(r => r.session_id)).size, 1);
  assert.equal(h.sessions.size, 1);
  assert.equal(new Set(h.stripe.map(r => r.key)).size, 1);
  assert.equal(h.orders.length, 1);
});

test('lost provider response recovers the same session, even after changing tabs', async () => {
  const h = harness({ dropNextResponse: true });
  assert.equal((await h.call({ plan_id: 'host_25', request_id: REQUEST })).url, undefined);
  const r = await h.call({ plan_id: 'host_25', request_id: 'another-tab' });
  assert.equal(r.session_id, 'cs_1');
  assert.equal(h.sessions.size, 1);
});

test('a verified expired session permits a new slot while a completed session does not', async () => {
  const h = harness();
  const first = await h.call({ plan_id: 'host_25', request_id: REQUEST });
  h.expire(first.session_id);
  const second = await h.call({ plan_id: 'host_50', request_id: 'another-tab' });
  assert.equal(second.session_id, 'cs_2');
  h.finish(second.session_id);
  assert.equal((await h.call({ plan_id: 'host_25', request_id: 'third-tab' })).code, 'checkout_pending');
  assert.equal(h.sessions.size, 2);
});

test('pre-migration open checkout and webhook lag fail closed', async () => {
  for (const input of [
    { legacy: [{ mode: 'subscription', metadata: { type: 'sneaky_subscription' } }] },
    { providerSubscriptions: [{ status: 'active', metadata: { plan_id: 'host_25' } }] },
  ]) {
    const h = harness(input);
    assert.equal((await h.call({ plan_id: 'host_25', request_id: REQUEST })).code, 'checkout_pending');
    assert.deepEqual(h.stripe, []);
  }
});

test('missing slot migration prevents a provider checkout', async () => {
  const h = harness({ slotError: true });
  const r = await h.call({ plan_id: 'host_25', request_id: REQUEST });
  assert.match(r.error, /reservation unavailable/);
  assert.deepEqual(h.stripe, []);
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

test('a valid checkout still provisions a customer only with a stable idempotency key', async () => {
  const keys = [];
  for (let i = 0; i < 2; i++) {
    const h = harness({ customer: null });
    await h.call({ plan_id: 'host_25', request_id: REQUEST });
    assert.deepEqual(h.stripe.map((r) => r.endpoint), ['/customers', '/checkout/sessions']);
    for (const r of h.stripe) assert.ok(r.key, `${r.endpoint} has an Idempotency-Key`);
    keys.push(h.stripe[0].key);
  }
  assert.deepEqual(keys, [`sneaky-customer:${USER}`, `sneaky-customer:${USER}`]);
});

test('missing or wrong provider price never creates a product, price, customer, or checkout', async () => {
  for (const input of [
    { plans: { ...PLANS, host_25: { ...PLANS.host_25, stripe_price_id: null } } },
    { plans: { ...PLANS, host_25: { ...PLANS.host_25, price_cents: 1499 } } },
    { priceOverrides: { id: 'price_other' } },
    { priceOverrides: { active: false } },
    { priceOverrides: { currency: 'cad' } },
    { priceOverrides: { unit_amount: 1499 } },
    { priceOverrides: { recurring: { interval: 'year', interval_count: 1 } } },
    { priceOverrides: { recurring: { interval: 'month', interval_count: 2 } } },
    { priceOverrides: { type: 'one_time' } },
    { priceOverrides: { product: 'prod_other' } },
  ]) {
    const h = harness({ ...input, customer: null });
    const denied = await h.call({ plan_id: 'host_25', request_id: REQUEST });
    assert.equal(denied.code, 'plan_unavailable', JSON.stringify(input));
    assert.deepEqual(h.stripe, []);
  }
});

test('legacy clients without a valid request id reuse the same provider session', async () => {
  const h = harness();
  const a = await h.call({ plan_id: 'host_25' });
  const b = await h.call({ plan_id: 'host_25', request_id: 'x' });
  assert.equal(a.session_id, b.session_id);
  assert.equal(h.stripe.length, 1);
});

test('plan ids outside the two paid plans are refused before any Stripe call', async () => {
  const h = harness();
  const body = await h.call({ plan_id: 'sneaky_access', request_id: REQUEST });
  assert.match(body.error, /Invalid plan_id/);
  assert.deepEqual(h.stripe, []);
});
