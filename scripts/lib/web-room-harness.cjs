/**
 * Renders the production web Sneaky Lynk room (room.web.tsx) in happy-dom.
 *
 * Only account, server, realtime and media boundaries are replaced; the room,
 * its stores, panels, stage, header and the capture boundary are the real
 * modules. Tests drive it through `window.fixture` (named `f` below): flip the
 * broadcast state, deliver or fail the roster, resolve lookups and joins, and
 * read the calls the room made to each boundary.
 *
 * The room module does not export RoomInner or RoomShell, so the loader appends
 * that export to the bundled copy (the same seam test-lynk-layout-browser.cjs
 * uses). No assertion reads the room's source text.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const source = (relative) => path.join(ROOT, relative);
const dependencyPaths = [ROOT, source('apps/web'), ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
const resolve = (name) => require.resolve(name, { paths: dependencyPaths });
const nodePaths = [...new Set(dependencyPaths.flatMap((p) => [p, path.join(p, 'node_modules')]))];
const lynk = 'packages/app/features/sneaky-lynk/';

const fixture = `
  import { create } from 'zustand';
  import { useEffect } from 'react';
  export const noop = () => {};
  export const localUser = { id:'fixture-user', authId:'fixture-auth', username:'fixture-viewer', displayName:'Fixture Viewer', avatar:'', isVerified:true };
  export const f = window.fixture = {
    calls:[], toasts:[], routes:[], captureAttempts:[], boundaryProps:[], rejoinProps:[],
    lookups:[], joins:[], pendingLookups:[], pendingJoins:[], deferLookup:false, deferJoin:false,
    lookupRoom:{ id:'fixture-room', title:'Friends', hasVideo:true, status:'open', isLive:true },
    joinResult:null, role:'host', identity:{kind:'choice'}, deferVerify:false, pendingVerify:[],
    membersSync:null, membersError:null, memberSubscriptions:0,
  };
  const call = (name, ...args) => { f.calls.push([name, ...args]); };
  f.callsOf = name => f.calls.filter(entry => entry[0] === name);

  // The media the Fishjam conference would report. Tests flip it with f.setMedia.
  export const useMedia = create(() => ({
    state:'live', isLive:true, error:null, micEnabled:false, cameraEnabled:false,
    microphoneActive:false, cameraActive:false, microphoneError:null, cameraError:null,
    captureError:null, localStream:null, localAudioStream:null, coPublishers:[],
  }));
  f.setMedia = patch => useMedia.setState(patch);
  const mediaActions = {
    goLive:async()=>call('goLive'), end:()=>call('end'), retryMedia:()=>call('retryMedia'),
    retryCapture:()=>call('retryCapture'), pauseMicForHost:()=>call('pauseMicForHost'), setMicEnabled:value=>call('setMicEnabled', value),
    setCameraEnabled:value=>call('setCameraEnabled', value), attachCanvas:noop,
  };
  // Stands in for FishjamConference.web (docs/adr/005). The room mounts it only
  // once admitted with a grant; f.broadcastArgs records the room and publish
  // intent, and is cleared on unmount so "no room" reads as no media.
  f.broadcastArgs = { roomId: undefined, canPublish: false };
  // Same fields as pendingConference in FishjamConference.web.tsx.
  export const pendingConference = { state:'connecting', error:null, isLive:false, cameraEnabled:false, micEnabled:false,
    cameraError:null, microphoneError:null, captureError:null, cameraActive:false, microphoneActive:false,
    localStream:null, localAudioStream:null, coPublishers:[], remote:new Map(), viewerCount:0,
    goLive:async()=>{}, end:noop, retryCapture:noop, retryMedia:noop, attachCanvas:noop,
    registerLocalPresentation:()=>noop, setCameraEnabled:noop, setMicEnabled:noop, pauseMicForHost:noop };
  export function FishjamConference({ grant, canPublish, onMedia, refreshGrant, authorizedPeerIds }) {
    const state = useMedia();
    f.refreshMedia = refreshGrant; f.authorizedPeerIds = authorizedPeerIds;
    f.broadcastArgs = { roomId: grant.roomId.replace(/^fj-/, ''), canPublish };
    useEffect(() => { onMedia?.({ ...state, ...mediaActions, remote: new Map(), viewerCount: 0,
      registerLocalPresentation: () => noop }); }, [state, onMedia]);
    useEffect(() => () => { f.broadcastArgs = { roomId: undefined, canPublish: false }; }, []);
    return null;
  }

  export const videoApi = {
    subscribeToMembers:(roomId, _change, options) => { f.memberSubscriptions++; f.membersRoom=roomId; f.membersSync=options.onSync; f.membersError=options.onError; return () => { f.membersSync=null; f.membersError=null; }; },
    subscribeToRoomEvents:(_room, _user, callback) => { f.roomEvent=callback; return () => { f.roomEvent=null; }; },
    muteAll:async()=>({ok:true}), unmuteAll:async()=>({ok:true}), mutePeer:async()=>({ok:true}), unmutePeer:async()=>({ok:true}),
    promotePeer:async()=>({ok:true}), demotePeer:async()=>({ok:true}), kickUser:async()=>({ok:true}), changeRole:async params=>{call("changeRole", params);return {ok:true}},
  };
  f.deliverMembers = rows => f.membersSync?.(rows);
  f.failMembers = () => f.membersError?.(new Error('fixture roster unavailable'));
  f.member = (userId, role='participant') => ({ userId, role, status:'active', handRaised:false, displayName:userId, username:userId, avatar:'' });

  const admitted = () => ({ ok:true, data:{ peer:{ id:'peer-1', role:f.role }, user:localUser,
    room:{ id:'fixture-room', title:'Friends', hasVideo:f.lookupRoom.hasVideo, endsAt:null, mediaTransport:'fishjam-webrtc',
      fishjamRoomId:'fj-fixture-room', fishjamAppId:'fixture-app' }, token:'fixture-peer-token' } });
  export const sneakyLynkApi = {
    getRoomById:(id, options) => { f.lookups.push({ id, options }); call('getRoomById', id);
      if (f.deferLookup) return new Promise((resolve, reject) => f.pendingLookups.push({ resolve, reject }));
      return Promise.resolve(f.privateRoomReadDenied ? null : f.lookupRoom); },
    joinRoom:(id, anonymous, options) => { f.joins.push({ id, anonymous, options }); call('joinRoom', id, anonymous);
      if (f.deferJoin) return new Promise(resolve => f.pendingJoins.push(resolve));
      return Promise.resolve(f.joinResult ?? admitted()); },
    leaveRoom:(id, options)=>{ call('leaveRoom', id); return f.deferLeave ? new Promise(resolve => { f.finishLeave = () => resolve({ok:true}); }) : Promise.resolve({ok:true}); }, endRoom:()=>{ call('endRoom'); return f.deferEnd ? new Promise(resolve => { f.finishEnd = () => resolve({ok:true}); }) : Promise.resolve({ok:true}); },
    toggleHand:async (...args)=>{call("toggleHand", ...args);return {ok:true}},
  };
  f.admitted = admitted;
  export const getRoomEntryIdentity = async () => f.identity;
  export const subscribeToRoomComments = (_id, _new, options) => { queueMicrotask(() => options.onSync?.([])); return noop; };
  export const postRoomComment = async params => ({ ...params, id:1, createdAt:new Date().toISOString() });
  export const notifyLocalCapture = kind => f.captureAttempts.push(kind);
`;

const boundaries = new Map([
  ['fixture', fixture],
  ['solito/navigation', `import {f} from 'fixture';const router={push:path=>f.routes.push(path),replace:path=>f.routes.push(path),back:()=>f.routes.push('back')};export const useRouter=()=>router;export const useParams=()=>({id:f.roomId??'fixture-room'});export const useSearchParams=()=>new URLSearchParams(f.search??'');`],
  ['@dvnt/app/lib/stores/auth-store', `import {create} from 'zustand';import {f,localUser} from 'fixture';export const useAuthStore=create(()=>({user:localUser,isAuthenticated:true,_hasHydrated:true,authStatus:'authenticated'}));f.setAuth=patch=>useAuthStore.setState(patch);f.originalUser=localUser;f.localUserForSwitch=localUser;`],
  ['@dvnt/app/lib/stores/ui-store', `import {create} from 'zustand';import {f} from 'fixture';export const useUIStore=create(()=>({showToast:(...args)=>f.toasts.push(args)}));`],
  ['@dvnt/app/lib/lynk/FishjamConference.web', `export {FishjamConference,pendingConference} from 'fixture';`],
  ['@fishjam-cloud/react-client', `const wrong=()=>{throw Error('The web room fixture never starts WebRTC');};export const FishjamProvider=wrong,useConnection=wrong,useCamera=wrong,useMicrophone=wrong,usePeers=wrong,useVAD=wrong;`],
  ['@dvnt/app/lib/lynk/useSpeakingDetection.web', `export const useSpeakingDetection=()=>false;`],
  ['@dvnt/app/lib/lynk/useSpeakingPresence', `const empty={};export const useSpeakingPresence=()=>empty;`],
  ['@dvnt/app/lib/subscription/use-entitlements', `export const useEntitlements=()=>({entitlements:{planKey:'dvnt_vip',sessionMinutes:30},isLoading:false});`],
  ['@dvnt/app/lib/hooks/use-verified-gate', `import {f} from 'fixture';export const useVerifiedGate=()=>(_reason,callback)=>{if(f.deferVerify)f.pendingVerify.push(callback);else callback()};`],
  ['@dvnt/app/features/video/api', `export {videoApi} from 'fixture';`],
  ['@dvnt/app/lib/api/events', `import {f} from 'fixture';export const eventsApi={getLynkEventDoor:async(id,actor,current)=>{f.calls.push(['eventDoor',id,actor]);if(f.deferDoor)await new Promise(resolve=>{f.finishDoor=resolve});return current()?f.eventDoor??null:null},getLynkEventRoomPreview:async(id,actor,current)=>{f.calls.push(['eventPreview',id,actor]);return current()?f.eventPreview??null:null},getEventByLynkRoom:async()=>null};`],
  ['@dvnt/observability', `export const addSentryBreadcrumb=()=>{};`],
  ['@dvnt/ui', `export {ConnectionBanner} from '${source('packages/ui/src/video/ConnectionBanner.web.tsx')}';export {RoomTimer} from '${source('packages/ui/src/video/RoomTimer.web.tsx')}';export {Dialog} from '${source('packages/ui/src/form/Dialog.web.tsx')}';`],
  // The real boundary renders; this wrapper only records the props the room passes.
  ['@dvnt/app/lib/secure-capture', `import {f} from 'fixture';import {SecureCaptureBoundary as Real} from '${source('packages/app/lib/secure-capture/SecureCaptureBoundary.tsx')}';export function SecureCaptureBoundary(props){f.boundaryProps.push(props);return <Real {...props}/>}`],
  [source(lynk + 'api/supabase'), `export {sneakyLynkApi} from 'fixture';`],
  [source(lynk + 'api/room-entry-identity'), `export {getRoomEntryIdentity} from 'fixture';`],
  [source(lynk + 'api/comments'), `export {subscribeToRoomComments,postRoomComment} from 'fixture';`],
  [source('packages/app/features/video/api'), `export {videoApi} from 'fixture';`],
  [source(lynk + 'hooks/useRoomHeartbeat'), `export const useRoomHeartbeat=()=>{};`],
  [source(lynk + 'hooks/useEventLynkWaitingRoom'), `export const useEventLynkWaitingRoom=()=>({status:'waiting',event:{ticketIsSeat:false},cancel(){},retry(){}});`],
  [source(lynk + 'hooks/useSneakyLynkCaptureBroadcast'), `import {notifyLocalCapture} from 'fixture';const value={notifyLocalCapture};export const useSneakyLynkCaptureBroadcast=()=>value;`],
  [source('packages/app/features/video/useRoomLifecycle'), `const value={notifyEnded:()=>{}};export const useRoomLifecycle=()=>value;`],
  [source(lynk + 'stores/lynk-history-store'), `import {create} from 'zustand';export const useLynkHistoryStore=create(()=>({endRoom:()=>{}}));`],
  [source(lynk + 'hooks/useRoomReactions'), `export const useRoomReactions=()=>({reactions:[],sendReaction:()=>{}});`],
  [source(lynk + 'api/report-room'), `export const reportLynkRoom=async()=>({ok:true});`],
  // The real Rejoin control renders; the wrapper keeps the callback the room hands it.
  [source(lynk + 'ui/web/RoomRejoinAction'), `import {f} from 'fixture';import {RoomRejoinAction as Real} from '${source(lynk + 'ui/web/RoomRejoinAction.tsx')}';export function RoomRejoinAction(props){f.rejoinProps.push(props);return <Real {...props}/>}`],
  [source(lynk + 'observability'), `export const enterRoomObservability=()=>{};export const exitRoomObservability=()=>{};`],
]);

const entry = `
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import {RoomInner,RoomShell,SneakyLynkRoomScreen} from './${lynk}screens/room.web';
  import {useRoomUIStore} from './${lynk}stores/room-ui-store';
  import {useRoomStore} from './${lynk}stores/room-store';
  import {RoomStage} from './${lynk}ui/web/RoomStage';
  import {f} from 'fixture';
  const root = createRoot(document.getElementById('root'));
  f.uiStore = useRoomUIStore; f.roomStore = useRoomStore;
  f.rejoins = 0; f.rejoinAnswer = true;
  const onRejoin = () => { f.rejoins++; return f.rejoinAnswer; };
  f.renderScreen = () => root.render(<SneakyLynkRoomScreen/>);
  f.renderRoom = (props = {}) => root.render(<RoomInner id="fixture-room" roomHasVideo isCreator onRejoin={onRejoin} {...props}/>);
  f.renderStage = tiles => root.render(<RoomStage tiles={tiles}/>);
  f.clear = () => root.render(null);
  f.unmount = () => root.unmount();
`;

let cached;
async function buildRoomBundle({ extraBoundaries = {}, forbidden = [] } = {}) {
  const key = JSON.stringify({ extraBoundaries, forbidden });
  if (cached?.key === key) return cached.js;
  const esbuild = require(resolve('esbuild'));
  // The stage's view store persists through MMKV, whose react-native
  // internals esbuild cannot parse here; storage that keeps nothing is enough.
  const storage = { '@dvnt/app/lib/mmkv-zustand': 'export const mmkv = { getString() {}, set() {}, remove() {} };\nexport const mmkvStorage = { getItem: () => null, setItem() {}, removeItem() {} };\n' };
  const map = new Map([...boundaries, ...Object.entries(storage), ...Object.entries(extraBoundaries)]);
  const result = await esbuild.build({
    stdin: { resolveDir: ROOT, loader: 'tsx', contents: entry },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'silent',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx', jsxImportSource: 'react' } },
    nodePaths, resolveExtensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.jsx', '.js', '.json'],
    define: { process: JSON.stringify({ env: { NODE_ENV: 'test', EXPO_PUBLIC_SNEAKY_LYNK_WEB_CAPTURE_PROTECTION: 'true' } }), __DEV__: 'false' },
    plugins: [{ name: 'web-room-boundaries', setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        // A forbidden module fails the build, so "the room never imports X" is
        // checked against the real import graph rather than against text.
        for (const pattern of forbidden) if (pattern.test(args.path)) throw new Error(`forbidden import ${args.path} from ${args.importer}`);
        const absolute = args.path.startsWith('.') ? path.resolve(args.resolveDir, args.path) : args.path;
        const hit = map.has(args.path) ? args.path : map.has(absolute) ? absolute : null;
        if (hit) return { path: hit, namespace: 'fixture' };
        if (args.path === 'react-native') return { path: resolve('react-native-web') };
        if (args.path === 'lucide-react-native') return { path: resolve('lucide-react') };
        if (args.path.startsWith('@dvnt/app/')) return build.resolve(source('packages/app/' + args.path.slice('@dvnt/app/'.length)), { resolveDir: ROOT, kind: args.kind });
        return undefined;
      });
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ loader: 'tsx', resolveDir: ROOT, contents: map.get(args.path) }));
      build.onLoad({ filter: /screens\/room\.web\.tsx$/ }, (args) => ({ loader: 'tsx', resolveDir: path.dirname(args.path), contents: fs.readFileSync(args.path, 'utf8') + '\nexport { RoomInner, RoomShell };\n' }));
    } }],
  });
  cached = { key, js: result.outputFiles[0].text };
  return cached.js;
}

// Local preview uses an inert synthetic track; never access a device here.
function installCameraFixture(window) {
  const requests = [];
  Object.defineProperties(window.HTMLVideoElement.prototype, {
    paused: { configurable: true, get() { return !this.playingFixture; } },
    videoWidth: { configurable: true, get() { return this.playingFixture ? 320 : 0; } },
    readyState: { configurable: true, get() { return this.playingFixture ? 2 : 0; } },
  });
  window.HTMLVideoElement.prototype.play = function () {
    this.playingFixture = true;
    this.dispatchEvent(new window.Event('playing'));
    return Promise.resolve();
  };
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: async () => [],
      addEventListener() {}, removeEventListener() {},
      getUserMedia: async (constraints) => {
        const track = Object.assign(new window.EventTarget(), {
          kind: 'video', readyState: 'live', muted: false, enabled: true, stops: 0,
          stop() { this.stops++; this.readyState = 'ended'; },
          getSettings: () => ({}),
        });
        const stream = Object.assign(new window.MediaStream(), {
          track, getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [],
        });
        requests.push({ constraints, stream });
        return stream;
      },
    },
  });
  return requests;
}

/** Mounts a fresh window with the room bundle evaluated; nothing is rendered yet. */
async function openRoomWindow(options = {}) {
  const js = await buildRoomBundle(options);
  const { Window } = await import(resolve('happy-dom'));
  const window = new Window({ url: 'https://fixture.invalid/', width: options.width ?? 1280, height: options.height ?? 800 });
  const errors = [];
  window.addEventListener('error', (event) => errors.push(event.error?.stack || event.message));
  window.console.timeStamp = () => {};
  window.document.body.innerHTML = '<div id="root"></div>';
  const cameraRequests = installCameraFixture(window);
  window.eval(js);
  const f = window.fixture;
  f.cameraRequests = cameraRequests;
  const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms));
  const waitFor = async (predicate, message = 'web room fixture did not settle') => {
    const deadline = Date.now() + 3000;
    while (!predicate()) { if (Date.now() > deadline) throw new Error(message + '\n' + window.document.body.textContent.slice(0, 800)); await settle(10); }
  };
  const text = () => window.document.body.textContent;
  const buttons = () => [...window.document.querySelectorAll('button')];
  const button = (name) => buttons().find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
  const click = async (name) => { const target = button(name); if (!target) throw new Error('No button ' + name + ' in: ' + text().slice(0, 600)); target.click(); await settle(); };
  // Cross-realm values (arrays/objects made in the window) as plain Node data.
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const close = async () => { try { f.unmount(); } catch {} await window.happyDOM.close(); };
  return { window, f, errors, settle, waitFor, text, button, buttons, click, close, plain };
}

module.exports = { openRoomWindow, buildRoomBundle, ROOT };
