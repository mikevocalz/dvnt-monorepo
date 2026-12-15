// Executes the actual notification DTO/transform and both Activity row components.
// Only persistence, platform primitives, and unrelated screen dependencies are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const ts = require('typescript');
const esbuild = require('esbuild');
const ROOT = path.resolve(__dirname, '..');
const semanticExports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.resolve(__dirname,'../packages/app/lib/activity/notification-semantic-type.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:semanticExports});
const selections = [];
const row = {
  id: 1, type: 'event_broadcast', entity_type: 'event', entity_id: '90', actor_id: 613,
  actor: { id: 613, username: 'deviantevents', first_name: 'Deviant Events', last_name: null },
  entity_payload: { body: 'Venue changed to the new Miami address.' },
  created_at: '2026-10-12T03:57:28Z', read_at: null,
};
const db = { from(table) {
  const q = {};
  q.select = fields => { selections.push([table, fields]); return q; };
  for (const method of ['eq', 'in', 'order', 'limit']) q[method] = () => q;
  q.setHeader = () => q;
  q.then = (ok, fail) => Promise.resolve({ data: table === 'notifications' ? [row] : table === 'events' ? [{ id: 90, title: 'MIAMI Moonlight' }] : [], count: 1 }).then(ok, fail);
  return q;
} };
// Execute the verified-access helper when the privacy follow-up is present,
// while retaining coverage on the notification fix's standalone base.
const exportsAccess = {};
const accessPath = path.join(ROOT, 'packages/app/lib/api/notification-access.ts');
if (fs.existsSync(accessPath)) vm.runInNewContext(ts.transpileModule(fs.readFileSync(accessPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
  exports: exportsAccess,
  require: name => name.includes('auth/identity') ? { getCurrentUserIdSync: () => 23, getCurrentUserRow: async () => ({ id: 23, authId: 'fixture-viewer' }) }
    : name.includes('supabase-jwt') ? { ensureSupabaseJwt: async subject => subject === 'fixture-viewer' }
    : name.includes('session-lifecycle') ? { getSessionLifecycle: () => ({ epoch: 4, ready: true }) }
    : name.includes('supabase/client') ? { getBridgeRequestEpoch: () => '4' } : {},
});
const exportsApi = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(ROOT, 'packages/app/lib/api/notifications.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
  exports: exportsApi, console, Date, Map, Set,
  require: name => name.includes('follow-identity') ? require('./fixtures/follow-identity.cjs')(()=>23,()=>4,()=>'fixture-viewer') : name.includes('follow-relationships') ? {getOwnFollowRelationships:async()=>[]} : name.includes('notification-semantic-type') ? semanticExports : name.includes('supabase/client') ? { supabase: db }
    : name.includes('notification-access') ? exportsAccess
    : name.includes('auth-helper') ? { getCurrentUserIdSync: () => 23 }
    : {},
});
const icons = ['Heart','MessageCircle','UserPlus','AtSign','Bell','BellOff','CheckCheck','Calendar','Radio','ImageOff','Megaphone'].map(name => `export const ${name}=()=>null;`).join('\n');
const boundaries = {
  // Ticket/follow notification rows do not exercise protected post media.
  '@dvnt/app/lib/media/use-post-preview-lease': 'export const usePostPreviewLease=(_id,fallback)=>fallback;',
  '@dvnt/app/features/settings/follow-requests-setting.web': 'export const FollowRequestsSetting=()=>null;',
  '@dvnt/app/features/settings/follow-requests-setting': 'export const FollowRequestsSetting=()=>null;',

  'zustand': "import {useSyncExternalStore} from 'react';export {createStore} from 'zustand/vanilla';export const create=()=>()=>({});export const useStore=(store,select)=>useSyncExternalStore(store.subscribe,()=>select(store.getState()));",
  'solito/navigation': 'export const useRouter=()=>({});',
  'expo-router': 'export const useRouter=()=>({});export const useFocusEffect=()=>{};',
  '@tanstack/react-query': 'export const useQuery=()=>({});export const useQueryClient=()=>({});',
  '@tanstack/react-virtual': 'export const useVirtualizer=()=>({});',
  'lucide-react': icons,
  'lucide-react-native': icons,
  'react-native': `import React from 'react'; const box=(tag)=>({children,onPress,numberOfLines,...p})=>React.createElement(tag,{...p,onClick:onPress ? e=>{e.stopPropagation();onPress(e)} : undefined},children);export const View=box('div'),Text=box('span'),Pressable=box('div'),ScrollView=box('div');`,
  'react-native-safe-area-context': 'export const useSafeAreaInsets=()=>({});',
  'expo-image': 'export const Image=()=>null;',
  '@dvnt/app/components/list': 'export const LegendList=()=>null;',
  '@dvnt/app/components/ui/video-thumbnail-image': 'export const VideoThumbnailImage=()=>null;',
  '@dvnt/app/components/ui/avatar': `import React from 'react';export const Avatar=({username})=><img alt={username}/>;`,
  '@dvnt/app/components/error-boundary': 'export const ErrorBoundary=()=>null;',
  '@dvnt/app/components/skeletons': 'export const ActivitySkeleton=()=>null;',
  '@dvnt/app/lib/hooks': 'export const useColorScheme=()=>({});',
  '@dvnt/app/lib/hooks/use-tab-bar-inset': 'export const useTabBarInset=()=>0;export const useTabBarTopInset=()=>0;',
  '@dvnt/app/lib/media/resolve-renderable': 'export const resolveRenderableMedia=()=>({});',
  '@dvnt/app/lib/stores/activity-store': 'export const useActivityStore=()=>({});',
  '@dvnt/app/lib/stores/auth-store': 'export const useAuthStore=()=>({});',
  '@dvnt/app/lib/hooks/use-follow': 'export const useFollow=()=>({});',
  '@dvnt/app/lib/hooks/use-bootstrap-notifications': 'export const useBootstrapNotifications=()=>({});',
  // Invite cards are screen-level dependencies, outside these ticket-row assertions.
  // Their real web/native flows are exercised by test-lynk-cohost-invites.cjs.
  '@dvnt/app/features/sneaky-lynk/ui/web/CohostInvites': 'export const PendingCohostInvites=()=>null;',
  '@dvnt/app/features/sneaky-lynk/ui/PendingCohostInvites': 'export const PendingCohostInvites=()=>null;',
  '@dvnt/app/lib/api/notifications': 'export const notificationsApiClient={formatTimeAgo:()=>"3m ago"};',
  '@dvnt/app/lib/hooks/use-notifications-query': 'export const notificationKeys={};export const useBadges=()=>({});',
  '@dvnt/app/lib/stores/unread-counts-store': 'export const useUnreadCountsStore=()=>({});',
  '@dvnt/app/lib/stores/ui-store': 'export const useUIStore=()=>({});',
  '@dvnt/app/lib/api/users': 'export const usersApi={};',
  '@dvnt/app/lib/events/event-lynk': 'export const roomInviteActivityText=()=>"";',
  '@dvnt/app/lib/api/events': 'export const eventsApi={};',
  '@dvnt/app/lib/api/privileged': 'export const acceptCoOrganizerInvite=()=>{};export const declineCoOrganizerInvite=()=>{};',
  '@dvnt/app/lib/routes/post-routes': 'export const navigateToPost=()=>{};export const getPostDetailRoute=id=>`/(protected)/post/${id}`;export const getPostDetailCommentsRoute=id=>`/(protected)/post/${id}/comments`;',
  '@dvnt/app/lib/prefetch': 'export const screenPrefetch=()=>{};',
  '@dvnt/app/lib/perf/stale-time-config': 'export const STALE_TIMES={};',
  '@dvnt/app/lib/query-keys': 'export const postKeys={},profileKeys={},activityKeys={};',
};

(async () => {
 const dtos=[];
 for(const type of ['ticket_comped','ticket_transfer_initiated','ticket_transfer_accepted','ticket_transfer_declined','ticket_transfer_cancelled']) {
  row.type=type;row.entity_payload={ticket_id:'00000000-0000-4000-8000-000000000001',transfer_id:'transfer-1'};
  dtos.push((await exportsApi.notificationsApiClient.getNotifications()).docs[0]);
 }
 const followDtos=[];
 for(const type of ['follow_request','follow_request_approved']) {
  row.type='system';row.entity_type='user';row.entity_id='613';row.entity_payload={semantic_type:type,title:'Follow request',body:'Review in your browser.'};
  const dto=(await exportsApi.notificationsApiClient.getNotifications()).docs[0];
  assert.equal(dto.type,type);assert.equal(dto.sender.username,'deviantevents');
  followDtos.push(dto);
 }
 const build=await esbuild.build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
 import {ActivityRow,webRouteForActivity} from './packages/app/features/activity/activity.web';
 import {ActivityItem} from './packages/app/features/routes/screens/(protected)/(tabs)/activity';
 import {notificationToActivity,getRouteForActivity} from './packages/app/lib/hooks/use-activities-query';
 window.routes=[];window.profiles=[];const root=createRoot(document.getElementById('root'));
 window.renderActivity=(activity)=>{const props={activity,isFollowed:false,isFollowPending:false,onUserPress:u=>window.profiles.push(u),onPostPress:()=>{},onFollowBack:()=>{}};
 flushSync(()=>root.render(<><section id="web"><ActivityRow {...props} onActivityPress={a=>window.routes.push(webRouteForActivity(a))}/></section><section id="native"><ActivityItem {...props} onActivityPress={a=>window.routes.push(getRouteForActivity(a))}/></section></>))};window.renderTicket=index=>window.renderActivity(notificationToActivity(${JSON.stringify(dtos)}[index]));window.renderFollow=index=>window.renderActivity(notificationToActivity(${JSON.stringify(followDtos)}[index]));`,resolveDir:ROOT,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:(process.env.NODE_PATH||'').split(path.delimiter).filter(Boolean),define:{'process.env.NODE_ENV':'"test"','process.env.NEXT_PUBLIC_BUNNY_CDN_URL':'""','process.env.EXPO_PUBLIC_BUNNY_CDN_URL':'""'},plugins:[{name:'fixtures',setup(build){
  build.onResolve({filter:/.*/},args=>{if(Object.hasOwn(boundaries,args.path))return {path:args.path,namespace:'fixture'};if(args.path.startsWith('@dvnt/app/'))return {path:path.join(ROOT,'packages/app',args.path.slice('@dvnt/app/'.length))+'.ts'};});
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:boundaries[args.path],loader:'tsx',resolveDir:ROOT}));
 }}]});
 const {Window}=await import(require.resolve('happy-dom'));const window=new Window({url:'https://offline.invalid',settings:{enableJavaScriptEvaluation:true}});
 try{
  window.console=console;window.document.body.innerHTML='<div id="root"></div>';window.eval(build.outputFiles[0].text);
  for(let i=0;i<dtos.length;i++){
   window.renderTicket(i);await new Promise(r=>setTimeout(r,30));
   for(const platform of ['web','native']){
    const section=window.document.querySelector('#'+platform);assert.ok(section.textContent.trim());
    if(i===1){assert.ok(section.textContent.includes("View your tickets"));assert.equal(section.textContent.includes("Tap to accept or decline"),false);}
    const expected=i===0 ? (platform==='web'?'/feed/ticket/':'/(protected)/ticket/')+'00000000-0000-4000-8000-000000000001' : platform==='web'?'/feed/events/my-tickets':'/(protected)/events/my-tickets';
    const target=section.querySelector('[role="button"],button')||section.firstElementChild;
    for(let repeat=0;repeat<2;repeat++){const before=window.routes.length;target.click();assert.equal(window.routes.length,before+1);assert.equal(window.routes.at(-1),expected);}
   }
  }
  for(let i=0;i<2;i++){
   window.renderFollow(i);
   for(const platform of ['web','native']){
    const section=window.document.querySelector('#'+platform);
    assert.ok(section.textContent.includes(i===0?' requested to follow you.':' accepted your follow request.'));
    section.firstElementChild.click();
    assert.equal(window.routes.at(-1),i===0?(platform==='web'?'/settings/privacy#follow-requests':'/settings/privacy'):(platform==='web'?'/profile/deviantevents':'/(protected)/profile/deviantevents'));
   }
  }
  // Legacy clients leave system rows unnormalized: exercise the unchanged system rendering.
  window.renderActivity({id:'legacy',type:'system',entityType:'user',entityId:'42',user:{username:'actor',avatar:''},timeAgo:'now',isRead:true,payload:{title:'New follow request',body:'Open dvntapp.live in your browser: Settings > Privacy > Follow requests.'}});
  for(const platform of ['web','native']){
    const section=window.document.querySelector('#'+platform);
    assert.ok(section.textContent.includes('New follow request'));
    assert.ok(section.textContent.includes('in your browser'));
    assert.equal([...section.querySelectorAll('button')].some(button=>['Follow','Following','Follow Back'].includes(button.textContent.trim())),false);
  }
  const fixtures = [
   {type:'follow_request',entityType:'user',entityId:'42',web:'/settings/privacy#follow-requests',native:'/settings/privacy',text:' requested to follow you.'},
   {type:'follow_request_approved',entityType:'user',entityId:'42',web:'/profile/actor',native:'/(protected)/profile/actor',text:' accepted your follow request.'},
   {type:'like',postId:'42',web:'/feed/post/42',native:'/(protected)/post/42'},
   {type:'event_broadcast',entityType:'event',entityId:'90',web:'/feed/events/90',native:'/(protected)/events/90'},
  ];
  for(const fixture of fixtures){
   window.renderActivity({...fixture,id:'fixture',user:{username:'actor',avatar:''},timeAgo:'now',isRead:false});
   for(const platform of ['web','native']){
    const section=window.document.querySelector('#'+platform);
    if(fixture.text){
      assert.ok(section.textContent.includes(fixture.text));
      assert.equal([...section.querySelectorAll('button')].some(button=>['Follow','Following','Follow Back'].includes(button.textContent.trim())),false,'request/approval rows must not offer a misleading follow-back action');
    }
    for(let repeat=0;repeat<2;repeat++){
     section.firstElementChild.click();assert.equal(window.routes.at(-1),fixture[platform]);
     const before=window.routes.length;
     const avatar=section.querySelector('img');assert.ok(avatar);avatar.parentElement.click();
     assert.equal(window.profiles.at(-1),'actor');assert.equal(window.routes.length,before,'profile must not also open activity');
    }
    if(platform==='web'){
     const row=section.firstElementChild;
     row.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
     assert.equal(window.routes.at(-1),fixture.web);
    }
   }
  }
  console.log('PASS: follow request/approval copy and routes, no misleading follow-back, activity/profile separation, repeated clicks and keyboard');
  console.log('PASS: 5 ticket notification types through actual DTO + actual web/native rows, 20 repeated click route assertions');
 }finally{await window.happyDOM.abort();}
})().catch(e=>{console.error(e);process.exitCode=1;});
