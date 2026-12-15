#!/usr/bin/env node
/** Mounts the real web Finance, Disputes and event-management screens with
 * fixture APIs and checks what an organizer sees: unverified balances are not
 * $0.00, an outage is not "No disputes", cases are ordered by deadline and are
 * keyboard-reachable buttons, and Finance is offered only to the event owner.
 * Stores, presentation helpers and copy are the real modules. */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'..');
const deps=(process.env.NODE_PATH||'').split(path.delimiter).filter(Boolean);
const resolve=n=>require.resolve(n,{paths:[...deps,ROOT]});
const {build}=require(resolve('esbuild'));
const fixtures={
 'finance-fixture':`import {create} from 'zustand';
  export const state={pushes:[],connect:null,summary:null,disputes:null,pages:{},cursors:[],fail:{connect:false,summary:false,disputes:false,more:false},calls:{connect:0,summary:0,disputes:0},role:'owner'};
  export const useAuth=create(()=>({authStatus:'authenticated',user:{id:'owner-1'},isAuthenticated:true}));
  export const router={push:p=>state.pushes.push(p),back(){}};`,
 'solito/navigation':`import {router} from 'finance-fixture';export const useRouter=()=>router;export const useParams=()=>({id:'17'});`,
 '@dvnt/app/lib/stores/auth-store':`import {useAuth} from 'finance-fixture';export const useAuthStore=Object.assign(sel=>useAuth(sel),{getState:()=>useAuth.getState()});`,
 '@dvnt/app/lib/api/payments':`import {state} from 'finance-fixture';
  const wait=()=>new Promise(r=>setTimeout(r,0));
  export const connectApi={async getStatus(){state.calls.connect++;await wait();if(state.fail.connect)throw Error('fixture connect down');return state.connect;},async getOnboardingLink(){return {url:null};}};
  export const hostPayoutsApi={async getSummary(){state.calls.summary++;await wait();if(state.fail.summary)throw Error('fixture summary down');return state.summary;}};
  export const hostDisputesApi={async list(cursor){state.calls.disputes++;state.cursors.push(cursor);await wait();if(state.fail.disputes)throw Error('fixture disputes down');
   if(cursor){if(state.fail.more)throw Error('fixture page down');return state.pages[cursor];}return state.disputes;}};`,
 'react-native':`export const Platform={OS:'web',select:o=>o.web??o.default};`,
 'react-native-mmkv':`export const createMMKV=()=>{throw Error('native only');};`,
 '@dvnt/ui':`import React from 'react';export const Dialog=({open,title,children,footer})=>open?<div role="dialog" aria-label={title}>{children}<div>{footer}</div></div>:null;`,
 '@tanstack/react-virtual':`export const useVirtualizer=({count})=>({getTotalSize:()=>count*140,getVirtualItems:()=>Array.from({length:count},(_,index)=>({index,key:index,start:index*140})),measureElement:()=>{}});`,
 // Organizer screen dependencies (role is the only input under test).
 '@dvnt/app/lib/api/tickets':`export const tickets={getEventTickets:async()=>[]};export const ticketsApi={};`,
 '@dvnt/app/lib/hooks/use-event-role':`import {state} from 'finance-fixture';const refetch=async()=>({isSuccess:true,data:state.role});export const useEventRole=()=>({role:state.role,hasResolved:true,isPending:false,isPaused:false,isError:false,refetch});`,
 '@dvnt/app/lib/api/organizer':`export const organizerApi={};`,
 '@dvnt/app/lib/api/event-drafts':`export const eventDraftsApi={};`,
 '@dvnt/app/lib/stores/ui-store':`const ui={showToast(){}};export const useUIStore=sel=>sel(ui);`,
 '@dvnt/app/lib/stores/offline-checkin-store':`const o={hasOfflineData:()=>false,lastDownloaded:{},pendingScans:[]};export const useOfflineCheckinStore=()=>o;`,
};
fixtures['lucide-react']=`const I=()=>null;export default I;export {I as AlertTriangle,I as Clock,I as ShieldAlert,I as X,I as DollarSign,I as Banknote,I as BarChart3,I as Settings,I as Palette,I as ChevronRight,I as AlertCircle,I as ExternalLink,I as CreditCard,I as Shield,I as ArrowLeft,I as CheckCircle,I as CloudUpload,I as Megaphone,I as QrCode,I as Tag,I as Undo2,I as User,I as Users,I as WifiOff,I as XCircle,I as CopyPlus,I as Nfc};`;
const entry=`import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {state,useAuth} from 'finance-fixture';
import {HostPaymentsScreen} from './packages/app/features/settings/host-payments.web';
import {HostDisputesScreen} from './packages/app/features/settings/host-disputes.web';
import {EventOrganizerScreen} from './packages/app/features/events/organizer.web';
import {useHostFinanceUIStore} from './packages/app/features/settings/host-finance-ui-store';
import {useHostDisputesUIStore} from './packages/app/features/settings/host-disputes-ui-store';
export {state,useAuth,act};
const screens={finance:HostPaymentsScreen,disputes:HostDisputesScreen,organizer:EventOrganizerScreen};
export const resetStores=()=>{useHostFinanceUIStore.getState().reset();useHostDisputesUIStore.getState().reset();};
export const mount=(node,name)=>{const root=createRoot(node);const C=screens[name];return {render:()=>root.render(<C/>),unmount:()=>root.unmount()};};`;
const active={status:'active',chargesEnabled:true,payoutsEnabled:true,pendingVerification:[]};
const summary={availableBalanceCents:2500,pendingBalanceCents:700,balanceVerified:true,nextReleaseAt:'2026-12-18T17:00:00Z',nextRecordedNetCents:12345,currency:'usd',payoutsEnabled:true,totalPayoutsCents:0,totalEventsPaidOut:0};
const d=(o)=>({orderId:null,providerVerified:true,status:'under_review',amountCents:1000,currency:'usd',reason:'general',createdAt:'2026-12-01T00:00:00Z',actionRequired:false,...o});
(async()=>{
 const {Window}=await import(resolve('happy-dom'));const window=new Window({url:'https://finance-fixture.invalid'});
 Object.assign(global,{window,document:window.document,HTMLElement:window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'organizer-finance-'));let count=0;
 try{
  await build({stdin:{contents:entry,resolveDir:ROOT,loader:'tsx'},bundle:true,platform:'node',format:'cjs',jsx:'automatic',outfile:path.join(dir,'test.cjs'),nodePaths:deps,logLevel:'error',tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},
   alias:Object.fromEntries(['react','react-dom','zustand'].map(n=>[n,path.dirname(resolve(n+'/package.json'))])),
   plugins:[require('./lib/tron-harness.cjs').esbuildPlugin({ platform: 'web' }), {name:'finance-fixtures',setup(b){b.onResolve({filter:/.*/},a=>{if(Object.hasOwn(fixtures,a.path))return {path:a.path,namespace:'fixture'};if(a.path.startsWith('@dvnt/app/')){const stem=path.join(ROOT,'packages/app',a.path.slice(10));for(const suffix of ['','.ts','.tsx','.web.tsx'])if(fs.existsSync(stem+suffix)&&fs.statSync(stem+suffix).isFile())return {path:stem+suffix};}});b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path],loader:'tsx',resolveDir:ROOT}));}}]});
  const f=require(path.join(dir,'test.cjs'));
  const tick=()=>f.act(async()=>{for(let i=0;i<20;i++)await new Promise(r=>setTimeout(r,1));});
  const flush=async fn=>{await f.act(async()=>{await fn?.();});await tick();await tick();};
  const text=()=>document.body.textContent.replace(/\s+/g,' ');
  const row=label=>{const dt=[...document.querySelectorAll('dt')].find(e=>e.textContent.trim()===label);assert.ok(dt,`Missing row ${label}`);return dt.nextElementSibling.textContent.trim();};
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
  const quiet=async fn=>{const e=console.error;console.error=()=>{};try{await fn();}finally{console.error=e;}};
  async function withScreen(name,fn){f.resetStores();const node=document.createElement('div');document.body.append(node);const app=f.mount(node,name);try{await quiet(async()=>{await flush(()=>app.render());await flush();});await fn(app);}finally{await flush(()=>app.unmount());node.remove();}}
  const ok=msg=>{count++;console.log(`ok ${count} - ${msg}`);};

  // Finance
  Object.assign(f.state,{connect:active,summary,fail:{connect:false,summary:false,disputes:false}});
  await withScreen('finance',async()=>{
   assert.equal(row('Available in Stripe'),'$25.00');assert.equal(row('Still processing in Stripe'),'$7.00');
   assert.equal(row('Next DVNT payout'),'$123.45');assert.match(row('DVNT release date'),/Dec 18, 2026/);
   assert.equal(row('Bank arrival'),'Shown in Stripe after release');
   assert.ok(!/business days/i.test(text()),'no fixed bank-day promise');
   ['Payout History','Transactions','Disputes','Bank & Verification','Receipt Branding'].forEach(l=>assert.ok([...document.querySelectorAll('button')].some(b=>b.textContent.includes(l)),`keeps ${l}`));
  });ok('Finance shows verified Stripe balances, the dated DVNT record and separate bank guidance');

  f.state.summary={...summary,balanceVerified:false,availableBalanceCents:0,pendingBalanceCents:0};
  await withScreen('finance',async()=>{
   assert.equal(row('Available in Stripe'),'Not available');assert.equal(row('Still processing in Stripe'),'Not available');
   assert.ok(!text().includes('$0.00'),'unverified balance is never $0.00');
   assert.match(text(),/Couldn’t confirm every figure/);
   const calls=f.state.calls.connect;f.state.summary=summary;await quiet(()=>flush(()=>button('Check again').click()));
   assert.ok(f.state.calls.connect>calls);assert.equal(row('Available in Stripe'),'$25.00');
  });ok('Finance shows an unverified balance as not available and recovers on Check again');

  f.state.fail.summary=true;
  await withScreen('finance',async()=>{assert.equal(row('Available in Stripe'),'Not available');assert.ok(!text().includes('$0.00'));});
  f.state.fail.summary=false;f.state.fail.connect=true;
  await withScreen('finance',async()=>{
   assert.match(text(),/Couldn’t check your Stripe account/);assert.ok(!text().includes('Connect with Stripe'),'an outage is not shown as a disconnected account');
   f.state.fail.connect=false;await quiet(()=>flush(()=>button('Try again').click()));assert.equal(row('Available in Stripe'),'$25.00');
  });ok('a failed status or summary read is an error or "Not available", never a disconnected account or $0.00');

  // Account switch: the second owner never sees the first owner's numbers.
  await withScreen('finance',async()=>{
   assert.equal(row('Available in Stripe'),'$25.00');
   f.state.summary={...summary,availableBalanceCents:111};
   await quiet(()=>flush(()=>f.useAuth.setState({user:{id:'owner-2'}})));
   assert.equal(row('Available in Stripe'),'$1.11');
  });f.useAuth.setState({user:{id:'owner-1'}});f.state.summary=summary;
  ok('switching accounts reloads Finance for the new owner');

  // Disputes
  const due=(iso)=>({status:'needs_response',actionRequired:true,evidenceDueBy:iso});
  f.state.disputes={hasMore:false,coverageIncomplete:false,data:[
   d({id:'won',status:'won',createdAt:'2026-12-10T00:00:00Z',eventTitle:'Closed Night'}),
   d({id:'late',orderId:'ord_late',eventTitle:'Late Night',amountCents:5000,...due('2026-12-30T17:00:00Z')}),
   d({id:'soon',orderId:'ord_soon',eventTitle:'Soon Night',amountCents:4250,reason:'product_not_received',...due('2026-12-16T17:00:00Z')}),
   d({id:'direct',eventTitle:'',amountCents:900,...due('2026-12-20T17:00:00Z')}),
  ]};
  await withScreen('disputes',async()=>{
   const rows=[...document.querySelectorAll('ul[aria-label="Disputes"] > li > button')];
   assert.deepEqual(rows.map(b=>b.textContent.match(/(Soon|Late|Closed) Night|Charge on your Stripe account/)[0]),['Soon Night','Charge on your Stripe account','Late Night','Closed Night']);
   rows.forEach(b=>assert.equal(b.getAttribute('type'),'button'));
   assert.match(text(),/3 cases need a response\. Earliest deadline first\./);
   assert.match(rows[0].textContent,/\$42\.50/);assert.match(rows[0].textContent,/Respond by Dec 16, 2026, \d+:00 [AP]M [A-Z]{2,5}/);
   assert.ok(!text().includes('No disputes'));
   await flush(()=>rows[0].click());
   const dialog=document.querySelector('[role="dialog"]');assert.ok(dialog);
   assert.match(dialog.textContent,/didn't get their ticket/);assert.match(dialog.textContent,/check-in record/);assert.match(dialog.textContent,/Submit evidence in your Stripe dashboard/);
   await flush(()=>button('View order').click());assert.equal(f.state.pushes.at(-1),'/settings/order/ord_soon');
   const direct=[...document.querySelectorAll('ul[aria-label="Disputes"] > li > button')][1];await flush(()=>direct.click());
   assert.ok(document.querySelector('[role="dialog"]'));assert.equal(button('View order'),undefined,'no order link without a matched order');
  });ok('Disputes lists action cases by earliest deadline with amount, time zone, evidence and a real order link only');

  f.state.fail.disputes=true;
  await withScreen('disputes',async()=>{
   assert.match(text(),/Couldn't load disputes/);assert.ok(!text().includes('No disputes'));
   assert.equal(document.querySelector('[role="alert"]')?.textContent.includes('Couldn'),true);
   f.state.fail.disputes=false;f.state.disputes={data:[],hasMore:false,coverageIncomplete:false};
   await quiet(()=>flush(()=>button('Try again').click()));assert.match(text(),/No disputes/);
  });ok('a failed dispute load is an alert with retry, not an empty list');

  for(const result of [{data:[],hasMore:false,coverageIncomplete:true},{data:[],hasMore:false}]){
   f.state.disputes=result;
   await withScreen('disputes',async()=>{assert.match(text(),/No cases loaded/);assert.match(text(),/doesn't mean you have no disputes/);assert.ok(!/No disputes When/.test(text()));});
  }
  f.state.disputes={data:[d({id:'u',orderId:'ord_u',providerVerified:false,actionRequired:true,amountCents:777777,eventTitle:'Unmatched'})],hasMore:false,coverageIncomplete:true};
  await withScreen('disputes',async()=>{
   assert.match(text(),/This list may be missing cases/);assert.match(text(),/Amount unavailable/);assert.match(text(),/Status unavailable/);assert.ok(!text().includes('7,777.77'));assert.ok(!/Respond by/.test(text()));
  });ok('incomplete coverage and unmatched cases never read as a confirmed empty list or a confirmed amount');

  // Paging: Load more appends the next page, a failed page keeps what's loaded.
  f.state.disputes={hasMore:true,cursor:'c1',coverageIncomplete:false,data:[d({id:'p1',eventTitle:'Page One Night',status:'won'})]};
  f.state.pages={c1:{hasMore:false,coverageIncomplete:false,data:[d({id:'p2',orderId:'ord_p2',eventTitle:'Page Two Night',amountCents:3100,...due('2026-12-17T17:00:00Z')})]}};
  await withScreen('disputes',async()=>{
   assert.match(text(),/More cases to load/);assert.ok(!text().includes('No disputes'));
   f.state.fail.more=true;await quiet(()=>flush(()=>button('Load more').click()));
   assert.match(text(),/Couldn't load more cases/);assert.match(text(),/Page One Night/,'loaded cases stay on screen');
   f.state.fail.more=false;await flush(()=>button('Load more').click());
   assert.equal(f.state.cursors.at(-1),'c1');
   const rows=[...document.querySelectorAll('ul[aria-label="Disputes"] > li > button')].map(b=>b.textContent);
   assert.match(rows[0],/Page Two Night/,'a case needing a response sorts first after merging');assert.match(rows[1],/Page One Night/);
   assert.equal(button('Load more'),undefined,'no Load more once the last page is in');
   assert.match(text(),/1 case needs a response/);
  });
  f.state.disputes={hasMore:false,coverageIncomplete:true,data:[d({id:'o1',orderId:'ord_o1',providerVerified:false,status:'unverified',amountCents:null,currency:null,reason:null,eventTitle:'Unmatched Night'})]};
  await withScreen('disputes',async()=>{assert.match(text(),/Status unavailable/);assert.match(text(),/Amount unavailable/);assert.ok(!/Under review/i.test(text()));});
  ok('Load more appends the next page, survives a failed page, and unverified cases show no Stripe status');

  // Organizer entry point
  for(const role of ['owner','staff']){
   f.state.role=role;
   await withScreen('organizer',async()=>{
    const finance=[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Finance'));
    if(role==='owner'){assert.ok(finance,'owner sees Finance');await flush(()=>finance.click());assert.equal(f.state.pushes.at(-1),'/settings/host-payments');}
    else assert.equal(finance,undefined,'staff do not see Finance');
   });
  }
  ok('event management offers Finance to the owner only');
  console.log(`# ${count} organizer finance DOM checks passed`);
 }finally{fs.rmSync(dir,{recursive:true,force:true});await window.happyDOM.close();}
})().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
