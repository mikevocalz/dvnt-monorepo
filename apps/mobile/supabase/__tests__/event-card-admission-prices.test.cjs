const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const {PGlite}=require('@electric-sql/pglite');
const migrations=path.join(__dirname,'../migrations');
const source=fs.readFileSync(path.join(migrations,'20261204210000_checkout_early_bird_pricing.sql'),'utf8');
const pricingSql=source.slice(source.indexOf('CREATE FUNCTION public.ticket_checkout_price('),source.indexOf('CREATE FUNCTION public.ticket_purchase_hold_priced_atomic('));
const cardSql=fs.readFileSync(path.join(migrations,'20261204214000_event_card_admission_prices.sql'),'utf8');
const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');

test('card uses only purchasable public admission and the same early-bird price as checkout',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE TABLE events(id integer PRIMARY KEY,price numeric,ticketing_enabled boolean,fee_mode text,
     visibility text,is_hidden boolean,status text,publish_at timestamptz,end_date timestamptz,start_date timestamptz);
   CREATE TABLE ticket_types(id uuid PRIMARY KEY,event_id integer,price_cents integer,
     category text,quantity_sold integer,quantity_held integer,quantity_total integer,quantity_reserved_comp integer,
     price_schedule jsonb,sub_allocations jsonb,is_active boolean,is_sold_out boolean,status text,
     sale_start timestamptz,sale_end timestamptz,tier_visibility text,tier_type text,tier text);
   CREATE TABLE tickets(ticket_type_id uuid,status text);
   CREATE TABLE ticket_holds(ticket_type_id uuid,quantity integer,status text,expires_at timestamptz);
   CREATE TABLE cart_holds(tier_id uuid,qty integer,released boolean,expires_at timestamptz,cart_id uuid);
   CREATE FUNCTION public.can_view_event(event_id integer) RETURNS boolean LANGUAGE sql AS $$ SELECT event_id <> 8 $$;
   INSERT INTO events(id,price,ticketing_enabled,fee_mode,visibility,status,start_date,end_date)
     SELECT i,0,i<>2,'pass','public','active',now()+'1 day',now()+'2 days' FROM generate_series(1,10) i;
   UPDATE events SET end_date=now()+'10 minutes' WHERE id=3;
   UPDATE events SET visibility='private' WHERE id=4;
   UPDATE events SET is_hidden=true WHERE id=5;
   UPDATE events SET publish_at=now()+'1 hour' WHERE id=6;
   UPDATE events SET status='canceled' WHERE id=7;
  `);
  const add=async(n,event,price,category,options={})=>{
   await db.query(`INSERT INTO ticket_types VALUES($1,$2,$3,$4,0,0,30,0,'[]',$5,
     $6,$7,$8,$9,$10,$11,$12,$13)`,[uid(n),event,price,category,JSON.stringify(options.bands??[]),
     options.active??true,options.soldOut??false,options.status??'on_sale',options.start??null,options.end??null,options.visibility??'public',options.kind??'ga',options.baseKind??'ga']);
  };
  await add(1,1,1500,'product'); await add(2,1,500,'coat_check'); await add(3,1,1200,'service');
  await add(4,1,2500,'admission',{bands:[{quantity:20,price_cents:2000}]});
  await add(5,1,300,'admission',{soldOut:true});
  await add(6,1,400,'admission',{status:'ended'});
  await add(7,1,600,'admission',{visibility:'locked'});
  await add(8,1,700,'admission',{visibility:'hidden'});
  await add(9,1,800,'admission',{start:'2099-01-01T00:00:00Z'});
  await add(10,1,900,'admission',{end:'2020-01-01T00:00:00Z'});
  await add(11,1,1000,'admission',{active:false});
  await add(12,1,1100,'admission');
  await db.query(`UPDATE ticket_types SET quantity_reserved_comp=30 WHERE id=$1`,[uid(12)]);
  await add(13,1,1300,'admission');
  await db.query(`INSERT INTO cart_holds VALUES($1,30,false,now()+'5 minutes',null)`,[uid(13)]);
  await add(14,9,1500,'product');
  await add(15,1,1200,'admission',{kind:'vip',baseKind:'vip'});
  await add(16,1,1000,'admission',{kind:'ga',baseKind:'table'});
  await add(17,1,0,'admission',{kind:'comp'});
  await add(18,10,800,'admission',{kind:'vip',baseKind:'vip'});
  await db.exec(pricingSql);
  await db.exec(cardSql);
  const rows=async (ids,detail=false)=>(await db.query('SELECT * FROM public.get_event_card_admission_prices($1,$2) ORDER BY event_id',[ids,detail])).rows;
  assert.deepEqual(await rows([1,1,2,3,4,5,6,7,8,9,10]),[
   {event_id:1,admission_prices_cents:[2000],fee_mode:'pass',free_rsvp:false,tier_prices:{}},
   {event_id:2,admission_prices_cents:[],fee_mode:'pass',free_rsvp:true,tier_prices:{}},
   {event_id:9,admission_prices_cents:[],fee_mode:'pass',free_rsvp:false,tier_prices:{}},
   {event_id:10,admission_prices_cents:[],fee_mode:'pass',free_rsvp:false,tier_prices:{}}
  ]);
  assert.deepEqual((await rows([1],true))[0].tier_prices,{[uid(4)]:2000,[uid(15)]:1200,[uid(16)]:1000,[uid(17)]:0});
  assert.deepEqual((await rows([1,2],true))[0].tier_prices,{});
  assert.deepEqual(await rows([4],true),[]);
  await db.query("INSERT INTO ticket_holds VALUES ($1,20,'active',now()+'5 min')",[uid(4)]);
  assert.deepEqual((await rows([1]))[0].admission_prices_cents,[2500]);
  assert.deepEqual((await rows([1],true))[0].tier_prices,{[uid(4)]:2500,[uid(15)]:1200,[uid(16)]:1000,[uid(17)]:0});
  await db.query("UPDATE ticket_holds SET expires_at=now()-'5 min'::interval");
  assert.deepEqual((await rows([1]))[0].admission_prices_cents,[2000]);
  await db.query(`UPDATE ticket_types SET price_schedule='[{"effective_at":"2020-01-01T00:00:00Z","price_cents":3200}]' WHERE id=$1`,[uid(4)]);
  assert.deepEqual((await rows([1]))[0].admission_prices_cents,[3200]);
  await db.exec('SET ROLE anon');
  assert.deepEqual((await rows([1]))[0].admission_prices_cents,[3200]);
  await assert.rejects(db.query('SELECT * FROM tickets'),{code:'42501'});
 } finally {
  await db.close();
 }
});

function load(filename){
 const full=path.join(__dirname,'../../../..',filename);
 const transpiled=ts.transpileModule(fs.readFileSync(full,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}});
 const exports={};
 Function('exports','require',transpiled.outputText)(exports,s=>load(path.relative(path.join(__dirname,'../../../..'),path.resolve(path.dirname(full),s))+'.ts'));
 return exports;
}

test('client uses the same all-in ticket fee modes as live checkout and never falls back to stale card prices',()=>{
 const {resolveEventCardAdmission:resolve,formatEventCardAdmission:format,formatPublicAdmissionTier:tierLabel}=load('packages/app/lib/events/event-card-admission.ts');
 const {computeFeesWithMode}=load('apps/mobile/supabase/functions/_shared/fee-calculator.ts');
 for (const base of [0,200,211,1238,2000,2500,3200]) {
  for (const mode of ['pass','absorb',null]) {
   assert.equal(resolve({admission_prices_cents:[base],fee_mode:mode}).totalCents,computeFeesWithMode(base,1,mode).customer_charge_amount);
  }
 }
 assert.equal(format(resolve({admission_prices_cents:[2000,2500,3200],fee_mode:'pass'})),'From $21.50');
 assert.equal(format(resolve({admission_prices_cents:[2000],fee_mode:'absorb'})),'From $20.00');
 assert.equal(format(resolve({admission_prices_cents:[200,211],fee_mode:'absorb'})),'From $2.11');
 assert.equal(format(resolve({admission_prices_cents:[],free_rsvp:true})),'Free');
 assert.equal(format(resolve({admission_prices_cents:[]})),null);
 assert.equal(format(resolve({admission_prices_cents:['1500',null,-1,NaN]})),null);
 assert.equal(format(undefined),null);
 assert.equal(tierLabel({tier_prices:{[uid(4)]:2000},fee_mode:'pass'},uid(4)),'$21.50');
 assert.equal(tierLabel({tier_prices:{[uid(4)]:2000},fee_mode:'absorb'},uid(4)),'$20.00');
 assert.equal(tierLabel({tier_prices:{[uid(4)]:0}},uid(4)),'Free');
 assert.equal(tierLabel({tier_prices:{[uid(4)]:2000}},uid(1)),null);
 assert.equal(tierLabel({tier_prices:{[uid(4)]:2000}},'constructor'),null);
 const card=fs.readFileSync(path.join(__dirname,'../../../../packages/app/features/events/events-list.web.tsx'),'utf8');
 assert.match(card,/formatEventCardAdmission\(e.cardAdmission\)/);
 assert.doesNotMatch(card,/eventCardActionLabel\(e.price\)|\{e.price \?/);
 const detail=fs.readFileSync(path.join(__dirname,'../../../../packages/app/features/events/event-detail.web.tsx'),'utf8');
 assert.match(detail,/formatEventCardAdmission\(resolveEventCardAdmission\(publicAdmission\)\)/);
 assert.match(detail,/formatPublicAdmissionTier\(publicAdmission, tierId\)/);
 assert.doesNotMatch(detail,/\{e.price \? `\$\$\{e.price\}` : "Free"/);
});
