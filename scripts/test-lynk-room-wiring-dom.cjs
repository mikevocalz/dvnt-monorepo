#!/usr/bin/env node
/**
 * The production web room (RoomInner from room.web.tsx) rendered in happy-dom
 * with the production Tailwind CSS, to check wiring that used to be asserted on
 * source text:
 *   - the stage section takes its height floor from stageFloorClass, and the
 *     short-landscape query (not a width query) switches header, stage and dock;
 *   - reporting opens a dialog, sends one row through report-room.ts, locks
 *     while in flight, never touches the room, and never shows server text;
 *   - the room sits inside SecureCaptureBoundary and a capture attempt reaches
 *     captureBroadcast.notifyLocalCapture;
 *   - media comes from the Fishjam conference (docs/adr/005) for this room and
 *     the stage renders every publisher;
 *   - the time-limit dialog quotes the free plan's minutes from plans.ts.
 * Only account, server, media and device boundaries are fixtures. No account,
 * camera, microphone, network or live room is used. happy-dom evaluates media
 * queries but does no layout, so pixel geometry stays with
 * test-lynk-layout-browser.cjs.
 *
 * Run: NODE_PATH=<lynk-layout fixture>/node_modules node scripts/test-lynk-room-wiring-dom.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const source = (relative) => path.join(ROOT, relative);
const dependencyPaths = [ROOT, source('apps/web'), ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
const resolve = (name) => require.resolve(name, { paths: dependencyPaths });
const load = (name) => require(resolve(name));
const nodePaths = [...new Set(dependencyPaths.flatMap((p) => [p, path.join(p, 'node_modules')]))];
const lynk = 'packages/app/features/sneaky-lynk/';

const fixture = `
  import { create } from 'zustand';
  import { useEffect } from 'react';
  export const noop = () => {};
  export const localUser = { id:'fixture-host', authId:'fixture-auth', username:'Local Host', displayName:'Local Host', avatar:'', isVerified:true };
  export const useFixture = create(() => ({ role:'host', publishers:2 }));
  export const f = window.fixture = { actions:[], toasts:[], routes:[], sent:[], reports:[], reportMode:'ok', captures:[], captureHooks:[], broadcasts:[], roster:[], membersSync:null };
  function roster() {
    const c = useFixture.getState();
    return [{userId:localUser.id,role:c.role,status:'active',handRaised:false,displayName:localUser.displayName, ...c.appearance},
      ...Array.from({length:c.publishers-1},(_,i)=>({userId:'publisher-'+String(i+1).padStart(2,'0'),rtcPeerId:'peer-publisher-'+(i+1),role:'participant',status:'active',handRaised:false,displayName:'Participant '+(i+1), roomMemberId:71+i, ...c.remoteAppearance}))];
  }
  f.configure = patch => { useFixture.setState(patch); f.roster=roster(); f.membersSync?.(f.roster); };
  f.roster = roster();
  f.deadline = new Date(Date.now() + 30 * 1000).toISOString();
  // Stands in for FishjamConference.web: reports conference media for the
  // granted room, one remote stream per roster publisher's rtcPeerId.
  const media = { goLive:async()=>{}, end:noop, retryMedia:noop, retryCapture:noop, setMicEnabled:noop, pauseMicForHost:noop, setCameraEnabled:noop,
    attachCanvas:noop, registerLocalPresentation:()=>noop, state:'live', isLive:true, error:null, micEnabled:false, cameraEnabled:false,
    cameraActive:false, microphoneActive:false, cameraError:null, microphoneError:null, captureError:null, localStream:null,
    localAudioStream:null, coPublishers:[], viewerCount:0 };
  export const pendingConference = { ...media, state:'connecting', isLive:false, remote:new Map() };
  export function FishjamConference({ grant, canPublish, onMedia }) {
    f.broadcasts.push({id:grant.roomId.replace(/^fj-/, ''), canPublish});
    const c = useFixture();
    useEffect(() => {
      const remote = new Map(f.roster.filter(m=>m.rtcPeerId).map(m=>[m.rtcPeerId, {video:null, audio:null}]));
      onMedia?.({ ...media, remote });
    }, [c, onMedia]);
    return null;
  }
  const record = name => async (...args) => { f.actions.push(name); return {ok:true}; };
  export const videoApi = {
    subscribeToMembers:(_id,_change,options)=>{f.membersSync=options.onSync;queueMicrotask(()=>f.membersSync?.(f.roster));return()=>{f.membersSync=null}},
    subscribeToRoomEvents:()=>()=>{},
    readPrivateRoomChat:async (roomId, memberId, target) => {
      f.directRead = [roomId, memberId, target];
      return f.directRows ?? [];
    },
    sendPrivateRoomChat:async (roomId, memberId, target, requestId, body) => {
      f.directSend = [roomId, memberId, target, requestId, body];
      f.directRows = [{message_id:1,peer_member_id:target,mine:true,body,created_at:new Date().toISOString()}];
    },
    setMyRoomAppearance:async (roomId, memberId, nickname, preset) => {
      f.appearanceWrite = [roomId, memberId, nickname, preset];
      if (f.failAppearance) throw new Error('SECRET');
      f.configure({appearance:{...useFixture.getState().appearance, roomNickname:nickname, roomAvatarPreset:preset}});
    },
    muteAll:record('muteAll'),unmuteAll:record('unmuteAll'),mutePeer:record('mute'),unmutePeer:record('unmute'),
    promotePeer:record('promote'),demotePeer:record('demote'),kickUser:record('kick'),changeRole:record('changeRole'),
  };
  const joined = () => ({ok:true,data:{peer:{id:'peer-local',role:useFixture.getState().role},user:{...localUser,isAnonymous:false,anonLabel:null},token:'fixture-peer-token',
    room:{id:'fixture-room',title:'Friday friends',hasVideo:true,endsAt:f.deadline,mediaTransport:'fishjam-webrtc',fishjamRoomId:'fj-fixture-room',fishjamAppId:'fixture-app'}}});
  export const sneakyLynkApi = { joinRoom:async()=>{f.actions.push('joinRoom');return joined()}, getRoomById:async id=>({id,title:'Friday friends',hasVideo:true,status:'open',isLive:true}),
    endRoom:record('endRoom'), leaveRoom:record('leaveRoom'), toggleHand:record('toggleHand') };
  export const subscribeToRoomComments=(_id,_new,options)=>{queueMicrotask(()=>options.onSync?.([]));return()=>{}};
  export const postRoomComment=async params=>{f.sent.push(params.body);return {...params,id:1,createdAt:new Date().toISOString()}};
`;

const boundaries = new Map([
  ['fixture', fixture],
  ['solito/navigation', `import {f} from 'fixture';const router={push:path=>f.routes.push(path),back:()=>{},replace:path=>f.routes.push(path)};export const useRouter=()=>router;export const useParams=()=>({id:'fixture-room'});export const useSearchParams=()=>new URLSearchParams();`],
  ['@dvnt/app/lib/stores/auth-store', `import {create} from 'zustand';import {localUser} from 'fixture';export const useAuthStore=create(()=>({user:localUser,isAuthenticated:true,_hasHydrated:true,authStatus:'authenticated'}));`],
  ['@dvnt/app/lib/stores/ui-store', `import {create} from 'zustand';import {f} from 'fixture';export const useUIStore=create(()=>({showToast:(...args)=>f.toasts.push(args)}));`],
  ['@dvnt/app/lib/lynk/FishjamConference.web', `export {FishjamConference,pendingConference} from 'fixture';`],
  ['@fishjam-cloud/react-client', `const wrong=()=>{throw Error('This fixture never starts WebRTC');};export const FishjamProvider=wrong,useConnection=wrong,useCamera=wrong,useMicrophone=wrong,usePeers=wrong;`],
  ['@dvnt/app/lib/lynk/useSpeakingDetection.web', `export const useSpeakingDetection=()=>false;`],
  ['@dvnt/app/lib/lynk/useSpeakingPresence', `const empty={};export const useSpeakingPresence=()=>empty;`],
  ['@dvnt/app/lib/subscription/use-entitlements', `export const useEntitlements=()=>({entitlements:{planKey:'free',sessionMinutes:5},isLoading:false});`],
  ['@dvnt/app/lib/hooks/use-verified-gate', `export const useVerifiedGate=()=>(_reason,callback)=>{callback()};`],
  ['@dvnt/app/features/video/api', `export {videoApi} from 'fixture';`],
  ['@dvnt/app/lib/api/events', `export const eventsApi={getLynkEventDoor:async()=>null,getEventByLynkRoom:async()=>null};`],
  ['@dvnt/observability', `export const addSentryBreadcrumb=()=>{};`],
  ['@dvnt/ui', `export {ConnectionBanner} from '${source('packages/ui/src/video/ConnectionBanner.web.tsx')}';export {RoomTimer} from '${source('packages/ui/src/video/RoomTimer.web.tsx')}';export {Dialog} from '${source('packages/ui/src/form/Dialog.web.tsx')}';`],
  ['@dvnt/app/lib/secure-capture', `export {SecureCaptureBoundary} from '${source('packages/app/lib/secure-capture/SecureCaptureBoundary.tsx')}';`],
  [source(lynk + 'api/supabase'), `export {sneakyLynkApi} from 'fixture';`],
  [source(lynk + 'api/room-entry-identity'), `export const getRoomEntryIdentity=async()=>({kind:'choice'});`],
  [source(lynk + 'api/comments'), `export {subscribeToRoomComments,postRoomComment} from 'fixture';`],
  [source('packages/app/features/video/api'), `export {videoApi} from 'fixture';`],
  [source(lynk + 'hooks/useRoomHeartbeat'), `export const useRoomHeartbeat=()=>{};`],
  [source(lynk + 'hooks/useEventLynkWaitingRoom'), `export const useEventLynkWaitingRoom=()=>{};`],
  // The capture broadcast hook talks to a realtime channel; the fixture keeps
  // the callback it hands the room so the test can see what the room calls.
  [source(lynk + 'hooks/useSneakyLynkCaptureBroadcast'), `import {f} from 'fixture';const value={notifyLocalCapture:kind=>f.captures.push(kind)};export const useSneakyLynkCaptureBroadcast=options=>{f.captureHooks.push(options);return value};`],
  [source('packages/app/features/video/useRoomLifecycle'), `const value={notifyEnded:()=>{}};export const useRoomLifecycle=()=>value;`],
  [source(lynk + 'session/useRoomSession'), `export const useRoomSession=()=>({state:'connected'});export const bannerPhaseFor=s=>s.state;`],
  [source(lynk + 'stores/lynk-history-store'), `import {create} from 'zustand';export const useLynkHistoryStore=create(()=>({endRoom:()=>{}}));`],
  [source(lynk + 'hooks/useRoomReactions'), `import {f} from 'fixture';export const useRoomReactions=()=>({reactions:[],sendReaction:emoji=>f.actions.push('reaction:'+emoji)});`],
  ['react-native-safe-area-context', `const insets={top:0,right:0,bottom:0,left:0};export const useSafeAreaInsets=()=>insets;`],
  ['expo-haptics', `export const impactAsync=async()=>{};export const notificationAsync=async()=>{};export const ImpactFeedbackStyle={Light:'light',Medium:'medium'};export const NotificationFeedbackType={Warning:'warning'};`],
  ['react-native-reanimated', `import {View} from 'react-native';const chain={springify:()=>chain,damping:()=>chain,stiffness:()=>chain,duration:()=>chain};export const FadeInRight=chain,FadeOutRight=chain;export const useReducedMotion=()=>true;export default {View};`],
  ['expo-blur', `import {View} from 'react-native';export function BlurView({children,style,pointerEvents}){return <View style={style} pointerEvents={pointerEvents}>{children}</View>}`],
  ['@dvnt/app/lib/safe-native-modules', `export {View as SafeLiquidGlassView} from 'react-native';export const safeIsLiquidGlassSupported=false;`],
  // report-room.ts runs for real; its client and account lookup are fakes that
  // record every call, including any realtime channel a report might open.
  ['report-supabase', `import {f} from 'fixture';export const supabase={
    from:table=>({insert:async row=>{f.reports.push({table,row});if(f.reportMode==='hold')await new Promise(resolve=>{f.releaseReport=resolve});return {error:f.reportMode==='fail'?{message:'SECRET report failure'}:null}}}),
    channel:name=>{f.actions.push('report-channel:'+name);return {send:()=>f.actions.push('report-send'),subscribe:()=>{}}},
    functions:{invoke:name=>{f.actions.push('report-invoke:'+name);return Promise.resolve({})}},
    rpc:name=>{f.actions.push('report-rpc:'+name);return Promise.resolve({})}};`],
  ['report-auth', `import {f,localUser} from 'fixture';export const getCurrentUserAuthId=async()=>f.reportMode==='signed-out'?null:localUser.authId;`],
]);

async function buildFixture() {
  const esbuild = load('esbuild');
  const bundle = await esbuild.build({
    stdin: { resolveDir: ROOT, loader: 'tsx', contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {RoomInner} from './${lynk}screens/room.web';
      import {stageFloorClass} from './${lynk}ui/web/room-fit';
      import {PLANS} from './packages/app/lib/subscription/plans';
      import {useRoomUIStore} from './${lynk}stores/room-ui-store';
      import {useFixture,f} from 'fixture';
      f.stageFloorClass=stageFloorClass;f.plans=PLANS;
      f.setAnonymous=value=>useRoomUIStore.getState().setJoinAnonymous(value);
      f.expireSession=()=>useRoomUIStore.getState().setShowTimeUp(true);f.closeTimeUp=()=>useRoomUIStore.getState().setShowTimeUp(false);
      function App(){const c=useFixture();return <RoomInner id="fixture-room" roomHasVideo isCreator={c.role==='host'} onRejoin={()=>true}/>;}
      f.root=createRoot(document.getElementById('root'));f.root.render(<App/>);
    ` },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx', jsxImportSource: 'react' } },
    nodePaths, resolveExtensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.jsx', '.js', '.json'],
    define: { process: JSON.stringify({ env: { NODE_ENV: 'test', EXPO_PUBLIC_SNEAKY_LYNK_WEB_CAPTURE_PROTECTION: 'true' } }), '__DEV__': 'false' },
    plugins: [{ name: 'room-service-boundaries', setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.importer === source(lynk + 'api/report-room.ts')) {
          if (args.path === '@dvnt/app/lib/supabase/client') return { path: 'report-supabase', namespace: 'fixture' };
          if (args.path === '@dvnt/app/lib/api/auth-helper') return { path: 'report-auth', namespace: 'fixture' };
        }
        const absolute = args.path.startsWith('.') ? path.resolve(args.resolveDir, args.path) : args.path;
        const key = boundaries.has(args.path) ? args.path : boundaries.has(absolute) ? absolute : null;
        if (key) return { path: key, namespace: 'fixture' };
        if (args.path === 'react-native') return { path: resolve('react-native-web') };
        if (args.path === 'lucide-react-native') return { path: resolve('lucide-react') };
        if (args.path.startsWith('@dvnt/app/')) return build.resolve(source('packages/app/' + args.path.slice('@dvnt/app/'.length)), { resolveDir: ROOT, kind: args.kind });
      });
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ loader: 'tsx', resolveDir: ROOT, contents: boundaries.get(args.path) }));
      // RoomInner is module-private; export it for the test without changing the file.
      build.onLoad({ filter: /screens\/room\.web\.tsx$/ }, (args) => ({ loader: 'tsx', resolveDir: path.dirname(args.path), contents: fs.readFileSync(args.path, 'utf8') + '\nexport { RoomInner };\n' }));
    } }],
  });
  // The production Tailwind build over the room sources, so media queries in
  // class names become real CSS that happy-dom evaluates per viewport.
  const twRoot = path.dirname(resolve('tailwindcss/package.json'));
  const cssInput = `@import "${twRoot}/theme.css" layer(theme);\n@import "${twRoot}/utilities.css";\n@source "${source('packages/app/features/sneaky-lynk')}";\n@source "${source('packages/app/lib/secure-capture')}";\n@source "${source('packages/ui/src/form')}";`;
  const css = await load('postcss')([load('@tailwindcss/postcss')({ base: ROOT })]).process(cssInput, { from: source('lynk-wiring-fixture.css') });
  // happy-dom evaluates top-level @media rules but not media nested inside a
  // style rule, and it does not resolve var() inside calc(). Tailwind 4 emits
  // both, so lower nesting with lightningcss (Tailwind's own CSS engine) and
  // substitute the one spacing token. The selectors and queries are unchanged.
  const spacing = css.css.match(/--spacing:\s*([^;]+);/);
  assert.ok(spacing, 'Tailwind theme defines --spacing');
  const flat = load('lightningcss').transform({
    filename: 'lynk-wiring-fixture.css',
    code: Buffer.from(css.css.replace(/var\(--spacing\)/g, spacing[1].trim())),
    targets: { safari: 13 << 16, chrome: 80 << 16 },
  }).code.toString();
  return { js: bundle.outputFiles[0].text, css: flat };
}

(async () => {
  const assets = await buildFixture();
  const { Window } = load('happy-dom');
  const window = new Window({ url: 'https://fixture.invalid/feed/sneaky-lynk/room/fixture-room', width: 390, height: 844 });
  const errors = [];
  window.addEventListener('error', (event) => errors.push(event.error?.stack || event.message));
  window.console.timeStamp = () => {};
  const document = window.document;
  const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (check, label) => { const end = Date.now() + 4000; while (!check()) { if (Date.now() > end) throw new Error('Timed out: ' + label); await tick(15); } };
  const button = (name, scope = document) => [...scope.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent.trim() === name);
  const dialog = (title) => [...document.querySelectorAll('[role="dialog"]')].find((d) => d.textContent.includes(title));
  try {
    const style = document.createElement('style');
    style.textContent = assets.css;
    document.head.append(style);
    document.body.innerHTML = '<div id="root"></div>';
    window.eval(assets.js);
    const f = window.fixture;
    await waitFor(() => document.querySelector('main[data-room-phase="connected"]'), 'room connects');

    // ── Media and stage ─────────────────────────────────────────────────────
    assert.ok(f.broadcasts.some((call) => call.id === 'fixture-room' && call.canPublish === true), 'media comes from the conference for this room, publishing as host');
    for (const publishers of [2, 7]) {
      f.configure({ publishers });
      await waitFor(() => document.querySelectorAll('[data-tile]').length === publishers, publishers + ' tiles');
    }

    // ── Stage floor and the short-landscape query ───────────────────────────
    const stage = () => document.querySelector('section[data-stage-participants]');
    const header = () => document.querySelector('[data-room-header]');
    const dock = () => document.querySelector('main[data-room-phase] > footer[data-room-controls]');
    const status = () => dock().querySelector('p[role="status"]');
    const computed = (el) => window.getComputedStyle(el);
    const toPx = (value) => {
      const match = /^(-?[\d.]+)(px|rem)?$/.exec(String(value).trim());
      assert.ok(match, 'computed length must be resolved, got ' + value);
      return parseFloat(match[1]) * (match[2] === 'rem' ? 16 : 1);
    };
    const setViewport = async (width, height) => { window.happyDOM.setWindowSize({ width, height }); await tick(); };
    for (const publishers of [2, 7]) {
      f.configure({ publishers });
      await waitFor(() => stage()?.getAttribute('data-stage-participants') === String(publishers), publishers + ' stage tiles');
      const applied = stage().className.split(/\s+/);
      for (const token of f.stageFloorClass(publishers).split(' ')) assert.ok(applied.includes(token), `${publishers} tiles: the stage applies ${token} from stageFloorClass`);
      const floor = publishers > 2 ? 'min-h-80' : 'min-h-40';
      const other = publishers > 2 ? 'min-h-40' : 'min-h-80';
      assert.ok(!applied.includes(other), `${publishers} tiles: no second fixed floor`);
      // The floor holds on portrait and tall screens and is released only on a
      // short landscape screen, including a 568x320 phone.
      const portraitFloor = publishers > 2 ? 320 : 160;
      for (const [width, height, expected] of [[390, 844, portraitFloor], [320, 480, portraitFloor], [1024, 768, portraitFloor], [568, 320, 0], [667, 375, 0], [844, 390, 0]]) {
        await setViewport(width, height);
        assert.equal(toPx(computed(stage()).minHeight), expected, `${publishers} tiles at ${width}x${height}: stage min-height (${floor})`);
      }
    }
    for (const [width, height, landscape] of [[568, 320, true], [844, 390, true], [390, 844, false], [320, 480, false], [1024, 768, false], [600, 500, true], [500, 600, false]]) {
      await setViewport(width, height);
      const label = `${width}x${height}`;
      assert.equal(computed(dock()).flexDirection, landscape ? 'row' : 'column', `${label}: the dock puts its status ${landscape ? 'beside' : 'under'} the controls`);
      assert.equal(toPx(computed(header()).paddingBottom), landscape ? 4 : 8, `${label}: header bottom padding`);
      // py-* is emitted as padding-block; lightningcss lowers it to padding-block-start/end.
      assert.equal(toPx(computed(stage()).getPropertyValue('padding-block-start')), landscape ? 4 : 8, `${label}: stage vertical padding`);
      assert.equal(computed(status()).maxWidth, landscape ? '180px' : '100%', `${label}: dock status width`);
    }
    await setViewport(390, 844);
    console.log('PASS stage floor comes from stageFloorClass (2 and 7 tiles) and the short-landscape query, not a width query, switches header, stage and dock (568x320 through 1024x768).');

    // Room identity is a disclosure in the existing chat panel, never a new panel.
    const editIdentity = () => button('Edit my name & avatar');
    button('Chat').click();
    await waitFor(() => document.querySelector('[data-room-chat-messages]'), 'All chat opens');
    assert.equal(editIdentity(), undefined, 'control waits for server capability');
    const allChat = document.querySelector('[data-room-chat-messages]').closest('aside');
    const draft = allChat.querySelector('input[placeholder="Say something…"]');
    draft.value = 'Unsent while editing';
    f.configure({appearance: {isAnonymous:false, roomAppearanceSupported:true, roomMemberId:7}});
    await waitFor(editIdentity, 'identified host may edit their own identity');
    editIdentity().click();
    await waitFor(() => document.querySelector('input[name="nickname"]'), 'identified member editor opens in chat');
    assert.match(allChat.textContent, /Your account profile won’t change/);
    const named = document.querySelector('input[name="nickname"]');
    named.value = 'Named Pilot';
    document.querySelector('input[name="avatar"][value="ivy"]').checked = true;
    button('Save room identity').click();
    await waitFor(() => document.body.textContent.includes('Room identity saved.'), 'identified member save');
    assert.deepEqual([...f.appearanceWrite], ['fixture-room', 7, 'Named Pilot', 'ivy']);
    assert.equal(draft.value, 'Unsent while editing');
    editIdentity().click();
    await waitFor(() => !document.querySelector('input[name="nickname"]'), 'close the editor, not chat');
    f.setAnonymous(true);
    f.configure({appearance: {isAnonymous:true, anonLabel:'Anon 7', roomAppearanceSupported:false, roomMemberId:7}});
    await tick();
    assert.equal(editIdentity(), undefined, 'server support is required');
    f.configure({appearance: {isAnonymous:true, anonLabel:'Anon 7', roomAppearanceSupported:true, roomMemberId:7}});
    await waitFor(editIdentity, 'anonymous room identity control');
    assert.equal(editIdentity().getAttribute('aria-expanded'), 'false');
    assert.equal(document.querySelector('input[name="nickname"]'), null, 'collapsed editor is not focusable');
    editIdentity().click();
    await waitFor(() => document.querySelector('input[name="nickname"]'), 'editor opens inside chat');
    assert.ok(allChat.contains(editIdentity()));
    assert.equal(editIdentity().getAttribute('aria-expanded'), 'true');
    assert.equal(allChat.querySelector('input[placeholder="Say something…"]'), draft, 'opening editor does not remount the composer');
    const nickname = document.querySelector('input[name="nickname"]');
    nickname.value = 'Orbit Pilot';
    document.querySelector('input[name="avatar"][value="nova"]').checked = true;
    f.failAppearance = true;
    button('Save room identity').click();
    await waitFor(() => document.body.textContent.includes("Couldn't save your room identity."), 'safe save failure');
    assert.doesNotMatch(document.body.textContent, /SECRET/);
    assert.equal(nickname.value, 'Orbit Pilot', 'draft survives failed save');
    f.failAppearance = false;
    button('Save room identity').click();
    await waitFor(() => document.body.textContent.includes('Room identity saved.'), 'room identity success');
    assert.deepEqual([...f.appearanceWrite], ['fixture-room', 7, 'Orbit Pilot', 'nova']);
    assert.ok(document.querySelector('[data-tile] img[src="/lynk-avatars/nova.svg"]'), 'saved alias avatar renders on the local room tile');
    assert.doesNotMatch(document.querySelector('[data-tile]').textContent, /Local Host/);
    assert.equal(draft.value, 'Unsent while editing', 'saving appearance leaves the All chat draft untouched');
    editIdentity().click();
    await waitFor(() => !document.querySelector('input[name="nickname"]'), 'editor collapses inside chat');
    assert.ok(allChat.contains(draft));
    button('Close', allChat).click();
    await waitFor(() => !document.querySelector('[data-room-chat-messages]'), 'All chat closes normally');
    f.configure({remoteAppearance: {isAnonymous:true, anonLabel:'Anon 9', roomNickname:'Orbit guest'}});
    button('Participants').click();
    await waitFor(() => button('Chat privately with Orbit guest'), 'alias-only private chat action');
    button('Chat privately with Orbit guest').click();
    await waitFor(() => document.querySelector('#lynk-private-message') && !button('Send privately').disabled, 'private room chat opens');
    assert.deepEqual([...f.directRead], ['fixture-room', 7, 71]);
    const privateDraft = document.querySelector('#lynk-private-message');
    privateDraft.value = 'private note ✨';
    editIdentity().click();
    await waitFor(() => document.querySelector('input[name="nickname"]')?.value === 'Orbit Pilot', 'saved identity also edits inside the private chat');
    assert.equal(document.querySelector('#lynk-private-message'), privateDraft);
    assert.equal(privateDraft.value, 'private note ✨');
    editIdentity().click();
    await waitFor(() => !document.querySelector('input[name="nickname"]'), 'private chat editor collapses');
    const allSends = f.sent.length;
    button('Send privately').click();
    await waitFor(() => document.querySelector('[aria-label="Private messages"]')?.textContent.includes('private note ✨'), 'private message sent');
    assert.deepEqual([...f.directSend].filter((_, i) => i !== 3), ['fixture-room', 7, 71, 'private note ✨']);
    assert.equal(f.sent.length, allSends, 'no delivery into existing All chat');
    button('All chat').click();
    await waitFor(() => document.querySelector('[data-room-chat-messages]'), 'back to All chat');
    assert.doesNotMatch(document.querySelector('[data-room-chat-messages]').textContent, /private note/);
    button('Private chat').click();
    await waitFor(() => f.directRead?.[2] === null && button('Orbit guestprivate note ✨'), 'private inbox access');
    button('Close', dialog('Private chat')).click();
    await setViewport(1200, 800);
    button('Participants').click();
    await waitFor(() => button('Chat privately with Orbit guest'), 'desktop participant private chat action');
    button('Chat privately with Orbit guest').click();
    await waitFor(() => document.querySelector('[aria-label="Private messages"]')?.textContent.includes('private note ✨'), 'desktop reopened private conversation');
    const desktopPanel = document.querySelector('[aria-label="Private messages"]').closest('aside');
    button('Edit my name & avatar', desktopPanel).click();
    await waitFor(() => desktopPanel.querySelector('input[name="nickname"]'), 'the docked desktop chat opens the same editor');
    assert.ok(desktopPanel.querySelector('[aria-label="Private messages"]')?.textContent.includes('private note ✨'));
    button('Close', desktopPanel).click();
    await setViewport(390, 844);
    console.log('PASS private chat: use room-only alias, send privately, keep All chat separate, reopen on desktop.');
    f.configure({appearance: undefined, remoteAppearance: undefined});
    f.setAnonymous(false);
    console.log('PASS anonymous room identity: inline in All and private chat, draft retained, safe failure, same-room save and roster-driven avatar.');

    // ── Capture boundary and notification ──────────────────────────────────
    const boundary = document.querySelector('[data-secure-capture-boundary="sneaky-lynk"]');
    assert.ok(boundary, 'the room renders inside SecureCaptureBoundary');
    assert.ok(boundary.contains(stage()) && boundary.contains(header()), 'stage and header sit inside the capture boundary');
    assert.ok(f.captureHooks.some((options) => options.roomId === 'fixture-room'), 'the capture broadcast is set up for this room');
    assert.deepEqual([...f.captures], [], 'nothing is reported before a capture attempt');
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'PrintScreen', code: 'PrintScreen', bubbles: true }));
    document.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'PrintScreen', code: 'PrintScreen', bubbles: true }));
    await tick();
    assert.equal(f.captures.length, 1, 'one PrintScreen press reaches captureBroadcast.notifyLocalCapture once');
    assert.equal(typeof f.captures[0], 'string', 'the capture kind is passed through');
    assert.doesNotMatch(document.body.textContent, /Web viewers in room|capture protection limited on web/i, 'no removed platform warning in the room');
    console.log('PASS capture attempt inside the room reaches captureBroadcast.notifyLocalCapture.');

    // ── Report flow, for a host and a guest ─────────────────────────────────
    const expected = { table: 'reports_video_rooms', row: { room_id: 'fixture-room', reporter_id: 'fixture-auth', reason: 'in_room_report', details: 'Reported from active Lynk room: Friday friends' } };
    for (const role of ['host', 'participant']) {
      f.configure({ role });
      await waitFor(() => document.querySelector(`main[data-room-role="${role}"]`), role + ' role');
      f.reports.length = 0; f.reportMode = 'ok';
      const before = { actions: f.actions.length, sent: f.sent.length, captures: f.captures.length };
      button('Report this Lynk').click();
      await waitFor(() => dialog('Report this Lynk?'), role + ': dialog opens');
      assert.equal(f.reports.length, 0, role + ': opening the report sends nothing');
      button('Cancel', dialog('Report this Lynk?')).click();
      await waitFor(() => !dialog('Report this Lynk?'), role + ': cancel closes');
      assert.equal(f.reports.length, 0, role + ': cancelling sends nothing');

      f.reportMode = 'hold';
      button('Report this Lynk').click();
      await waitFor(() => dialog('Report this Lynk?'), role + ': dialog reopens');
      button('Send report', dialog('Report this Lynk?')).click();
      await waitFor(() => f.reports.length === 1, role + ': report sent');
      const sending = button('Sending report…', dialog('Report this Lynk?'));
      assert.ok(sending && sending.disabled && sending.getAttribute('aria-busy') === 'true', role + ': the send button is locked while in flight');
      sending.click();
      assert.ok(button('Cancel', dialog('Report this Lynk?')).disabled, role + ': cancel is locked while in flight');
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      button('Report this Lynk').click();
      await tick();
      assert.ok(dialog('Report this Lynk?'), role + ': the in-flight dialog cannot be dismissed');
      assert.equal(f.reports.length, 1, role + ': no second report while the first is in flight');
      f.releaseReport();
      await waitFor(() => !dialog('Report this Lynk?'), role + ': dialog closes after the answer');
      assert.deepEqual(JSON.parse(JSON.stringify(f.reports)), [expected], role + ': exactly one report with the shared row');
      assert.deepEqual([...f.toasts.at(-1)], ['success', 'Report sent', 'Our safety team will review this Lynk.']);

      f.reportMode = 'fail';
      button('Report this Lynk').click();
      await waitFor(() => dialog('Report this Lynk?'), role + ': dialog for the failing send');
      button('Send report', dialog('Report this Lynk?')).click();
      await waitFor(() => !dialog('Report this Lynk?'), role + ': failure closes the dialog');
      assert.deepEqual([...f.toasts.at(-1)], ['error', 'Report not sent', 'Check your connection and try again.']);
      assert.doesNotMatch(document.body.textContent + JSON.stringify(f.toasts), /SECRET/, role + ': server text is never shown');
      assert.deepEqual({ actions: [...f.actions.slice(before.actions)], sent: f.sent.length, captures: f.captures.length },
        { actions: [], sent: before.sent, captures: before.captures }, role + ': a report reaches no room action, channel, chat message or capture notice');
    }
    console.log('PASS report: wide control opens a dialog for host and guest, cancel sends nothing, one locked in-flight send through report-room.ts, failure copy without server text, no room side effects.');

    // ── Time-limit dialog reads the plan module ────────────────────────────
    const minutes = (m) => { f.plans.free.entitlements.sessionMinutes = m; };
    const original = f.plans.free.entitlements.sessionMinutes;
    for (const value of [original, 9]) {
      minutes(value);
      f.configure({ role: 'host' });
      f.expireSession();
      await waitFor(() => document.querySelector('[aria-label="Session time limit"]'), 'time-limit dialog');
      const text = document.querySelector('[aria-label="Session time limit"]').textContent;
      assert.match(text, new RegExp(`\\b${value}-minute limit`), `the dialog quotes plans.ts (${value} minutes)`);
      if (value !== 5) assert.doesNotMatch(text, /\b5-minute/, 'no stale 5-minute copy');
      f.closeTimeUp();
      await waitFor(() => !document.querySelector('[aria-label="Session time limit"]'), 'time-limit dialog closes');
    }
    minutes(original);
    console.log('PASS time-limit dialog quotes PLANS.free.entitlements.sessionMinutes, including a changed value.');
    assert.deepEqual(errors, [], 'no runtime errors');
  } finally {
    await window.happyDOM.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
