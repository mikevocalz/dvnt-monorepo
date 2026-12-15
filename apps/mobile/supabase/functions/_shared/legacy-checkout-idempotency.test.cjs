// Destination-charge (legacy) creates must carry an Idempotency-Key, and a
// replayed create must reuse the first request's hold and order.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./payment-safety.test.cjs');

const ATTEMPT='legacy-attempt-key-0001';
function database({savedProviderIds=[]}={}){
 const writes=[],reads=[];
 const tier={id:'tier',event_id:1,name:'Admission',price_cents:5000,currency:'usd',quantity_total:100,quantity_sold:0,max_per_user:20};
 return {writes,reads,rpcCalls:[],
  async rpc(name,args){this.rpcCalls.push({name,args});
   if(name==='settlement_checkout_route')return {data:{ok:true,charge_model:'destination_charge'}};
   return {data:{ok:true}};},
  from(table){
   const eq={};let op=null,payload=null;
   const value=()=>{
    if(op){writes.push({table,op,payload});return {data:table==='orders'?{id:'order-new'}:null,error:null};}
    reads.push({table,eq:{...eq}});
    if(table==='ticket_types')return {data:tier,error:null};
    if(table==='events')return {data:{host_id:'staff',title:'Test',fee_mode:'pass'},error:null};
    if(table==='organizer_accounts')return {data:{stripe_account_id:'acct_test',charges_enabled:true},error:null};
    if(table==='stripe_customers')return {data:{stripe_customer_id:'cus_test'},error:null};
    if(table==='orders'){
     const id=eq.stripe_checkout_session_id||eq.stripe_payment_intent_id;
     return {data:id&&savedProviderIds.includes(id)?{id:'order-first'}:null,error:null};
    }
    return {data:[],count:0,error:null};
   };
   const q={};for(const k of ['select','gt','in','ilike','not','order','limit'])q[k]=()=>q;
   q.eq=(k,v)=>{eq[k]=v;return q};
   for(const k of ['insert','update','upsert'])q[k]=p=>{op=k;payload=p;return q};
   q.single=q.maybeSingle=async()=>value();q.then=(y,n)=>Promise.resolve(value()).then(y,n);return q;
  }};
}
function run(rail,{session={},saved=[],body={}}={}){
 const db=database({savedProviderIds:saved});const keys=[];
 const hosted=rail!=='create-payment-intent';
 const h=harness({database:db,stripeFetch:async(url,init)=>{
  keys.push({url:String(url),key:init.headers?.['Idempotency-Key']});
  if(String(url).includes('ephemeral_keys'))return Response.json({secret:'ek_test'});
  return Response.json(hosted?{id:'cs_replay',url:'https://checkout.test/s',status:'open',...session}
   :{id:'pi_replay',client_secret:'pi_replay_secret',status:'requires_payment_method',...session});
 }});
 const payload=rail==='guest-checkout'
  ?{eventId:1,ticketTypeId:'tier',quantity:1,guest_email:'buyer@test.co',...body}
  :{event_id:1,ticket_type_id:'tier',quantity:1,...body};
 return {db,keys,response:h.invoke(rail,payload)};
}
const createKey=keys=>keys.find(k=>/\/(checkout\/sessions|payment_intents)$/.test(k.url))?.key;

for(const rail of ['ticket-checkout','create-payment-intent']){
 test(`${rail}: the create carries a key derived from the attempt, buyer and parameters`,async()=>{
  const a=run(rail,{body:{idempotency_key:ATTEMPT}});assert.equal((await a.response).status,200);
  const b=run(rail,{body:{idempotency_key:ATTEMPT}});assert.equal((await b.response).status,200);
  const c=run(rail,{body:{idempotency_key:ATTEMPT,quantity:2}});await c.response;
  assert.match(createKey(a.keys),new RegExp(`^dvnt:legacy-checkout:v1:${rail}:[0-9a-f]{64}$`));
  assert.equal(createKey(a.keys),createKey(b.keys));
  assert.notEqual(createKey(a.keys),createKey(c.keys));
 });
 test(`${rail}: without an attempt key every create still sends a distinct key`,async()=>{
  const a=run(rail);const b=run(rail);await a.response;await b.response;
  assert.match(createKey(a.keys),/:once:/);
  assert.notEqual(createKey(a.keys),createKey(b.keys));
 });
 test(`${rail}: a replayed create reuses the saved order and takes no second hold`,async()=>{
  const id=rail==='create-payment-intent'?'pi_replay':'cs_replay';
  const r=run(rail,{saved:[id],body:{idempotency_key:ATTEMPT}});const res=await r.response;
  assert.equal(res.status,200,await res.clone().text());
  assert.equal(r.db.rpcCalls.some(c=>/hold/.test(c.name)),false);
  assert.equal(r.db.writes.some(w=>w.table==='orders'),false);
  const body=await res.json();
  if(rail==='create-payment-intent')assert.equal(body.paymentIntentId,'pi_replay');else assert.equal(body.session_id,'cs_replay');
 });
}
test('ticket-checkout: a replayed create of an ended session refuses and never expires or holds',async()=>{
 const r=run('ticket-checkout',{session:{status:'expired'},body:{idempotency_key:ATTEMPT}});
 assert.equal((await r.response).status,409);
 assert.equal(r.db.rpcCalls.some(c=>/hold/.test(c.name)),false);
 assert.equal(r.keys.some(k=>k.url.endsWith('/expire')),false);
});
test('ticket-checkout: a session expired after a lost hold carries its own expire key',async()=>{
 const db=database();const keys=[];
 db.rpc=async(name)=>name==='settlement_checkout_route'?{data:{ok:true,charge_model:'destination_charge'}}:name==='ticket_purchase_hold_atomic'?{data:{ok:false,error:'sold_out'}}:{data:{ok:true}};
 const h=harness({database:db,stripeFetch:async(url,init)=>{keys.push({url:String(url),key:init.headers?.['Idempotency-Key']});
  return Response.json({id:'cs_lost',url:'https://checkout.test/s',status:'open'});}});
 const res=await h.invoke('ticket-checkout',{event_id:1,ticket_type_id:'tier',quantity:1});
 assert.equal(res.status,409);
 assert.equal(keys.find(k=>k.url.endsWith('/cs_lost/expire')).key,'dvnt:expire:v1:cs_lost');
});
