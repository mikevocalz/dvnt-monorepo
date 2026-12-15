// Destination-charge (legacy) creates must carry an Idempotency-Key, and a
// retry or concurrent replay of one attempt must never mint a second payable
// object, hold or order. Stripe is simulated with its real idempotency rule:
// a reused key returns the saved object, and a reused key with different
// parameters is refused.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./payment-safety.test.cjs');
const {fixture:guestFixture}=require('../guest-checkout/discounts-fixture.cjs');

const ATTEMPT='legacy-attempt-key-0001';
const RAILS=['ticket-checkout','create-payment-intent'];
const hostedRail=rail=>rail!=='create-payment-intent';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function world({holdResult=null}={}){
 const orders=[],holds=[],attempts=new Map(),rpcCalls=[],stripe={saved:new Map(),creates:[],keys:[],gate:null};
 const tier={id:'tier',event_id:1,name:'Admission',price_cents:5000,currency:'usd',quantity_total:100,quantity_sold:0,max_per_user:20};
 const db={
  async rpc(name,args){rpcCalls.push({name,args});
   if(name==='settlement_checkout_route')return {data:{ok:true,charge_model:'destination_charge'},error:null};
   if(name==='ticket_purchase_hold_atomic'||name==='ticket_hold_create_atomic'){
    if(holdResult)return {data:holdResult,error:null};
    holds.push(args);return {data:{ok:true,holdId:'hold-'+holds.length},error:null};}
   if(name==='claim_legacy_checkout_attempt'){
    const now=Date.now();let a=attempts.get(args.p_stripe_key);
    if(!a){a={rail:args.p_rail,created_at:new Date(now).toISOString(),leased_until:now+90000,completed:false};attempts.set(args.p_stripe_key,a);
     return {data:{ok:true,state:'claimed',created_at:a.created_at},error:null};}
    if(!a.completed&&a.leased_until>now)return {data:{ok:false,state:'in_progress',created_at:a.created_at},error:null};
    if(!a.completed)a.leased_until=now+90000;
    return {data:{ok:true,state:a.completed?'completed':'reclaimed',created_at:a.created_at},error:null};}
   if(name==='complete_legacy_checkout_attempt'){const a=attempts.get(args.p_stripe_key);if(a)a.completed=true;return {data:{ok:true},error:null};}
   return {data:{ok:true},error:null};},
  from(table){
   const eq={};let op=null,payload=null;
   const value=()=>{
    if(op==='insert'&&table==='orders'){const row={id:'order-'+(orders.length+1),...payload};orders.push(row);return {data:{id:row.id},error:null};}
    if(op)return {data:null,error:null};
    if(table==='ticket_types')return {data:tier,error:null};
    if(table==='events')return {data:{host_id:'staff',title:'Test',fee_mode:'pass'},error:null};
    if(table==='organizer_accounts')return {data:{stripe_account_id:'acct_test',charges_enabled:true},error:null};
    if(table==='stripe_customers')return {data:{stripe_customer_id:'cus_test'},error:null};
    if(table==='orders'){const row=orders.find(o=>Object.entries(eq).every(([k,v])=>o[k]===v));return {data:row||null,error:null};}
    return {data:[],count:0,error:null};
   };
   const q={};for(const k of ['select','gt','in','ilike','not','order','limit','is','or','neq','gte','lte'])q[k]=()=>q;
   q.eq=(k,v)=>{eq[k]=v;return q};
   for(const k of ['insert','update','upsert'])q[k]=p=>{op=k;payload=p;return q};
   q.single=q.maybeSingle=async()=>value();q.then=(y,n)=>Promise.resolve(value()).then(y,n);return q;
  }};
 async function stripeFetch(url,init){
  const u=String(url),key=init.headers?.['Idempotency-Key'],body=String(init.body||'');
  stripe.keys.push({url:u,key});
  if(u.includes('ephemeral_keys'))return Response.json({secret:'ek_test'});
  if(!/\/(checkout\/sessions|payment_intents)$/.test(u))return Response.json({id:'obj',status:'canceled'});
  const prior=key&&stripe.saved.get(key);
  if(prior)return prior.body===body?Response.json(prior.response):Response.json({error:{type:'idempotency_error',message:'Keys for idempotent requests can only be used with the same parameters they were first used with.'}},{status:400});
  if(stripe.gate)await stripe.gate;
  const n=stripe.creates.length+1;
  const response=u.endsWith('/payment_intents')
   ?{id:'pi_'+n,client_secret:'pi_'+n+'_secret',status:'requires_payment_method'}
   :{id:'cs_'+n,url:'https://checkout.test/'+n,status:'open'};
  stripe.creates.push({key,body:new URLSearchParams(body)});
  if(key)stripe.saved.set(key,{body,response});
  return Response.json(response);
 }
 function request(rail,body={}){
  const h=harness({database:db,stripeFetch});
  const payload=rail==='guest-checkout'
   ?{eventId:1,ticketTypeId:'tier',quantity:1,guest_email:'buyer@test.co',...body}
   :{event_id:1,ticket_type_id:'tier',quantity:1,...body};
  return h.invoke(rail,payload);
 }
 return {db,orders,holds,attempts,rpcCalls,stripe,request};
}
const createKeys=w=>w.stripe.keys.filter(k=>/\/(checkout\/sessions|payment_intents)$/.test(k.url)).map(k=>k.key);

for(const rail of RAILS){
 test(`${rail}: the create carries a key derived from the attempt, buyer and stable parameters`,async()=>{
  const w=world();
  assert.equal((await w.request(rail,{idempotency_key:ATTEMPT})).status,200);
  assert.equal((await w.request(rail,{idempotency_key:'legacy-attempt-key-0002'})).status,200);
  const [a,b]=createKeys(w);
  assert.match(a,new RegExp(`^dvnt:legacy-checkout:v1:${rail}:[0-9a-f]{64}$`));
  assert.notEqual(a,b);
 });
 test(`${rail}: without an attempt key every create still sends a distinct key`,async()=>{
  const w=world();await w.request(rail);await w.request(rail);
  const [a,b]=createKeys(w);
  assert.match(a,/:once:/);assert.notEqual(a,b);
 });
 test(`${rail}: a retry of the same attempt on a later clock makes one payment, one hold and one order`,async()=>{
  const w=world();
  const first=await w.request(rail,{idempotency_key:ATTEMPT});
  assert.equal(first.status,200,await first.clone().text());
  await sleep(1100);
  const second=await w.request(rail,{idempotency_key:ATTEMPT});
  assert.equal(second.status,200,await second.clone().text());
  assert.equal(w.stripe.creates.length,1,'one provider object');
  const [a,b]=createKeys(w);assert.equal(a,b);
  assert.equal(w.holds.length,1,'one hold');
  assert.equal(w.orders.length,1,'one order');
  const [r1,r2]=[await first.json(),await second.json()];
  if(hostedRail(rail))assert.equal(r1.url,r2.url);else assert.equal(r1.paymentIntentId,r2.paymentIntentId);
 });
 test(`${rail}: a concurrent replay before the first order is saved is refused and takes no hold`,async()=>{
  const w=world();let release;w.stripe.gate=new Promise(r=>{release=r;});
  const first=w.request(rail,{idempotency_key:ATTEMPT});
  await sleep(50);
  const second=await w.request(rail,{idempotency_key:ATTEMPT});
  assert.equal(second.status,409,await second.clone().text());
  release();
  assert.equal((await first).status,200);
  assert.equal(w.stripe.creates.length,1);
  assert.equal(w.holds.length,1);
  assert.equal(w.orders.length,1);
 });
}
// guest-checkout runs through its own handler fixture (real pricing and
// visibility rules) with the same attempt store and Stripe simulation.
function guestWorld(){
 const attempts=new Map(),stripe={saved:new Map(),creates:[],keys:[],gate:null};
 const rpc=async(fn,args)=>{
  if(fn==='claim_legacy_checkout_attempt'){
   const now=Date.now();let a=attempts.get(args.p_stripe_key);
   if(!a){a={created_at:new Date(now).toISOString(),leased_until:now+90000,completed:false};attempts.set(args.p_stripe_key,a);return {data:{ok:true,state:'claimed',created_at:a.created_at},error:null};}
   if(!a.completed&&a.leased_until>now)return {data:{ok:false,state:'in_progress',created_at:a.created_at},error:null};
   return {data:{ok:true,state:'reclaimed',created_at:a.created_at},error:null};}
  if(fn==='complete_legacy_checkout_attempt'){const a=attempts.get(args.p_stripe_key);if(a)a.completed=true;return {data:{ok:true},error:null};}
  return null;
 };
 const stripeResponse=async(url,opts)=>{
  const u=String(url),key=opts.headers?.['Idempotency-Key'],body=String(opts.body||'');
  stripe.keys.push({url:u,key});
  if(!u.endsWith('/checkout/sessions'))return Response.json({id:'obj',status:'expired'});
  const prior=key&&stripe.saved.get(key);
  if(prior)return prior.body===body?Response.json(prior.response):Response.json({error:{type:'idempotency_error',message:'Keys for idempotent requests can only be used with the same parameters they were first used with.'}},{status:400});
  if(stripe.gate)await stripe.gate;
  const n=stripe.creates.length+1,response={id:'cs_guest_'+n,url:'https://checkout.test/guest/'+n,status:'open'};
  stripe.creates.push({key,body:new URLSearchParams(body)});if(key)stripe.saved.set(key,{body,response});
  return Response.json(response);
 };
 const f=guestFixture({rpc,stripeResponse});
 const holds=()=>f.writes.filter(w=>w.table==='rpc'&&w.fn==='ticket_purchase_hold_atomic').length;
 const orders=()=>f.tables.orders.length;
 return {f,attempts,stripe,holds,orders};
}
test('guest-checkout: the create carries a key derived from the attempt, buyer and stable parameters',async()=>{
 const w=guestWorld();
 assert.equal((await w.f.pay({idempotency_key:ATTEMPT})).status,200);
 assert.equal((await w.f.pay({idempotency_key:'legacy-attempt-key-0002'})).status,200);
 const [a,b]=w.stripe.creates.map(c=>c.key);
 assert.match(a,/^dvnt:legacy-checkout:v1:guest-checkout:[0-9a-f]{64}$/);assert.notEqual(a,b);
});
test('guest-checkout: without an attempt key every create still sends a distinct key',async()=>{
 const w=guestWorld();await w.f.pay();await w.f.pay();
 const [a,b]=w.stripe.creates.map(c=>c.key);assert.match(a,/:once:/);assert.notEqual(a,b);
});
test('guest-checkout: a retry of the same attempt on a later clock makes one payment, one hold and one order',async()=>{
 const w=guestWorld();
 const first=await w.f.pay({idempotency_key:ATTEMPT});assert.equal(first.status,200,JSON.stringify(first.data));
 await sleep(1100);
 const second=await w.f.pay({idempotency_key:ATTEMPT});assert.equal(second.status,200,JSON.stringify(second.data));
 assert.equal(w.stripe.creates.length,1,'one provider object');
 assert.equal(w.holds(),1,'one hold');assert.equal(w.orders(),1,'one order');
 assert.equal(first.data.url,second.data.url);
 const started=Date.parse([...w.attempts.values()][0].created_at);
 assert.equal(w.stripe.creates[0].body.get('expires_at'),String(Math.floor(started/1000)+1800));
});
test('guest-checkout: a concurrent replay before the first order is saved is refused and takes no hold',async()=>{
 const w=guestWorld();let release;w.stripe.gate=new Promise(r=>{release=r;});
 const first=w.f.pay({idempotency_key:ATTEMPT});await sleep(50);
 const second=await w.f.pay({idempotency_key:ATTEMPT});
 assert.equal(second.status,409,JSON.stringify(second.data));
 release();assert.equal((await first).status,200);
 assert.equal(w.stripe.creates.length,1);assert.equal(w.holds(),1);assert.equal(w.orders(),1);
});
test('ticket-checkout: a replayed create of an ended session refuses and never expires or holds',async()=>{
 const w=world();
 assert.equal((await w.request('ticket-checkout',{idempotency_key:ATTEMPT})).status,200);
 [...w.stripe.saved.values()][0].response.status='expired';
 assert.equal((await w.request('ticket-checkout',{idempotency_key:ATTEMPT})).status,409);
 assert.equal(w.holds.length,1);
 assert.equal(w.stripe.keys.some(k=>k.url.endsWith('/expire')),false);
});
test('ticket-checkout: a session expired after a lost hold carries its own expire key',async()=>{
 const w=world({holdResult:{ok:false,error:'sold_out'}});
 const res=await w.request('ticket-checkout');
 assert.equal(res.status,409);
 assert.equal(w.stripe.keys.find(k=>k.url.endsWith('/cs_1/expire')).key,'dvnt:expire:v1:cs_1');
});
