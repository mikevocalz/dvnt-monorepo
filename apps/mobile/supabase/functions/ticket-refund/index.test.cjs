const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, ID } = require('./test-fixture.cjs');

test('free cancellation uses authenticated atomic RPC, not Stripe or split writes, without Stripe config', async () => {
  const f = fixture({ noStripe: true });
  const response = await f.invoke();
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(JSON.parse(JSON.stringify(f.rpcs)), [{name:'cancel_free_ticket',args:{p_ticket_id:ID,p_user_id:'buyer'}}]);
  assert.equal(f.writes.length,0); assert.equal(f.stripe.length,0);
  assert.deepEqual(f.wallets,[ID]); assert.equal(f.waitlists.length,1);
  assert.equal((await response.json()).stripe_refund_id,null);
});

test('repeat and concurrent endpoint cancellations notify and release only once', async () => {
  const f = fixture();
  const responses = await Promise.all(Array.from({length:8},()=>f.invoke()));
  for (const r of responses) assert.equal(r.status,200,await r.clone().text());
  assert.equal(f.wallets.length,1); assert.equal(f.waitlists.length,1); assert.equal(f.stripe.length,0);
  assert.equal((await (await f.invoke()).json()).already_cancelled,true);
  assert.equal(f.wallets.length,1);
});

for (const [label, options] of [
  ['paid',{ticket:{purchase_amount_cents:1000}}], ['unknown amount',{ticket:{purchase_amount_cents:null}}],
  ['negative',{ticket:{purchase_amount_cents:-1}}], ['string zero',{ticket:{purchase_amount_cents:'0'}}],
  ['scanned',{ticket:{status:'scanned'}}], ['checked in',{ticket:{checked_in_at:'2026-01-01'}}],
  ['transferred',{ticket:{transferred_from:'sender'}}], ['pending transfer',{ticket:{status:'transfer_pending'}}],
  ['cart line',{ticket:{cart_line_item_id:'line'}}], ['actual cart',{order:{cart_id:'cart'}}],
  ['unverified group',{ticket:{order_id:null,cart_id:'group'}}],
  ['different buyer',{order:{user_id:'someone'}}], ['paid add-ons/order',{order:{total_cents:500}}],
  ['unknown order total',{order:{total_cents:null}}], ['refunded order',{order:{status:'refunded'}}],
  ['missing order',{tables:{orders:[]}}], ['missing event',{tables:{events:[]}}],
  ['invalid date',{event:{start_date:'bad'}}], ['too late',{event:{start_date:new Date(Date.now()+864e5).toISOString()}}],
  ['no refunds',{event:{refund_policy:'none'}}],
  ['days before cutoff',{event:{refund_policy:'days_before',refund_days_before:11}}],
]) test(`free cancellation rejects ${label} without any mutation`, async () => {
  const f=fixture(options); const r=await f.invoke();
  assert.equal(r.status,409,await r.clone().text());
  assert.equal(f.rpcs.length,0);assert.equal(f.stripe.length,0);assert.equal(f.writes.length,0);
});

test('free synthetic grouping and tier-less legacy ticket cancellation remain supported', async () => {
  for(const ticket of [{cart_id:'synthetic-group'}, {ticket_type_id:null,order_id:null}]) {
    const f=fixture({ticket});assert.equal((await f.invoke()).status,200);assert.equal(f.stripe.length,0);
  }
});

test('wrong owner and unauthenticated calls do not reach cancellation RPC', async () => {
  for(const [options,status] of [[{auth:null},401],[{ticket:{user_id:'other'}},403]]) {
    const f=fixture(options);assert.equal((await f.invoke()).status,status);assert.equal(f.rpcs.length,0);
  }
});

test('database/lookup failure fails closed with no REST fallback and no success notifications', async () => {
  for(const options of [{rpcError:{code:'PGRST202',message:'missing migration'}},
    {rpcError:{code:'23514',message:'rollback'}}, {readError:'orders'}, {readError:'events'}]) {
    const f=fixture(options);assert.equal((await f.invoke()).status,503);
    assert.equal(f.writes.length,0);assert.equal(f.wallets.length,0);assert.equal(f.waitlists.length,0);assert.equal(f.stripe.length,0);
  }
  const f=fixture({rpcResult:{ok:false,error:'ticket_changed'}});
  assert.equal((await f.invoke()).status,409);assert.equal(f.wallets.length,0);
});

test('post-commit notification failure does not report cancellation failure', async () => {
  const f=fixture({notificationError:true});assert.equal((await f.invoke()).status,200);
  assert.equal(f.tables.tickets[0].status,'void');assert.equal(f.waitlists.length,1);
});

test('legacy refund is never allowed to silently void a zero or unknown ticket', async () => {
  for(const cents of [0,null,-1,'0']) {
    const f=fixture({ticket:{purchase_amount_cents:cents}});
    assert.equal((await f.invoke({ticket_id:ID})).status,409);assert.equal(f.stripe.length,0);assert.equal(f.writes.length,0);assert.equal(f.rpcs.length,0);
  }
});

test('valid paid refund keeps partial Stripe amount, destination-charge reversals and metadata', async () => {
  const f=fixture({ticket:{purchase_amount_cents:2500,stripe_payment_intent_id:'pi_paid'}});
  assert.equal((await f.invoke({ticket_id:ID})).status,200);
  assert.equal(f.stripe.length,1);
  const p=f.stripe[0].body;
  assert.equal(p.get('amount'),'2500');assert.equal(p.get('payment_intent'),'pi_paid');
  assert.equal(p.get('refund_application_fee'),'true');assert.equal(p.get('reverse_transfer'),'true');
  assert.equal(p.get('metadata[ticket_id]'),ID);assert.equal(f.tables.tickets[0].status,'refunded');
  // A retry after a lost response must replay this refund, never issue a second one.
  assert.equal(f.stripe[0].headers['Idempotency-Key'],`dvnt:refund:buyer:v1:${ID}:2500`);
});

test('unsupported actions cannot trigger the monetary path',async()=>{
  const f=fixture(); assert.equal((await f.invoke({ticket_id:ID,action:'anything'})).status,400);
  assert.equal(f.stripe.length,0);assert.equal(f.rpcs.length,0);
});

test('completed cancellation retries survive elapsed cutoff and changed refund policy', async()=>{
  const f=fixture(); assert.equal((await f.invoke()).status,200);
  f.tables.events[0].start_date=new Date(Date.now()-864e5).toISOString();
  f.tables.events[0].refund_policy='none';
  const response=await f.invoke();assert.equal(response.status,200);
  assert.equal((await response.json()).already_cancelled,true);
  assert.equal(f.wallets.length,1);assert.equal(f.waitlists.length,1);assert.equal(f.stripe.length,0);
});

for(const [label,override] of [
 ['transferred recipient',{ticket:{transferred_from:'sender'}}],
 ['cart line',{ticket:{cart_id:'cart',cart_line_item_id:'line'}}],
 ['cart-group ambiguity',{ticket:{cart_id:'group'}}],
 ['original order buyer mismatch',{order:{user_id:'other'}}],
 ['order event mismatch',{order:{event_id:2}}],
 ['cart order',{order:{cart_id:'cart'}}],
 ['missing order',{tables:{orders:[]}}],
 ['disputed order',{order:{status:'disputed'}}],
])test(`paid single-ticket refund refuses ${label} before Stripe`,async()=>{
 const f=fixture({...override,ticket:{purchase_amount_cents:2500,stripe_payment_intent_id:'pi_paid',...override.ticket}});
 assert.equal((await f.invoke({ticket_id:ID})).status,409);assert.equal(f.stripe.length,0);assert.equal(f.writes.length,0);
});

test('separate-charge paid refund holds the actual order before POST and omits destination reversal flags', async () => {
  const f=fixture({ticket:{purchase_amount_cents:2500,stripe_payment_intent_id:'pi_paid'},
    order:{charge_model:'separate_charges_and_transfers',stripe_payment_intent_id:'pi_paid'},rpcResult:{ok:true,claimed:true,id:'fixture-intent'}});
  const r=await f.invoke({ticket_id:ID});assert.equal(r.status,200,await r.text());
  assert.equal(f.rpcs[0].name,'settlement_refund_outflow_begin');assert.equal(f.rpcs[1].name,'settlement_refund_outflow_observe');
  assert.equal(f.stripe[0].headers['Idempotency-Key'],'dvnt:refund:v1:fixture-intent');
  assert.equal(f.stripe.length,1);assert.equal(f.stripe[0].body.has('reverse_transfer'),false);
  assert.equal(f.stripe[0].body.has('refund_application_fee'),false);
  assert.equal(f.stripe[0].body.get('metadata[settlement_order_id]'),f.tables.orders[0].id);
});

test('failed separate-charge refund interlock makes no provider call or ticket mutation', async () => {
  const f=fixture({ticket:{purchase_amount_cents:2500,stripe_payment_intent_id:'pi_paid'},
    order:{charge_model:'separate_charges_and_transfers',stripe_payment_intent_id:'pi_paid'},rpcError:{message:'settlement hold unavailable'}});
  assert.equal((await f.invoke({ticket_id:ID})).status,500);assert.equal(f.stripe.length,0);
  assert.equal(f.tables.tickets[0].status,'active');assert.equal(f.writes.length,0);
});

test('a buyer refund reserves the ticket before Stripe and records the refund id', async () => {
  const f=fixture({ticket:{purchase_amount_cents:2500,stripe_payment_intent_id:'pi_paid'}});
  assert.equal((await f.invoke({ticket_id:ID})).status,200);
  const [row]=f.tables.legacy_ticket_refunds;
  assert.equal(row.request_key,`dvnt:refund:buyer:v1:${ID}:2500`);
  assert.equal(row.refund_id,'re_test');
  const begin=f.rpcs.findIndex(r=>r.name==='begin_legacy_ticket_refund');
  assert.ok(begin>=0);
});

test('a retry after the key window reconciles a recorded refund and never creates another', async () => {
  const f=fixture({ticket:{purchase_amount_cents:2500,stripe_payment_intent_id:'pi_paid'},
    tables:{legacy_ticket_refunds:[{ticket_id:ID,payment_intent_id:'pi_paid',amount_cents:2500,
      request_key:`dvnt:refund:buyer:v1:${ID}:2500`,refund_id:'re_saved',created_at:new Date(Date.now()-3*864e5).toISOString()}]},
    stripeFetch:async(url)=>Response.json({id:String(url).split('/').pop(),status:'succeeded',amount:2500,payment_intent:'pi_paid'})});
  const r=await f.invoke({ticket_id:ID});assert.equal(r.status,200,await r.clone().text());
  assert.equal((await r.json()).stripe_refund_id,'re_saved');
  assert.equal(f.stripe.filter(c=>c.method==='POST').length,0);
  assert.ok(f.stripe.some(c=>String(c.url).endsWith('/refunds/re_saved')));
});

test('an unrecorded reservation older than the key window finds the earlier refund by ticket', async () => {
  const f=fixture({ticket:{purchase_amount_cents:2500,stripe_payment_intent_id:'pi_paid'},
    tables:{legacy_ticket_refunds:[{ticket_id:ID,payment_intent_id:'pi_paid',amount_cents:2500,
      request_key:`dvnt:refund:buyer:v1:${ID}:2500`,refund_id:null,created_at:new Date(Date.now()-2*864e5).toISOString()}]},
    stripeFetch:async(url)=>String(url).includes('/refunds?payment_intent=')
      ?Response.json({data:[{id:'re_lost',status:'succeeded',metadata:{ticket_id:ID}}]})
      :Response.json({id:'re_new',status:'succeeded'})});
  const r=await f.invoke({ticket_id:ID});assert.equal(r.status,200,await r.clone().text());
  assert.equal((await r.json()).stripe_refund_id,'re_lost');
  assert.equal(f.stripe.filter(c=>c.method==='POST').length,0);
  assert.equal(f.tables.legacy_ticket_refunds[0].refund_id,'re_lost');
});
