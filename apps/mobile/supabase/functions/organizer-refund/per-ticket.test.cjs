// An organizer refund covers one ticket, never the whole PaymentIntent of a
// multi-ticket order, and its reservation is keyed per ticket and amount.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),path=require('node:path');
const compile=(file,context)=>{const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,...context});return exports;};
function fixture(){
 let handler;const stripe=[],rpcs=[],reservations=new Map();
 // Two tickets bought together share pi_pair: 2 x $40.
 const tickets={'ticket-a':{id:'ticket-a',event_id:80,status:'active',ticket_type_id:'tier',purchase_amount_cents:4000,stripe_payment_intent_id:'pi_pair'},
  'ticket-b':{id:'ticket-b',event_id:80,status:'active',ticket_type_id:'tier',purchase_amount_cents:4000,stripe_payment_intent_id:'pi_pair'}};
 const db={from(table){const eq={};const q={select(){return q},in(){return q},eq(k,v){eq[k]=v;return q},
   maybeSingle:async()=>({data:table==='events'?{id:80,host_id:'host'}:table==='tickets'?tickets[eq.id]:null,error:null}),
   then(resolve){return Promise.resolve({data:table==='orders'?[{id:'order',charge_model:'destination_charge',stripe_payment_intent_id:'pi_pair'}]:[],error:null}).then(resolve)}};return q;},
  async rpc(name,args){rpcs.push({name,args});
   if(name==='begin_legacy_ticket_refund'){let r=reservations.get(args.p_ticket_id);const claimed=!r;if(!r){r={...args,refund_id:null,created_at:new Date().toISOString()};reservations.set(args.p_ticket_id,r);}
    return {data:{ok:true,claimed,request_key:r.p_request_key,refund_id:r.refund_id,created_at:r.created_at},error:null};}
   if(name==='record_legacy_ticket_refund'){reservations.get(args.p_ticket_id).refund_id=args.p_refund_id;}
   return {data:{ok:true},error:null};}};
 const fetch=async(url,init={})=>{const body=new URLSearchParams(init.body||'');stripe.push({url:String(url),method:init.method||'GET',body,key:init.headers?.['Idempotency-Key']});
  return {ok:true,json:async()=>({id:'re_'+stripe.length,status:'pending',amount:Number(body.get('amount'))})};};
 const json=(x,status=200)=>new Response(JSON.stringify(x),{status});
 const base={console:{error(){},warn(){},log(){}},Date,URLSearchParams,encodeURIComponent,Set,fetch};
 const deps={'https://esm.sh/@supabase/supabase-js@2.112.2':{createClient:()=>db},
  '../_shared/verify-session.ts':{verifySession:async()=>'host',jsonResponse:json,errorResponse:(error,status)=>json({error},status),optionsResponse:()=>json({}),corsHeaders:()=>({})},
  '../_shared/rate-limit.ts':{checkRateLimit:()=>({allowed:true})},'../_shared/sentry.ts':{withSentry:(_,fn)=>fn},
  '../_shared/settlement-recovery.ts':compile(path.join(__dirname,'../_shared/settlement-recovery.ts'),base),
  '../_shared/legacy-ticket-refund.ts':compile(path.join(__dirname,'../_shared/legacy-ticket-refund.ts'),base)};
 compile(path.join(__dirname,'index.ts'),{...base,Response,require:n=>{if(!deps[n])throw Error('Unexpected import '+n);return deps[n]},Deno:{env:{get:()=>'configured'},serve:fn=>{handler=fn}}});
 return {stripe,rpcs,reservations,refund:id=>handler(new Request('https://example.test',{method:'POST',body:JSON.stringify({ticket_id:id})}))};
}
test('refunding one ticket of a two-ticket order refunds only that ticket',async()=>{
 const f=fixture();
 const r=await f.refund('ticket-a');assert.equal(r.status,200,await r.clone().text());
 const posts=f.stripe.filter(c=>c.method==='POST');
 assert.equal(posts.length,1);
 assert.equal(posts[0].body.get('payment_intent'),'pi_pair');
 assert.equal(posts[0].body.get('amount'),'4000');
 assert.equal(posts[0].body.get('metadata[ticket_id]'),'ticket-a');
 assert.equal(posts[0].key,'dvnt:refund:organizer:v1:ticket-a:4000');
});
test('the second ticket gets its own refund, and a repeat of the first replays its reservation',async()=>{
 const f=fixture();
 await f.refund('ticket-a');await f.refund('ticket-b');await f.refund('ticket-a');
 const posts=f.stripe.filter(c=>c.method==='POST');
 assert.deepEqual(posts.map(p=>p.key),['dvnt:refund:organizer:v1:ticket-a:4000','dvnt:refund:organizer:v1:ticket-b:4000']);
 assert.ok(f.stripe.some(c=>c.method==='GET'&&c.url.endsWith('/refunds/re_1')));
});
