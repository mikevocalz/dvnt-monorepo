// Replays production's settlement history in order: the adopted runtime
// (20261128083607, byte-identical to what production ran), then this branch's
// forward migrations. The result must match the reviewed artifact and stay off.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync,readdirSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {resolve}=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {sourceSchemaSql}=require('./fixtures/settlement/replacement-source-schema.cjs');
const root=resolve(__dirname,'..');
const read=p=>readFileSync(resolve(root,p),'utf8');
const dir='apps/mobile/supabase/migrations';
const adopted=`${dir}/20261128083607_adopt_settlement_runtime_disabled.sql`;
const forward=readdirSync(resolve(root,dir)).filter(f=>/^\d{14}_.*\.sql$/.test(f)&&f>'20261128083607'&&
 /payout_readiness_observability|settlement_hosted_hold_and_replacement_contact|legacy_checkout_and_refund_reservations/.test(f)).sort();
// md5 of supabase_migrations.schema_migrations.statements[1] for 20261128083607 on project npfjanxturvmjyevoyfo.
const PRODUCTION_STATEMENT_MD5='96f56080b6a3530f23ccda476a198f0c';

async function base(){
 const db=new PGlite();
 await db.exec(read('scripts/fixtures/settlement/schema.sql'));
 await db.exec(read('scripts/fixtures/settlement/external-schema.sql'));
 await db.exec(sourceSchemaSql());
 await db.exec(`ALTER TABLE events ADD CONSTRAINT events_payout_status_check CHECK(payout_status IN ('pending','on_hold','released','disabled'));
 CREATE TABLE IF NOT EXISTS public.session(id text PRIMARY KEY,"userId" text NOT NULL,"expiresAt" timestamptz NOT NULL,"updatedAt" timestamptz NOT NULL);
 CREATE TABLE IF NOT EXISTS public.job_heartbeats(job_name text PRIMARY KEY,last_ok_at timestamptz,last_run_at timestamptz,last_status text)`);
 const guard=read(`${dir}/20261113142940_external_receipt_guard.sql`);
 await db.exec(guard);
 await db.exec('CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[])');
 await db.query("INSERT INTO supabase_migrations.schema_migrations VALUES ('20261113142940','external_receipt_guard',ARRAY[$1::text])",[guard]);
 return db;
}
async function productionPath(){
 const db=await base();
 await db.exec(read(adopted));
 for(const f of forward)await db.exec(read(`${dir}/${f}`));
 return db;
}
const defs=async(db,names)=>Object.fromEntries((await db.query(
 "select p.proname n,pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any($1) order by 1",[names])).rows.map(r=>[r.n,r.d]));

test('recorded adoption migration is byte-identical to what production ran',()=>{
 assert.equal(createHash('md5').update(read(adopted)).digest('hex'),PRODUCTION_STATEMENT_MD5);
 assert.deepEqual(forward,['20261214210000_payout_readiness_observability.sql','20261214210100_settlement_hosted_hold_and_replacement_contact.sql','20261214210200_legacy_checkout_and_refund_reservations.sql']);
});

test('production path plus forward migrations equals the reviewed artifact for every changed function',async()=>{
 const prod=await productionPath();const reviewed=await base();
 try{
  await reviewed.exec(read('docs/payments/drafts/settlement-adoption.generated.sql'));
  const names=['settlement_hosted_ticket_hold','settlement_replacement_accept','settlement_checkout_route','finalize_settlement_checkout','prepare_settlement_checkout','claim_settlement_checkout'];
  const [a,b]=[await defs(prod,names),await defs(reviewed,names)];
  assert.deepEqual(Object.keys(a).sort(),names.slice().sort());
  for(const n of names)assert.equal(a[n],b[n],n);
 }finally{await prod.close();await reviewed.close();}
});

test('after the forward migrations every execution gate is off and no policy, cutover or recipient exists',async()=>{
 const db=await productionPath();try{
  const controls=(await db.query('select * from dvnt_settlement.controls')).rows;
  assert.equal(controls.length,1);
  for(const [k,v] of Object.entries(controls[0]))if(typeof v==='boolean'&&k!=='singleton')assert.equal(v,false,k);
  for(const t of ['release_policies','checkout_cutovers','currency_reserves','funding_policy','legacy_ownership','external_operators'])
   assert.equal((await db.query(`select count(*)::int n from dvnt_settlement.${t}`)).rows[0].n,0,t);
  await db.exec("INSERT INTO events(id) VALUES(9101) ON CONFLICT DO NOTHING");
  assert.equal((await db.query("select public.settlement_checkout_route(9101) v")).rows[0].v.charge_model,'destination_charge');
 }finally{await db.close();}
});

test('clients cannot execute any settlement, payout readiness or hosted hold function, or read private tables',async()=>{
 const db=await productionPath();try{
  for(const role of ['anon','authenticated']){
   const fns=await db.query(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='dvnt_settlement' or (n.nspname='public' and (p.proname like '%settlement%' or p.proname like '%payout_readiness%')))
    and has_function_privilege($1,p.oid,'EXECUTE')`,[role]);
   assert.deepEqual(fns.rows,[],role);
   const rels=await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where (n.nspname='dvnt_settlement' or c.relname='payout_readiness_alert_state') and c.relkind in('r','v','m','p')
    and has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE')`,[role]);
   assert.deepEqual(rels.rows,[],role);
  }
 }finally{await db.close();}
});

test('forward migration refuses a database without the adopted runtime',async()=>{
 const db=await base();try{
  await assert.rejects(db.exec(read(`${dir}/20261214210100_settlement_hosted_hold_and_replacement_contact.sql`)),/adopted settlement runtime/);
 }finally{await db.close();}
});

const KEY='dvnt:legacy-checkout:v1:guest-checkout:'+'a'.repeat(64);
const one=async(db,sql,args=[])=>(await db.query(sql,args)).rows[0].v;
test('a legacy checkout attempt is claimed once, refused while leased, and keeps its start time',async()=>{
 const db=await productionPath();try{
  const claim=()=>one(db,"select public.claim_legacy_checkout_attempt($1,'guest-checkout') v",[KEY]);
  const first=await claim();assert.equal(first.state,'claimed');
  const second=await claim();assert.equal(second.ok,false);assert.equal(second.state,'in_progress');
  assert.equal(second.created_at,first.created_at);
  await db.exec("update public.legacy_checkout_attempts set leased_until=now()-interval '1 second'");
  const third=await claim();assert.equal(third.state,'reclaimed');assert.equal(third.created_at,first.created_at);
  await one(db,"select public.complete_legacy_checkout_attempt($1,'cs_fixture') v",[KEY]);
  const fourth=await claim();assert.equal(fourth.ok,true);assert.equal(fourth.state,'completed');
  await assert.rejects(one(db,"select public.complete_legacy_checkout_attempt($1,'cs_other') v",[KEY]),/provider mismatch/);
  await assert.rejects(one(db,"select public.claim_legacy_checkout_attempt($1,'ticket-checkout') v",[KEY]),/rail mismatch/);
 }finally{await db.close();}
});
test('the reservation tables are closed to every role, service_role included; RPCs are service_role only',async()=>{
 const db=await productionPath();try{
  for(const role of ['anon','authenticated','service_role'])for(const t of ['legacy_checkout_attempts','legacy_ticket_refunds'])
   assert.equal(await one(db,`select has_table_privilege($1,'public.${t}','SELECT,INSERT,UPDATE,DELETE') v`,[role]),false,role+' '+t);
  for(const f of ['claim_legacy_checkout_attempt(text,text,integer)','complete_legacy_checkout_attempt(text,text)','begin_legacy_ticket_refund(text,text,integer,text,text)','record_legacy_ticket_refund(text,text)']){
   assert.equal(await one(db,`select has_function_privilege('service_role','public.${f}','EXECUTE') v`),true,f);
   for(const role of ['anon','authenticated'])assert.equal(await one(db,`select has_function_privilege($1,'public.${f}','EXECUTE') v`,[role]),false,role+' '+f);
  }
 }finally{await db.close();}
});
test('a ticket refund reservation keeps the first request key and its recorded refund',async()=>{
 const db=await productionPath();try{
  const begin=key=>one(db,"select public.begin_legacy_ticket_refund('ticket-1','pi_fixture',2500,'buyer',$1) v",[key]);
  const first=await begin('dvnt:refund:buyer:v1:ticket-1:2500');assert.equal(first.claimed,true);
  const again=await begin('dvnt:refund:organizer:v1:ticket-1:2500');
  assert.equal(again.claimed,false);assert.equal(again.request_key,'dvnt:refund:buyer:v1:ticket-1:2500');
  await one(db,"select public.record_legacy_ticket_refund('ticket-1','re_fixture') v");
  assert.equal((await begin('x')).refund_id,'re_fixture');
  await assert.rejects(one(db,"select public.record_legacy_ticket_refund('ticket-1','re_other') v"),/mismatch/);
  await assert.rejects(one(db,"select public.begin_legacy_ticket_refund('ticket-1','pi_other',2500,'buyer','k') v"),/mismatch/);
 }finally{await db.close();}
});
test('the reservation migration refuses to finish if any settlement function is open to clients',async()=>{
 const db=await base();try{
  await db.exec(read(adopted));
  await db.exec(read(`${dir}/20261214210000_payout_readiness_observability.sql`));
  await db.exec(read(`${dir}/20261214210100_settlement_hosted_hold_and_replacement_contact.sql`));
  await db.exec('GRANT EXECUTE ON FUNCTION public.settlement_checkout_route(integer) TO authenticated');
  await assert.rejects(db.exec(read(`${dir}/20261214210200_legacy_checkout_and_refund_reservations.sql`)),/executable by client roles: settlement_checkout_route/);
 }finally{await db.close();}
});
