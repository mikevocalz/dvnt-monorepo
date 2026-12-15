#!/usr/bin/env node
/** Owner switch and sign-out clear every organizer finance store. Uses the
 * real auth store, storage reset registry, payments store and the Finance /
 * Disputes UI stores; only the network auth client, MMKV and React Native
 * platform are fixtures. */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'..');
const deps=(process.env.NODE_PATH||'').split(path.delimiter).filter(Boolean);
const resolve=n=>require.resolve(n,{paths:[...deps,ROOT]});
const {build}=require(resolve('esbuild'));
const fixtures={
 'react-native':`export const Platform={OS:'web',select:o=>o.web??o.default};`,
 'react-native-mmkv':`export const createMMKV=()=>{throw Error('MMKV is native only');};`,
 '../auth-client':`export const authClient={};export const handleSignOut=async()=>{};`,
 '../api/auth':`export const auth={};`,
 '../auth/auth-logger':`export const logAuth=()=>{};`,
 '../auth/identity':`export const clearUserRowCache=()=>{};export const syncAuthUser=async()=>{};`,
 '../api/privileged':`export const syncAuthUser=async()=>{};`,
 '../../features/live-surface/native/ios-bridge':`export const endLiveActivity=()=>{};`,
};
const entry=`
export {useAuthStore} from './packages/app/lib/stores/auth-store';
export {usePaymentsStore} from './packages/app/lib/stores/payments-store';
export {useHostFinanceUIStore} from './packages/app/features/settings/host-finance-ui-store';
export {useHostDisputesUIStore} from './packages/app/features/settings/host-disputes-ui-store';`;
(async()=>{
 const {Window}=await import(resolve('happy-dom'));const window=new Window({url:'https://reset-fixture.invalid'});
 Object.assign(global,{window,document:window.document,localStorage:window.localStorage});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'organizer-reset-'));
 try{
  await build({stdin:{contents:entry,resolveDir:ROOT,loader:'ts'},bundle:true,platform:'node',format:'cjs',outfile:path.join(dir,'t.cjs'),nodePaths:deps,logLevel:'error',
   alias:{zustand:path.dirname(resolve('zustand/package.json'))},
   plugins:[{name:'reset-fixtures',setup(b){
    b.onResolve({filter:/.*/},a=>{if(Object.hasOwn(fixtures,a.path))return {path:a.path,namespace:'fixture'};if(a.path.startsWith('@dvnt/app/')){const stem=path.join(ROOT,'packages/app',a.path.slice(10));for(const s of ['','.ts','.tsx'])if(fs.existsSync(stem+s)&&fs.statSync(stem+s).isFile())return {path:stem+s};}});
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path],loader:'js'}));}}]});
  const quiet=console.log;console.log=()=>{};
  const m=require(path.join(dir,'t.cjs'));
  const seed=owner=>{
   m.usePaymentsStore.setState({payoutSummary:{availableBalanceCents:2500},connectAccount:{status:'active'},hostDisputes:[{id:'du_1'}],methods:[{id:'pm_1'}],purchases:[{id:'ord_1'}]});
   m.useHostFinanceUIStore.getState().begin(owner);m.useHostFinanceUIStore.getState().resolve(owner,{account:{status:'active'},payoutSummary:{availableBalanceCents:2500}});
   m.useHostDisputesUIStore.getState().begin(owner);m.useHostDisputesUIStore.getState().resolve(owner,{data:[{id:'du_1'}],hasMore:true,cursor:'c1',coverageIncomplete:false});
   m.useHostDisputesUIStore.getState().open('du_1');
  };
  const assertCleared=label=>{
   const p=m.usePaymentsStore.getState();
   assert.equal(p.payoutSummary,null,`${label}: payout summary`);assert.equal(p.connectAccount,null,`${label}: connect account`);
   assert.deepEqual(p.hostDisputes,[],`${label}: disputes`);assert.deepEqual(p.methods,[],`${label}: payment methods`);assert.deepEqual(p.purchases,[],`${label}: purchases`);
   const fin=m.useHostFinanceUIStore.getState();assert.equal(fin.snapshot,null,`${label}: finance snapshot`);assert.equal(fin.ownerId,null);
   const dis=m.useHostDisputesUIStore.getState();assert.equal(dis.result,null,`${label}: dispute queue`);assert.equal(dis.selectedId,null);assert.equal(dis.ownerId,null);
  };
  let count=0;const ok=msg=>{count++;quiet(`ok ${count} - ${msg}`);};

  m.useAuthStore.getState().setUser({id:'owner-1',email:'one@fixture.invalid'});
  seed('owner-1');
  m.useAuthStore.getState().setUser({id:'owner-1',email:'one@fixture.invalid'});
  assert.equal(m.usePaymentsStore.getState().payoutSummary.availableBalanceCents,2500,'same owner keeps data');
  assert.equal(m.useHostDisputesUIStore.getState().result.data.length,1);
  ok('re-setting the same owner keeps loaded finance data');

  m.useAuthStore.getState().setUser({id:'owner-2',email:'two@fixture.invalid'});
  assertCleared('owner switch');ok('switching owners clears payments, Finance and Disputes stores');

  seed('owner-2');
  await m.useAuthStore.getState().logout();
  assertCleared('sign-out');ok('signing out clears payments, Finance and Disputes stores');
  quiet(`# ${count} organizer finance reset checks passed`);
 }finally{fs.rmSync(dir,{recursive:true,force:true});await window.happyDOM.close();}
})().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
