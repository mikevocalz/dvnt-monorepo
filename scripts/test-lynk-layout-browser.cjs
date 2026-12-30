#!/usr/bin/env node
/**
 * Rendered layout regression, using the production room, panels, stage, stores,
 * native dock and glass layout. Only account/server/media/native-device boundaries
 * are fixtures. No account, camera, microphone or live endpoint is accessed.
 *
 * Run: node scripts/test-lynk-layout-browser.cjs
 * CI: install the Playwright-managed Chromium with `playwright install chromium`.
 * NODE_PATH can point at a separate fixture dependency installation.
 * --build-only validates the source graph and generated Tailwind, NOT geometry.
 * --smoke additionally mounts React in happy-dom, NOT a browser geometry pass.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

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
  const params = new URLSearchParams(location.search);
  export const noop = () => {};
  export const localUser = { id:'fixture-host', authId:'fixture-auth', username:'Local Host', displayName:'Local Host', avatar:'', isVerified:true };
  const defaults = { role:params.get('role') || 'host', publishers:2, listeners:0, raisedHands:0, hasVideo:true, overlayOpen:false,
    insets:{top:0,right:0,bottom:0,left:0}, reactions:[], connection:'connected', rosterState:params.get('roster') || 'ready' };
  export const useFixture = create(() => ({...defaults}));
  export const f = window.fixture = { actions:[], toasts:[], failActions:[], routes:[], sent:[], attachments:[], nativeMounts:[], roster:[], departed:[], membersSync:null, membersError:null, commentsSync:null, reports:[], reportMode:'ok' };
  const names = index => 'Participant ' + String(index).padStart(2,'0');
  function roster() {
    const c = useFixture.getState();
    return [{userId:localUser.id,role:c.role,status:'active',handRaised:false,displayName:localUser.displayName},
      // hostPeer seats a remote host, hands raises named guests' hands and
      // f.departed removes members who left; all default to the plain roster.
      ...Array.from({length:c.publishers-1},(_,i)=>{const userId='publisher-'+String(i+1).padStart(2,'0');return {userId,rtcPeerId:'peer-'+userId,role:c.peerRoles?.[userId] ?? (userId===c.hostPeer?'host':'participant'),status:'active',handRaised:i<c.raisedHands||!!c.hands?.includes(userId),displayName:c.peerNames?.[userId] ?? names(i+1)}}),
      ...Array.from({length:c.listeners},(_,i)=>({userId:'listener-'+i,role:'listener',status:'active',handRaised:i<3,displayName:'Listener '+i}))].filter(member=>!f.departed.includes(member.userId));
  }
  f.deadline = params.get('deadline') === 'unlimited' ? null : new Date(Date.now() + Number(params.get('deadline') || 300) * 1000).toISOString();
  f.deliverRoster = () => {
    const state=useFixture.getState().rosterState;
    if(state==='ready')f.membersSync?.(f.roster);
    else if(state==='error')f.membersError?.(new Error('fixture roster unavailable'));
  };
  f.configure = patch => { useFixture.setState(patch); f.roster=roster(); f.deliverRoster(); };
  f.configure({});
  // Sneaky Lynk media is the Fishjam conference (docs/adr/005). Each remote
  // publisher gets one stable MediaStream; every srcObject change on a <video>
  // that involves one of them is recorded in f.attachments, the conference
  // equivalent of the MoQ canvas attach this file used to count. A mount is
  // {attached:true}, a teardown {attached:false}.
  f.streamOwners = new Map();
  const streams = new Map();
  const streamFor = userId => {
    if (!streams.has(userId)) {
      const canvas = document.createElement('canvas'); canvas.width = 16; canvas.height = 16;
      const ctx = canvas.getContext('2d');
      if (useFixture.getState().proofMedia) {
        // Anonymous color cards for visual proof, never real participant media.
        const index = Number(userId.split('-').at(-1)) || 0;
        const hues = ['#615268', '#1b695a', '#535183', '#ad6251', '#385d7b'];
        ctx.fillStyle = hues[index % hues.length];ctx.fillRect(0,0,16,16);
        ctx.fillStyle = 'rgba(255,255,255,0.14)';ctx.fillRect(10,0,6,16);
      } else ctx.fillRect(0,0,16,16);
      const stream = canvas.captureStream ? canvas.captureStream(1) : new MediaStream();
      streams.set(userId, stream); f.streamOwners.set(stream, 'fixture/' + userId);
    }
    return streams.get(userId);
  };
  const srcObject = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true,
    get() { return srcObject.get.call(this); },
    set(value) {
      const previous = srcObject.get.call(this);
      if (previous !== value) {
        if (previous && f.streamOwners.has(previous)) f.attachments.push({ peer: f.streamOwners.get(previous), attached: false });
        if (value && f.streamOwners.has(value)) f.attachments.push({ peer: f.streamOwners.get(value), attached: true });
      }
      srcObject.set.call(this, value);
    } });
  const mediaActions = { goLive:async()=>{}, end:()=>{f.conferenceEnds=(f.conferenceEnds||0)+1}, retryMedia:()=>f.actions.push("retry-media"), retryCapture:noop, setMicEnabled:value=>{f.actions.push('mic:'+value);if(useFixture.getState().micStateful)f.configure({micEnabled:value})}, pauseMicForHost:()=>f.actions.push('mic:host-pause'), setCameraEnabled:value=>f.actions.push('camera:'+value), attachCanvas:noop, registerLocalPresentation:()=>noop };
  export const pendingConference = { ...mediaActions, state:'connecting', error:null, isLive:false, cameraEnabled:false, micEnabled:false,
    cameraError:null, microphoneError:null, captureError:null, cameraActive:false, microphoneActive:false, localStream:null,
    localAudioStream:null, coPublishers:[], remote:new Map(), viewerCount:0 };
  // Stands in for FishjamConference.web: the room mounts it once admitted with
  // a grant. f.mediaPreferences records the devices it was asked to use and
  // f.publishRequests counts renders that were asked to publish.
  export function FishjamConference({ grant, canPublish, onMedia, cameraDeviceId, microphoneDeviceId, authorizedPeerIds }) {
    f.mediaPreferences = { cameraDeviceId, microphoneDeviceId }; f.audioPeers = authorizedPeerIds;
    if (grant && canPublish) f.publishRequests = (f.publishRequests || 0) + 1;
    const c = useFixture();
    useEffect(() => { f.conferenceMounted=true; return ()=>{f.conferenceMounted=false}; }, []);
    useEffect(() => {
      const remote = new Map(f.roster.filter(m => m.role !== 'listener' && m.userId !== localUser.id)
        .map(m => [m.rtcPeerId, { video: c.hasVideo ? streamFor(m.userId) : null, audio: c.audioPeers?.includes(m.rtcPeerId) ? new MediaStream() : null }]));
      onMedia?.({ ...pendingConference, state: c.transport || 'live', isLive: true,
        error: c.transport === 'error' ? 'SECRET relay error' : null, cameraEnabled: !!c.cameraEnabled, micEnabled: !!c.micEnabled,
        localStream: c.localPreview ? streamFor(localUser.id) : null, remote, speakingPeerIds: c.speakingPeerIds });
    }, [c, onMedia]);
    return null;
  }
  const moderationResult = (action, userId) => {
    f.actions.push(action+':'+userId);
    if(f.failActions.includes(action))return {ok:false,error:{message:'Fixture permission changed'}};
    // Opt-in: a removed member leaves the roster, as the server's kick does.
    if(action==='kick'&&f.kicksLeave){f.departed.push(userId);f.configure({});}
    return {ok:true};
  };
  export const videoApi = {
    subscribeToMembers:(_id,_change,options)=> {f.membersSync=options.onSync;f.membersError=options.onError;queueMicrotask(()=>f.deliverRoster());return()=>{f.membersSync=null;f.membersError=null}},
    subscribeToRoomEvents:(_room,_user,callback)=>{f.roomEvent=callback;return()=>{f.roomEvent=null}},
    muteAll:async()=>{f.actions.push('muteAll');return {ok:true}},unmuteAll:async()=>{f.actions.push('unmuteAll');return {ok:true}},mutePeer:async({targetUserId})=>moderationResult('mute',targetUserId),unmutePeer:async({targetUserId})=>moderationResult('unmute',targetUserId),
    promotePeer:async()=>({ok:true}),demotePeer:async()=>({ok:true}),kickUser:async({targetUserId})=>moderationResult('kick',targetUserId),changeRole:async({targetUserId,newRole})=>moderationResult(newRole,targetUserId)
  };
  // The production timer only renders during the final minute. Keep a real
  // server deadline in that window so host header geometry includes the badge.
  f.joinMode=params.get('join');f.joinCalls=0;f.joinArgs=[];f.lookupCalls=0;f.lookupArgs=[];
  const lookupRoom=()=>({id:'fixture-room',title:'Friends',hasVideo:params.get('preview')==='live',status:'open',isLive:true});
  const success=(anonymous=false)=>({ok:true,data:{peer:{id:'peer-local',role:useFixture.getState().role},user:anonymous?{...localUser,displayName:'Anon 07',username:'Anon 07',avatar:null,isAnonymous:true,anonLabel:'Anon 07'}:localUser,token:'fixture-peer-token',
    room:{id:'fixture-room',title:'A very long Lynk title that must not push host controls outside the phone',hasVideo:params.get('rail')==='entry' ? lookupRoom().hasVideo : true,endsAt:f.deadline,
      mediaTransport:'fishjam-webrtc',fishjamRoomId:'fj-fixture-room',fishjamAppId:'fixture-app'}}});
  export const sneakyLynkApi = { joinRoom:async(...args)=>{f.joinCalls++;f.joinArgs.push(args);if(f.joinMode==='throw')throw new Error('SECRET server failure');if(f.joinMode==='full')return {ok:false,error:{code:'conflict',message:'Room is full'}};if(f.joinMode==='timeout')return new Promise(resolve=>f.resolveJoin=()=>resolve(success(args[1])));return success(args[1])},
    getRoomById:async(id)=>{f.lookupCalls++;f.lookupArgs.push(id);if(f.joinMode==='throw')throw new Error('SECRET lookup failure');if(f.joinMode==='timeout')return new Promise(resolve=>f.resolveLookup=()=>resolve(lookupRoom()));return lookupRoom()},
    endRoom:async()=>{f.actions.push('endRoom');return {ok:true}},leaveRoom:async()=>{f.actions.push('leaveRoom');return {ok:true}},toggleHand:async()=>({ok:true}) };
  const comments = Array.from({length:30},(_,i)=>({id:i+1,roomId:'fixture-room',authorId:'publisher-1',body:'Earlier message '+i+' with enough text to wrap on a narrow phone.',parentId:null,rootId:null,depth:0,mentions:[],createdAt:new Date(1700000000000+i).toISOString(),author:{displayName:'Participant 01',username:'Participant 01',avatar:''}}));
  export const subscribeToRoomComments=(_id,_new,options)=>{f.commentsSync=options.onSync;queueMicrotask(()=>f.commentsSync?.(comments));return()=>{f.commentsSync=null}};
  // Server rows are stamped strictly in arrival order, and a later snapshot
  // carries everything the room has said, the viewer's own sends included.
  const stamp=()=>new Date(f.lastStamp=Math.max(Date.now(),(f.lastStamp||0)+1)).toISOString();
  export const postRoomComment=async(params)=>{f.sent.push(params.body);const saved={...params,id:1000+f.sent.length,createdAt:stamp(),parentId:null,rootId:null,depth:0,mentions:[]};comments.push(saved);return saved};
  // Another member's message arrives as a fresh snapshot; no argument redelivers the last one.
  f.receiveComment=message=>{if(message)comments.push({id:2000+comments.length,roomId:'fixture-room',authorId:message.authorId,body:message.body,parentId:null,rootId:null,depth:0,mentions:[],createdAt:stamp(),author:{displayName:message.displayName,username:message.displayName,avatar:''}});f.commentsSync?.(comments.slice())};
`;

const boundaries = new Map([
  ['fixture', fixture],
  ['solito/navigation', `import {f} from 'fixture';const router={push:path=>f.routes.push(path),replace:path=>f.routes.push(path),back:()=>{}};export const useRouter=()=>router;export const useParams=()=>({id:new URLSearchParams(location.search).get('roomId')??'fixture-room'});export const useSearchParams=()=>new URLSearchParams(location.search);`],
  ['@dvnt/app/lib/stores/auth-store', `import {create} from 'zustand';import {f,localUser} from 'fixture';const mode=new URLSearchParams(location.search).get('auth');export const useAuthStore=create(()=>({user:localUser,isAuthenticated:mode!=='signed-out',_hasHydrated:mode!=='unhydrated',authStatus:mode==='loading'?'loading':mode==='signed-out'?'unauthenticated':'authenticated'}));f.switchAccount=user=>useAuthStore.setState({user,isAuthenticated:!!user,authStatus:user?'authenticated':'unauthenticated'});f.setAuthState=patch=>useAuthStore.setState(patch);f.originalUser=localUser;`],
  ['@dvnt/app/lib/stores/ui-store', `import {create} from 'zustand';import {f} from 'fixture';export const useUIStore=create(()=>({showToast:(...args)=>f.toasts.push(args)}));`],
  ['@dvnt/app/lib/lynk/FishjamConference.web', `export {FishjamConference,pendingConference} from 'fixture';`],
  ['@fishjam-cloud/react-client', `const wrong=()=>{throw Error('Legacy layout fixture unexpectedly started WebRTC');};export const FishjamProvider=wrong,useConnection=wrong,useCamera=wrong,useMicrophone=wrong,usePeers=wrong;`],
  ['@dvnt/app/lib/lynk/useSpeakingDetection.web', `export const useSpeakingDetection=()=>false;`],
  ['@dvnt/app/lib/lynk/useSpeakingPresence', `const empty={};export const useSpeakingPresence=()=>empty;`],
  ['@dvnt/app/lib/subscription/use-entitlements', `const paid=new URLSearchParams(location.search).get('paid')==='1';const entitlements={planKey:paid?'dvnt_vip':'free',sessionMinutes:paid?30:5};export const useEntitlements=()=>({entitlements,isLoading:false});`],
  ['@dvnt/app/lib/hooks/use-verified-gate', `import {f} from 'fixture';export const useVerifiedGate=()=>(_reason,callback)=>{if(f.deferVerify)f.pendingVerify=callback;else callback()};`],
  ['@dvnt/app/features/video/api', `export {videoApi} from 'fixture';`],
  ['@dvnt/app/lib/api/events', `export const eventsApi={getLynkEventDoor:async()=>null,getEventByLynkRoom:async()=>({id:'fixture-event',title:'A long linked event title',slug:null})};`],
  ['@dvnt/observability', `export const addSentryBreadcrumb=()=>{};`],
  ['@dvnt/ui', `export {ConnectionBanner} from '${source('packages/ui/src/video/ConnectionBanner.web.tsx')}';export {RoomTimer} from '${source('packages/ui/src/video/RoomTimer.web.tsx')}';export {Dialog} from '${source('packages/ui/src/form/Dialog.web.tsx')}';`],
  ['@dvnt/app/lib/secure-capture', `export {SecureCaptureBoundary} from '${source('packages/app/lib/secure-capture/SecureCaptureBoundary.tsx')}';`],
  [source(lynk+'api/supabase'), `export {sneakyLynkApi} from 'fixture';`],
  [source(lynk+'api/room-entry-identity'), `import {f} from 'fixture';export const getRoomEntryIdentity=async()=>{const kind=new URLSearchParams(location.search).get('identity');if(kind==='error'&&!f.identityRecovered)throw Error('SECRET identity failure');return kind==='named'?{kind:'active',anonymous:false,anonLabel:null}:kind==='anonymous'?{kind:'active',anonymous:true,anonLabel:'Anon 07'}:{kind:'choice'}};`],
  [source(lynk+'api/comments'), `export {subscribeToRoomComments,postRoomComment} from 'fixture';`],
  [source('packages/app/features/video/api'), `export {videoApi} from 'fixture';`],
  [source(lynk+'hooks/useRoomHeartbeat'), `export const useRoomHeartbeat=()=>{};`],
  [source(lynk+'hooks/useEventLynkWaitingRoom'), `export const useEventLynkWaitingRoom=()=>{};`],
  [source(lynk+'hooks/useSneakyLynkCaptureBroadcast'), `const value={notifyLocalCapture:()=>{}};export const useSneakyLynkCaptureBroadcast=()=>value;`],
  // Run the real lifecycle hook/watcher, replacing just its server source.
  [source('packages/app/features/video/room-lifecycle-source'), `export const createRoomLifecycleSource=()=>({load:async()=>({status:'open'}),subscribe:()=>()=>{}});`],
  ['lifecycle-supabase', `export const supabase={};`],
  ['lifecycle-realtime', `export const freshChannel=()=>{throw Error('Unexpected live lifecycle channel')};`],
  [source(lynk+'session/useRoomSession'), `import {useFixture} from 'fixture';export const useRoomSession=()=>({state:useFixture(s=>s.connection)});export const bannerPhaseFor=s=>s.state;`],
  [source(lynk+'stores/lynk-history-store'), `import {create} from 'zustand';export const useLynkHistoryStore=create(()=>({endRoom:()=>{}}));`],
  [source(lynk+'hooks/useRoomReactions'), `import {useFixture,f} from 'fixture';export const useRoomReactions=()=>({reactions:useFixture(s=>s.reactions),sendReaction:emoji=>f.actions.push('reaction:'+emoji)});`],
  ['react-native-safe-area-context', `import {useFixture} from 'fixture';export const useSafeAreaInsets=()=>useFixture(s=>s.insets);`],
  ['expo-haptics', `export const impactAsync=async()=>{};export const notificationAsync=async()=>{};export const ImpactFeedbackStyle={Light:'light',Medium:'medium'};export const NotificationFeedbackType={Warning:'warning'};`],
  ['react-native-reanimated', `import {View} from 'react-native';const chain={springify:()=>chain,damping:()=>chain,stiffness:()=>chain,duration:()=>chain};export const FadeInRight=chain,FadeOutRight=chain;export const useReducedMotion=()=>true;export default {View};`],
  ['expo-blur', `import {View} from 'react-native';export function BlurView({children,style,pointerEvents}){return <View style={style} pointerEvents={pointerEvents}>{children}</View>}`],
  ['@dvnt/app/lib/safe-native-modules', `export {View as SafeLiquidGlassView} from 'react-native';export const safeIsLiquidGlassSupported=false;`],
  // The production report module runs for real; only its two service imports
  // are adapted, so the table and row it writes are what the test observes.
  ['report-supabase', `import {f} from 'fixture';export const supabase={from:table=>({insert:async row=>{f.reports.push({table,row});if(f.reportMode==='hold')await new Promise(resolve=>{f.releaseReport=resolve});return {error:f.reportMode==='fail'?{message:'SECRET report failure'}:null}}})};`],
  ['report-auth', `import {f,localUser} from 'fixture';export const getCurrentUserAuthId=async()=>f.reportMode==='signed-out'?null:localUser.authId;`],
  ['native-media-tile', `
    import {useEffect} from 'react';import {View,Text} from 'react-native';import {f} from 'fixture';
    export function VideoTile({participant,tileWidth,tileHeight}) {
      useEffect(()=>{f.nativeMounts.push({id:participant.id,mounted:true});return()=>f.nativeMounts.push({id:participant.id,mounted:false})},[participant.id]);
      return <View testID={'native-tile-'+participant.id} style={{width:tileWidth,height:tileHeight,backgroundColor:'#152131',alignItems:'center',justifyContent:'center'}}>
        <Text style={{color:'white',fontSize:12}}>{participant.user.displayName}</Text>
      </View>;
    }
  `],
]);

async function buildFixture() {
  const esbuild = load('esbuild');
  const bundle = await esbuild.build({
    stdin: { resolveDir:ROOT, loader:'tsx', contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {RoomInner,RoomShell,SneakyLynkRoomScreen} from './${lynk}screens/room.web';
      import {PreJoinSetup} from './${lynk}ui/web/PreJoinSetup';
      import {completePreJoin} from './${lynk}session/complete-prejoin';
      import {StageTile} from './${lynk}ui/web/room-stage';
      import {ControlsBar} from './${lynk}ui/ControlsBar';
      import {RoomStage as NativeRoomStage} from './${lynk}ui/RoomStage';
      import {useSneakyLynkCaptureStore} from '@dvnt/app/lib/stores/sneaky-lynk-capture-store';
      import {useRoomUIStore} from './${lynk}stores/room-ui-store';
      import {useFixture,f,localUser} from 'fixture';
      f.previewRequests=0;
      const fixtureDevices=new EventTarget();
      fixtureDevices.enumerateDevices=async()=>[{kind:'videoinput',deviceId:'fixture-camera',label:'USB camera'},{kind:'audioinput',deviceId:'fixture-microphone',label:'Headset microphone'}];
      fixtureDevices.getUserMedia=constraints=>{
        f.previewRequests++;
        if(!location.search.includes('preview=live'))return Promise.reject(Object.assign(new Error('synthetic denied capture'),{name:'NotAllowedError'}));
        if(constraints.audio || !constraints.video)throw Error('Unexpected pre-join capture');
        const canvas=document.createElement('canvas');
        canvas.width=240;canvas.height=180;
        const context=canvas.getContext('2d');
        const stream=canvas.captureStream(15);
        let frame=0;
        const paint=()=>{context.fillStyle=++frame%2?'#22aa77':'#cc3344';context.fillRect(0,0,240,180);};
        paint();
        const timer=setInterval(()=>{if(stream.getVideoTracks()[0].readyState==='ended')clearInterval(timer);else paint();},66);
        f.previewTrack=stream.getVideoTracks()[0];
        return Promise.resolve(stream);
      };
      Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:fixtureDevices});
      if(location.search.includes('previewBlocked=1')) {
        // Block both scripted and attribute autoplay before the React mount.
        // Unlock on the actual button event, not before Playwright clicks it.
        document.addEventListener('click',event=>{
          if(event.target.closest?.('button')?.textContent.trim()==='Play preview')f.allowPreviewPlay=true;
        },{capture:true});
        const media=HTMLMediaElement.prototype;
        const src=Object.getOwnPropertyDescriptor(media,'srcObject');
        Object.defineProperty(media,'srcObject',{...src,set(value){
          if(this.getAttribute('aria-label')==='Your camera preview' && !f.allowPreviewPlay) {
            this.autoplay=false;
            this.removeAttribute('autoplay');
          }
          return src.set.call(this,value);
        }});
        const play=media.play;
        media.play=function(...args) {
          if(this.getAttribute('aria-label')==='Your camera preview' && !f.allowPreviewPlay) {
            this.autoplay=false;
            return Promise.reject(new DOMException('No autoplay','NotAllowedError'));
          }
          return play.apply(this,args);
        };
      }
      if(location.search.includes('rail=prejoin'))useRoomUIStore.getState().setJoinCameraOn(false);
      // Prejoin starts camera and microphone off; media=chosen is a person who turned both on.
      if(location.search.includes('media=chosen')){useRoomUIStore.getState().setJoinCameraOn(true);useRoomUIStore.getState().setJoinMicOn(true);}
      if(location.search.includes('rail=recovery-auto')){useRoomUIStore.getState().setJoinCameraOn(false);useRoomUIStore.getState().setJoinMicOn(false);useRoomUIStore.getState().setJoinAnonymous(true);}
      f.setRoomSnapshot=room=>useRoomUIStore.getState().setRoomSnapshot(room);
      f.expireSession=()=>useRoomUIStore.getState().setShowTimeUp(true);
      f.outputNotice=message=>useRoomUIStore.setState({audioOutputState:{...useRoomUIStore.getState().audioOutputState,message,phase:message?'error':'default'}});
      useSneakyLynkCaptureStore.getState().setWebPeerPresent(true);
      const portrait=document.createElement('canvas');portrait.width=180;portrait.height=320;
      const paint=()=>{const ctx=portrait.getContext('2d');ctx.fillStyle='#21b981';ctx.fillRect(0,0,180,320);ctx.fillStyle='#ef4444';ctx.fillRect(0,0,20,320);ctx.fillStyle='#3b82f6';ctx.fillRect(160,0,20,320);};if(location.search.includes('rail=fill'))paint();
      const preview=location.search.includes('rail=fill') ? portrait.captureStream?.(10) : undefined;
      // The remote portrait caller is a conference stream; its srcObject mounts are counted as 'fill'.
      const remoteFill=location.search.includes('rail=fill') ? portrait.captureStream?.(10) : undefined;
      if(remoteFill){f.streamOwners.set(remoteFill,'fill');f.fillStream=remoteFill;}
      const fillTile={key:'remote',name:'Portrait caller',isHost:false,isCoHost:false,isLocal:false,isCameraOn:true,isMicOn:true,videoStream:remoteFill};
      function App(){const c=useFixture();const action=name=>()=>f.actions.push(name);
        if(location.search.includes('rail=entry'))return <SneakyLynkRoomScreen/>;
        if(location.search.includes('rail=prejoin'))return <RoomShell title="A room for friends" onBack={action('prejoinBack')}><PreJoinSetup roomTitle="A long room title for friends joining from their phones tonight" roomHasVideo={c.hasVideo} onJoin={(anonymous,prepareJoin)=>{if(completePreJoin({anonymous,isCurrent:()=>true,prepareJoin}))f.actions.push('prejoinAccepted:'+useRoomUIStore.getState().joinCameraOn)}}/></RoomShell>;
        if(location.search.includes('rail=fill'))return <div style={{height:'100dvh',display:'grid',gridTemplateRows:'1fr 1fr',gap:8,padding:8,background:'#06070d'}}><StageTile tile={{...fillTile,key:'local',isLocal:true,videoStream:preview}}/><StageTile tile={{...fillTile,isCameraOn:c.hasVideo}}/></div>;
        return location.search.includes('rail=native') ? <div data-native-room style={{position:'fixed',inset:0,background:'#06070d',display:'flex',flexDirection:'column'}}>
          <div data-native-header style={{height:96+c.insets.top,paddingTop:c.insets.top,flexShrink:0,color:'white'}}>Native room header</div>
          <NativeRoomStage participants={f.roster.map(member=>({id:member.userId,user:{id:member.userId,displayName:member.displayName},role:member.role,isLocal:member.userId===localUser.id,isCameraOn:c.hasVideo,isMicOn:false}))}
            activeSpeakers={new Set()} isHost={c.role==='host'} hostUserId={localUser.id} onShareWhenAlone={c.role==='host' ? action('solo-share') : undefined}
            prefs={{view:c.stageView||null,density:'default',hideNoVideo:false,hideSelf:false}} page={c.stagePage||0}
            onViewChange={stageView=>f.configure({stageView,stagePage:0})} onPageChange={stagePage=>f.configure({stagePage})}/>
          <ControlsBar isMuted hasVideo={c.hasVideo} isVideoEnabled={c.hasVideo} handRaised={false} localRole={c.role}
            overlayOpen={c.overlayOpen} floatingReactions={c.reactions} onLeave={action('leave')} onToggleMute={action('mute')}
            onToggleVideo={action('video')} onToggleHand={action('hand')} onOpenChat={()=>f.configure({overlayOpen:true})}
            onShare={action('share')} onSwitchCamera={action('flip')} onSendReaction={emoji=>f.actions.push('reaction:'+emoji)} onReport={action('report')}/>
          </div> : <RoomInner id="fixture-room" roomHasVideo={c.hasVideo} isCreator={c.role==='host'}/>;
      }
      createRoot(document.getElementById('root')).render(<App/>);
    `},
    bundle:true, write:false, platform:'browser', format:'iife', jsx:'automatic',
    tsconfigRaw:{compilerOptions:{jsx:'react-jsx',jsxImportSource:'react'}},
    nodePaths, resolveExtensions:['.web.tsx','.web.ts','.tsx','.ts','.jsx','.js','.json'],
    // The guard checks typeof process. Field-only defines leave it disabled in a browser.
    define:{process:JSON.stringify({env:{NODE_ENV:'test',EXPO_PUBLIC_SNEAKY_LYNK_WEB_CAPTURE_PROTECTION:'true'}}),'__DEV__':'false'},
    plugins:[{name:'room-service-boundaries',setup(build){
      build.onResolve({filter:/.*/},args=>{
        if(args.path==='./VideoGrid'&&args.importer===source(lynk+'ui/RoomStage.tsx'))return {path:'native-media-tile',namespace:'fixture'};
        if(args.importer===source('packages/app/features/video/useRoomLifecycle.ts')) {
          if(args.path==='@dvnt/app/lib/supabase/client')return {path:'lifecycle-supabase',namespace:'fixture'};
          if(args.path==='@dvnt/app/lib/supabase/realtime')return {path:'lifecycle-realtime',namespace:'fixture'};
        }
        if(args.importer===source(lynk+'api/report-room.ts')) {
          if(args.path==='@dvnt/app/lib/supabase/client')return {path:'report-supabase',namespace:'fixture'};
          if(args.path==='@dvnt/app/lib/api/auth-helper')return {path:'report-auth',namespace:'fixture'};
        }
        const absolute = args.path.startsWith('.') ? path.resolve(args.resolveDir,args.path) : args.path;
        const key=boundaries.has(args.path)?args.path:boundaries.has(absolute)?absolute:null;
        if(key)return {path:key,namespace:'fixture'};
        if(args.path==='react-native')return {path:resolve('react-native-web')};
        if(args.path==='lucide-react-native')return {path:resolve('lucide-react')};
        if(args.path.startsWith('@dvnt/app/'))return build.resolve(source('packages/app/'+args.path.slice('@dvnt/app/'.length)),{resolveDir:ROOT,kind:args.kind});
      });
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'tsx',resolveDir:ROOT,contents:boundaries.get(args.path)}));
      build.onLoad({filter:/screens\/room\.web\.tsx$/},args=>({loader:'tsx',resolveDir:path.dirname(args.path),contents:fs.readFileSync(args.path,'utf8')+'\nexport { RoomInner, RoomShell };\n'}));
    }}],
  });
  // Match the production layered theme/preflight and important utilities.
  // Explicit sources ensure the exact production class strings are compiled.
  const twRoot = path.dirname(resolve('tailwindcss/package.json'));
  const cssInput = `@import "${twRoot}/theme.css" layer(theme);\n@import "${twRoot}/preflight.css" layer(base);\n@import "${twRoot}/utilities.css" important;\n@source "${source('packages/app/features/sneaky-lynk')}";\n@source "${source('packages/app/lib/secure-capture')}";\n@source "${source('packages/ui/src/video')}";\n@source "${source('packages/ui/src/form')}";`;
  const css = await load('postcss')([load('@tailwindcss/postcss')({base:ROOT})]).process(cssInput,{from:source('lynk-layout-fixture.css')});
  assert.match(css.css,/\.flex\s*\{/,'Tailwind must generate actual room utilities');
  assert.match(css.css,/safe-area-inset-bottom/,'safe-area CSS must be present');
  assert.match(bundle.outputFiles[0].text,/data-room-phase/,'actual room screen must be bundled');
  return {js:bundle.outputFiles[0].text,css:css.css};
}

const allCases = [
  {name:'narrow-short-phone',width:320,height:480},
  {name:'small-phone',width:320,height:568},
  {name:'phone-375',width:375,height:667},
  {name:'chrome-phone-393',width:393,height:640},
  {name:'notched-phone',width:390,height:844,insets:{top:47,bottom:34,left:0,right:0}},
  {name:'landscape-667',width:667,height:375,insets:{top:0,bottom:21,left:44,right:44}},
  {name:'landscape-844',width:844,height:390,insets:{top:0,bottom:21,left:47,right:47}},
  {name:'tablet-portrait',width:768,height:1024,insets:{top:24,bottom:20,left:0,right:0}},
  {name:'tablet-landscape',width:1024,height:768,insets:{top:24,bottom:20,left:0,right:0}},
  {name:'desktop',width:1440,height:900},
];
const cases = process.env.LYNK_LAYOUT_CASES ? allCases.filter(c=>process.env.LYNK_LAYOUT_CASES.split(',').includes(c.name)) : allCases;
const zeroInsets = {top:0,right:0,bottom:0,left:0};
const tick = (page) => page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const failures=[];
function recordFailure(name,error) {
  failures.push({name,message:String(error.message||error)});
  console.error('FAIL '+name+'\n'+String(error.stack||error));
}

async function dimensions(locator) {
  return locator.evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {label:el.getAttribute('aria-label')||el.textContent.trim(),x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}}));
}
function assertContained(rects, bounds, context) {
  assert.ok(rects.length,context+': expected rendered targets');
  for(const r of rects) {
    assert.ok(r.width>0&&r.height>0,`${context}: ${r.label} has no rendered area`);
    assert.ok(r.x>=bounds.left-1&&r.right<=bounds.right+1&&r.y>=bounds.top-1&&r.bottom<=bounds.bottom+1,
      `${context}: ${r.label} is outside ${JSON.stringify(bounds)}: ${JSON.stringify(r)}`);
  }
}
function assertNoOverlap(rects, context) {
  for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++) {
    const a=rects[i],b=rects[j];
    assert.ok(Math.min(a.right,b.right)-Math.max(a.x,b.x)<=1||Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)<=1,
      `${context}: ${a.label} overlaps ${b.label}`);
  }
}
async function assertReachable(locator, context) {
  const covered=await locator.evaluateAll(nodes=>nodes.filter(el=>{
    const r=el.getBoundingClientRect(), top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return !top || (top!==el&&!el.contains(top));
  }).map(el=>el.getAttribute('aria-label')||el.textContent.trim()));
  assert.deepEqual(covered,[],context+': controls must receive taps');
}
async function assertFullyVisibleCard(locator, context) {
  const result=await locator.evaluate(card=>{
    const r=card.getBoundingClientRect();
    const clip={left:0,top:0,right:innerWidth,bottom:innerHeight};
    for(let parent=card.parentElement;parent;parent=parent.parentElement) {
      const style=getComputedStyle(parent),p=parent.getBoundingClientRect();
      if(/auto|scroll|hidden|clip/.test(style.overflowX)){clip.left=Math.max(clip.left,p.left);clip.right=Math.min(clip.right,p.right)}
      if(/auto|scroll|hidden|clip/.test(style.overflowY)){clip.top=Math.max(clip.top,p.top);clip.bottom=Math.min(clip.bottom,p.bottom)}
    }
    const visible=r.left>=clip.left-1&&r.right<=clip.right+1&&r.top>=clip.top-1&&r.bottom<=clip.bottom+1;
    // Check the picture and the focus control: a sticky hero may cover a card
    // even though both its DOM node and bounding box are present.
    const covered=[0.15,0.5,0.85].flatMap(x=>[0.15,0.5,0.85].map(y=>{
      const hit=document.elementFromPoint(r.left+r.width*x,r.top+r.height*y);
      return !hit || (hit!==card&&!card.contains(hit));
    })).some(Boolean);
    return {visible,covered,clip,rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom}};
  });
  assert.ok(result.visible&&!result.covered,context+': full thumbnail must be visible and unobscured '+JSON.stringify(result));
}
async function evidence(page,name,error) {
  if(!process.env.LYNK_LAYOUT_OUTPUT)return;
  const directory=path.resolve(process.env.LYNK_LAYOUT_OUTPUT);fs.mkdirSync(directory,{recursive:true});
  await page.screenshot({path:path.join(directory,name+'.png')}).catch(()=>{});
  if(error) {
    fs.writeFileSync(path.join(directory,name+'.txt'),String(error.stack||error));
    const geometry=await page.evaluate(()=>({
      viewport:{width:innerWidth,height:innerHeight,visualHeight:visualViewport?.height,offsetTop:visualViewport?.offsetTop},
      nodes:[...document.querySelectorAll('[data-room-viewport],[data-room-viewport]>*,[data-secure-capture-boundary],main,[data-room-content],[data-room-header],footer,[data-stage-view],[data-stage-card],[role="dialog"],[data-native-room]>*,[data-testid="lynk-native-stage"],[data-testid="lynk-native-focus"],[data-testid="lynk-native-participants"]')].map(el=>{
        const r=el.getBoundingClientRect(),s=getComputedStyle(el);
        return {tag:el.tagName,id:el.id,classes:el.getAttribute('class'),testId:el.getAttribute('data-testid'),card:el.getAttribute('data-stage-card'),
          x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom,scrollTop:el.scrollTop,scrollHeight:el.scrollHeight,
          style:{position:s.position,display:s.display,height:s.height,minHeight:s.minHeight,overflow:s.overflow,padding:s.padding,flex:s.flex}};
      })
    })).catch(()=>null);
    fs.writeFileSync(path.join(directory,name+'.json'),JSON.stringify(geometry,null,2));
  }
}
async function assertWebGeometry(page, c, visible={top:0,height:c.height},checkHeader=true) {
  const insets={...zeroInsets,...c.insets};
  const bounds={left:insets.left,right:c.width-insets.right,top:visible.top+insets.top,bottom:visible.top+visible.height-insets.bottom};
  const dock=page.locator('main[data-room-phase] > footer');
  const buttons=dock.locator('button:visible');
  const controls=await dimensions(buttons);
  assertContained(controls,bounds,c.name+' web dock');
  assertNoOverlap(controls,c.name+' web dock');
  await assertReachable(buttons,c.name+' web dock');
  if(checkHeader) {
    const header=page.locator('[data-room-header]');
    const headerTargets=await dimensions(header.locator('button:visible,[role="timer"]:visible'));
    assertContained(headerTargets,bounds,c.name+' header');
    assertNoOverlap(headerTargets,c.name+' header');
    assertNoOverlap(await dimensions(header.locator(':scope > button,:scope > div,:scope > span')),c.name+' header title and control regions');
    await assertReachable(header.locator('button:visible'),c.name+' header');
    const [back]=await dimensions(header.getByRole('button',{name:'Leave Lynk',exact:true}));
    const [identity]=await dimensions(header.locator('[data-room-header-title]'));
    const [actions]=await dimensions(header.locator('[data-room-header-actions]'));
    assert.ok(Math.abs(back.y+back.height/2-(identity.y+identity.height/2))<=1,c.name+': title stays in the same header row as Back');
    assert.ok(Math.abs(back.y-actions.y)<=1&&Math.abs(back.height-actions.height)<=1,c.name+': Share/actions stay on the same single 44px header row');
    assert.ok(identity.height<=44,c.name+': identity/timer do not create another header row');
    assert.ok(actions.x>=identity.right-1,c.name+': actions stay to the right of the title');
    assert.equal(await header.locator('[data-room-header-title]').evaluate(el=>el.scrollWidth>el.clientWidth+1),false,c.name+': title, timer and event must fit their grid column');
  }
  const [footerRect]=await dimensions(dock);
  for(const region of await dimensions(page.locator('[data-room-content]'))) {
    assert.ok(region.bottom<=footerRect.y+1,c.name+': content must not overlap the dock');
  }
  const viewport=await page.locator('[data-room-viewport]').boundingBox();
  assert.ok(viewport,c.name+': room owns a viewport wrapper');
  assert.ok(Math.abs(viewport.y-visible.top)<=1&&Math.abs(viewport.height-visible.height)<=1,
    c.name+': room must follow the visible viewport, including keyboard offsets');
}

async function assertActiveCaptureGuard(page) {
  assert.doesNotMatch(await page.locator('body').innerText(), /Web viewers in room|capture protection limited on web/i, 'mixed-platform rooms do not render the removed disclosure banner');
  assert.equal(await page.locator('[data-secure-capture-boundary="sneaky-lynk"]').count(),1,'real capture guard must be enabled');
  assert.equal(await page.locator('#anticapture-wrapper,[class*="alert-anticapture"]').count(),0,'no Enter-only third-party gate');
  assert.equal(await page.locator('[data-secure-capture-blackout]').count(),0,'focused first entry is usable without keyboard unlock');
  assert.equal(await page.locator('[data-secure-capture-content]').evaluate(el=>{
    const event=new Event('copy',{bubbles:true,cancelable:true});el.dispatchEvent(event);return event.defaultPrevented;
  }),true,'actual scoped capture listener must be active, not mocked');
}

async function setInsets(page, insets) {
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets});
  const actual=await page.evaluate(()=>{
    const probe=document.createElement('div');probe.style.padding='env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.append(probe);const style=getComputedStyle(probe);const result=['Top','Right','Bottom','Left'].map(side=>parseFloat(style['padding'+side]));probe.remove();return result;
  });
  assert.deepEqual(actual,[insets.top,insets.right,insets.bottom,insets.left],'Chromium must really emulate CSS safe areas');
}

// Side panels are a modal dialog below the 1024px dock breakpoint and a
// complementary region beside the stage from it. panelCases pins both sides.
const roomPanel=(page,options)=>page.getByRole(page.viewportSize().width>=1024?'complementary':'dialog',options);

// Every conference grant is a publisher (docs/adr/005, PUBLISH_ROLES in
// publish-roles.ts). A page for another role is admitted as a participant and
// gets its role from the roster, the only way such a member exists now.
const ADMITTED_ROLES = ['host', 'co-host', 'speaker', 'participant'];
async function createPage(browser,url,c,role,rail='web',rosterState='ready',deadline='300') {
  const rosterRole=role;
  if(!ADMITTED_ROLES.includes(role))role='participant';
  const context=await browser.newContext({viewport:{width:c.width,height:c.height},reducedMotion:'reduce',...(c.touch?{hasTouch:true,isMobile:true}:{})});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  const errors=[],unexpectedRequests=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const target=new URL(route.request().url());
    if(target.origin===url)return route.continue();
    unexpectedRequests.push(target.origin+target.pathname);return route.abort();
  });
  if(rail.startsWith('recovery')||rail.startsWith('entry')||rail==='connection-status'){await page.clock.install();await page.clock.resume();}
  await page.goto(url+'/?rail='+rail+'&role='+role+'&roster='+rosterState+'&deadline='+deadline+(c.chosenMedia?'&media=chosen':'')+(c.paid?'&paid=1':''));
  await page.waitForFunction(()=>window.fixture);
  await setInsets(page,{...zeroInsets,...c.insets});
  if(rail==='web')await page.locator('main[data-room-phase="connected"]').waitFor();
  await page.evaluate(insets=>window.fixture.configure({insets}),{...zeroInsets,...c.insets});
  if(rosterRole!==role)await page.evaluate(role=>window.fixture.configure({role}),rosterRole);
  await tick(page);
  return {page,context,errors,unexpectedRequests};
}

async function prejoinCases(browser,url) {
  for(const c of cases.filter(c=>['small-phone','notched-phone','landscape-667','tablet-landscape','desktop'].includes(c.name))) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','prejoin');
    try {
      const setup=page.getByRole('region',{name:'Set up your Lynk'});
      await setup.waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0,'camera-off entry never requests capture');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,c.name+' prejoin horizontal overflow');
      const targets=await dimensions(setup.locator('button:visible'));
      for(const target of targets)assert.ok(target.width>=44&&target.height>=44,c.name+' minimum setup control target: '+target.label);
      assertNoOverlap(targets,c.name+' prejoin controls');
      await setup.locator('summary').click();
      await setup.getByLabel('Camera',{exact:true}).selectOption('fixture-camera');
      await setup.getByLabel('Microphone',{exact:true}).selectOption('fixture-microphone');
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0,'selecting hardware never opens it');
      const settingsTargets=await dimensions(setup.locator('select'));
      for(const target of settingsTargets)assert.ok(target.width>=44&&target.height>=44,c.name+' device selector target');
      await setup.locator('summary').click();
      const join=setup.getByRole('button',{name:'Join Lynk',exact:true});
      await join.scrollIntoViewIfNeeded();await assertReachable(join,c.name+' prejoin Join');
      const camera=setup.getByRole('button',{name:'Turn camera on',exact:true});
      await camera.click();await setup.getByRole('alert').waitFor();
      assert.match(await setup.getByRole('alert').textContent(),/Camera access is blocked/);
      await setup.getByRole('button',{name:'Retry camera',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.previewRequests===2);
      const anonymous=setup.getByRole('switch',{name:'Join anonymously'});
      await anonymous.click();assert.equal(await anonymous.getAttribute('aria-checked'),'true');
      await page.evaluate(()=>window.fixture.configure({hasVideo:false}));await tick(page);
      assert.equal(await setup.getByRole('button',{name:'Turn camera off',exact:true}).count(),0);
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),2,'audio-only mode adds no camera requests');
      const joinAnonymous=setup.getByRole('button',{name:'Join Anonymously',exact:true});
      await joinAnonymous.scrollIntoViewIfNeeded();await assertReachable(joinAnonymous,c.name+' anonymous Join');
      await evidence(page,'prejoin-audio-'+c.name);
      await page.evaluate(()=>window.fixture.configure({hasVideo:true}));await tick(page);
      if(process.env.LYNK_LAYOUT_OUTPUT)await page.screenshot({path:path.join(path.resolve(process.env.LYNK_LAYOUT_OUTPUT),'prejoin-video-'+c.name+'.png'),fullPage:true});
      await setup.getByRole('button',{name:'Join without camera',exact:true}).click();await page.waitForFunction(()=>window.fixture.actions.includes('prejoinAccepted:false'));
      assert.deepEqual(errors,[],c.name+' prejoin runtime errors');assert.deepEqual(unexpectedRequests,[],c.name+' prejoin live request guard');
      console.log('PASS actual prejoin '+c.name+': no overflow, 44px targets, reachable Join, permissions/retry, anonymity, audio-only no capture');
    } catch(error) {await evidence(page,'FAIL-prejoin-'+c.name,error);recordFailure('prejoin-'+c.name,error)} finally {await context.close()}
  }
}

async function webCases(browser,url) {
  for(const c of cases)for(const role of ['host','participant']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,role);
    try {
      await assertActiveCaptureGuard(page);
      const mediaBeforeFirstTap=await page.evaluate(()=>window.fixture.attachments.length);
      await page.getByRole('button',{name:'Chat',exact:true}).click();
      const firstChat=roomPanel(page,{name:'Chat',exact:true});
      await firstChat.waitFor();
      await firstChat.getByRole('button',{name:'Close',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mediaBeforeFirstTap,'first-tap chat never remounts media');
      await assertWebGeometry(page,c);
      if(c.insets?.top) {
        const [backRect]=await dimensions(page.locator('[data-room-header]').getByRole('button',{name:'Leave Lynk',exact:true}));
        assert.ok(Math.abs(backRect.y-c.insets.top-8)<=1,c.name+': room header owns its top safe area');
      }
      // Exercise the production stage's distinct solo/duo layouts before
      // switching to the crowd view. No copied HTML is used for any mode.
      for(const publishers of [1,2]) {
        await page.evaluate(publishers=>window.fixture.configure({publishers}),publishers);await tick(page);
        assert.equal(await page.locator('[data-tile]').count(),publishers,c.name+' stage count');
        // The layout module (room-layout.ts): one person is "alone"; two are a
        // Duo, side by side at equal size on a stage 700 wide or more, and on a
        // compact stage the other person fills it with your tile floating inside.
        assert.equal(await page.locator('[data-stage-mode]').getAttribute('data-stage-mode'),publishers===1?'alone':'duo');
        const tiles=page.locator('[data-tile]');
        const sizes=await dimensions(tiles);
        let floatingDuo=false;
        if(publishers===2) {
          const [big,small]=[...sizes].sort((a,b)=>b.width*b.height-a.width*a.height);
          const sideBySide=Math.abs(big.width-small.width)<=1&&Math.abs(big.height-small.height)<=1;
          if(sideBySide) assert.ok(big.right<=small.x+1||small.right<=big.x+1||big.bottom<=small.y+1||small.bottom<=big.y+1,c.name+': equal duo tiles never overlap');
          else {
            floatingDuo=true;
            assert.ok(small.x>=big.x-1&&small.right<=big.right+1&&small.y>=big.y-1&&small.bottom<=big.bottom+1,c.name+': the floating self tile sits inside the other person');
          }
        }
        for(let index=0;index<publishers;index++) {
          await tiles.nth(index).scrollIntoViewIfNeeded();await tick(page);
          // The floating self tile covers a corner of the other person by design.
          if(floatingDuo&&sizes[index].width*sizes[index].height===Math.max(...sizes.map(r=>r.width*r.height)))continue;
          await assertFullyVisibleCard(tiles.nth(index),c.name+' '+publishers+'-person tile '+index);
        }
        await page.locator('[data-room-content]').evaluate(el=>{el.scrollTop=0});await tick(page);
        await assertWebGeometry(page,c);
      }
      await page.evaluate(()=>window.fixture.configure({publishers:12,listeners:18,reactions:Array.from({length:12},(_,i)=>({id:'r'+i,emoji:'🔥'}))}));
      await tick(page);
      await assertWebGeometry(page,c);
      assert.equal(await page.locator('footer button:visible').count(),6,'exactly six dock controls at every video viewport size');
      const captions=await page.locator('[data-room-controls] button:visible').evaluateAll(buttons=>buttons.map(button=>({
        visible:button.textContent.trim().toLowerCase(), accessible:button.getAttribute('aria-label').toLowerCase(),
      })));
      assert.ok(captions.every(({visible,accessible})=>visible && accessible.includes(visible)),'voice control can use every visible dock caption');
      const reactionsToggle=page.getByRole('button',{name:'Reactions',exact:true});
      assert.equal(await reactionsToggle.count(),1,'one reaction toggle in the dock');
      assert.equal(await page.getByRole('button',{name:/^React /}).count(),0,'no permanent emoji row');
      const mountsBeforePicker=await page.evaluate(()=>window.fixture.attachments.length);
      const dockBefore=await page.locator('[data-room-controls]').boundingBox();
      await reactionsToggle.click();
      const reactionButtons=page.getByRole('button',{name:/^React /});
      assert.equal(await reactionButtons.count(),6,'all six reactions expand from the dock');
      assert.equal(await reactionsToggle.getAttribute('aria-expanded'),'true');
      const bounds={left:c.insets?.left||0,right:c.width-(c.insets?.right||0),top:c.insets?.top||0,bottom:c.height-(c.insets?.bottom||0)};
      assertContained(await dimensions(reactionButtons),bounds,c.name+' reactions');
      await assertReachable(reactionButtons,c.name+' reactions');
      assert.equal((await page.locator('[data-room-controls]').boundingBox()).height,dockBefore.height,'opening picker must not take stage/dock layout height');
      await evidence(page,'web-'+c.name+'-'+role+'-picker');
      await page.getByRole('button',{name:'React 🔥',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.actions.includes('reaction:🔥'));
      assert.equal(await reactionButtons.count(),0,'selection closes picker');
      assert.equal(await reactionsToggle.getAttribute('aria-expanded'),'false');
      assert.equal(await reactionsToggle.evaluate(el=>el===document.activeElement),true,'selection returns focus to toggle');
      await reactionsToggle.click();await page.keyboard.press('Escape');
      assert.equal(await reactionButtons.count(),0,'Escape closes picker');
      assert.equal(await reactionsToggle.evaluate(el=>el===document.activeElement),true,'Escape returns focus to toggle');
      await reactionsToggle.click();await reactionsToggle.click();
      assert.equal(await reactionButtons.count(),0,'toggle closes repeatedly');
      await reactionsToggle.click();
      await page.locator('[data-room-header-title]').click();
      assert.equal(await reactionButtons.count(),0,'outside tap dismisses picker');
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mountsBeforePicker,'picker never remounts media');
      if(role==='host') {
        await page.getByRole('timer').waitFor();
        const more=page.getByRole('button',{name:'Room actions',exact:true});
        if(c.width<640) {
          await more.click();
          const menu=page.getByRole('group',{name:'Room actions',exact:true});
          assertContained(await dimensions(menu.locator('button')),bounds,c.name+' room actions');
          await assertReachable(menu.locator('button'),c.name+' room actions');
          await evidence(page,'web-'+c.name+'-host-actions');
          await menu.getByRole('button',{name:'Mute everyone',exact:true}).click();
          assert.equal(await menu.count(),0,'moderation selection closes overflow');
          // Muting the whole room is confirmed first.
          assert.equal(await page.evaluate(()=>window.fixture.actions.includes('muteAll')),false,'nothing is muted before confirmation');
          await page.getByRole('dialog',{name:'Mute everyone?'}).getByRole('button',{name:'Mute everyone',exact:true}).click();
          await page.waitForFunction(()=>window.fixture.actions.includes('muteAll'));
          await more.click();await menu.getByRole('button',{name:'Let everyone unmute',exact:true}).click();
          await page.waitForFunction(()=>window.fixture.actions.includes('muteAll')&&window.fixture.actions.includes('unmuteAll'));
          await more.click();await page.keyboard.press('Escape');
          assert.equal(await menu.count(),0,'Escape closes room actions');
          assert.equal(await more.evaluate(el=>el===document.activeElement),true,'Escape returns focus to More');
          await more.click();await reactionsToggle.click();
          assert.equal(await menu.count(),0,'outside tap dismisses room actions');
          await reactionsToggle.click();
          await page.getByRole('button',{name:'Review 3 raised hands',exact:true}).click();
        } else await page.locator('button[aria-label="3 raised hands"]:visible').click();
        const queue=roomPanel(page,{name:/Raised hands/});
        await queue.waitFor();
        assert.equal(await page.getByRole('group',{name:'Room actions',exact:true}).count(),0,'queue opens after closing overflow');
        await queue.getByRole('button',{name:'Close',exact:true}).click();
        assert.equal(await page.getByRole('group',{name:'Room actions',exact:true}).count(),0,'closing queue does not resurrect overflow');
      }
      // Device settings live outside the six primary media controls.
      const settingsMounts=await page.evaluate(()=>window.fixture.attachments.length);
      if(c.width<640) {
        await page.getByRole('button',{name:/^Room actions/}).click();
        await page.getByRole('group',{name:'Room actions',exact:true}).getByRole('button',{name:'Audio & camera',exact:true}).click();
      } else await page.getByRole('button',{name:'Audio and camera settings',exact:true}).click();
      const devices=roomPanel(page,{name:'Audio & camera',exact:true});
      await devices.waitFor();
      await devices.getByLabel('Camera',{exact:true}).selectOption('fixture-camera');
      await devices.getByLabel('Microphone',{exact:true}).selectOption('fixture-microphone');
      await page.waitForFunction(()=>window.fixture.mediaPreferences?.microphoneDeviceId==='fixture-microphone');
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0,'settings never capture or unmute');
      await assertMediaFollowsDecode(page,c.name+' settings open');void settingsMounts;
      await assertReachable(devices.getByRole('button',{name:'Close',exact:true}),c.name+' device settings Close');
      if(process.env.LYNK_LAYOUT_OUTPUT)await page.screenshot({path:path.join(path.resolve(process.env.LYNK_LAYOUT_OUTPUT),'devices-'+c.name+'-'+role+'.png')});
      await page.keyboard.press('Escape');assert.equal(await devices.count(),0,'Escape dismisses device settings');
      await page.evaluate(()=>window.fixture.outputNotice('Room audio is paused. Choose an available speaker or system default.'));
      const outputNotice=page.locator('[data-audio-output-notice]');await outputNotice.waitFor();
      assert.match(await outputNotice.innerText(),/Room audio is paused/,'output failure remains visible with settings closed');
      await outputNotice.getByRole('button',{name:'Audio settings',exact:true}).click();await devices.waitFor();
      await page.keyboard.press('Escape');await page.evaluate(()=>window.fixture.outputNotice(null));
      await reactionsToggle.click();
      await page.getByRole('button',{name:'Chat',exact:true}).click();
      const chat=roomPanel(page,{name:'Chat',exact:true});
      await chat.waitFor();
      const chatButtons=chat.getByRole('button',{name:/^(Close|Send message)$/});
      assert.equal(await reactionButtons.count(),0,'opening chat dismisses picker');
      assertContained(await dimensions(chatButtons),bounds,c.name+' chat');
      await assertReachable(chatButtons,c.name+' chat');
      await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Layout fixture message');
      await chat.getByRole('button',{name:'Send message',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.sent.length===1);
      assert.equal(await chat.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'','successful send clears draft');
      await chat.getByRole('button',{name:'Close',exact:true}).click();
      await chat.waitFor({state:'detached'});
      assert.equal(await reactionButtons.count(),0,'closing chat does not resurrect picker');
      await assertWebGeometry(page,c);
      assert.deepEqual(errors,[],c.name+' runtime errors');
      assert.deepEqual(unexpectedRequests,[],c.name+' must not access live endpoints');
      await evidence(page,'web-'+c.name+'-'+role);
      console.log('PASS rendered web '+c.name+' '+role+': 1/2/12-person layouts, dock, header, listeners, reactions, chat send/close');
    } catch(error) {await evidence(page,'FAIL-web-'+c.name+'-'+role,error);recordFailure('web-'+c.name+'-'+role,error)} finally {await context.close()}
  }
}

// The 1024px dock breakpoint, asserted from both sides in the production room.
async function panelCases(browser,url) {
  const backdrop=page=>page.locator('[data-room-side-panel-root] > button[aria-hidden="true"]');
  const actions=page=>page.evaluate(()=>[...window.fixture.actions]);
  const focusInside=(page,selector)=>page.evaluate(selector=>!!document.activeElement?.closest(selector),selector);
  // Guests on other gallery pages stay mounted but inert and clipped by the stage scroller.
  const pageTiles=async page=>(await dimensions(page.locator('[data-tile]:not([inert]):not([inert] *)')));
  const hit=(page,x,y,selector)=>page.evaluate(([x,y,selector])=>!!document.elementFromPoint(x,y)?.closest(selector),[x,y,selector]);
  for(const c of [{name:'docked-1440',width:1440,height:900},{name:'docked-1024',width:1024,height:768}]) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'host');
    try {
      await page.evaluate(()=>window.fixture.configure({publishers:12,listeners:6}));await tick(page);
      const stage=page.locator('[data-stage-participants]');
      const dock=page.locator('[data-room-controls]');
      const chatToggle=dock.getByRole('button',{name:'Chat',exact:true});
      const mic=dock.getByTitle(/^(Mute|Unmute)$/);
      const [stageClosed]=await dimensions(stage);
      const inertBefore=await page.locator('[inert]:not([data-stage-card])').count();
      const mounts=await page.evaluate(()=>window.fixture.attachments.length);
      assert.ok(Math.abs(stageClosed.right-c.width)<=1,c.name+': a closed panel reserves no stage width');

      await chatToggle.click();
      const chat=page.getByRole('complementary',{name:'Chat',exact:true});
      await chat.waitFor();await tick(page);
      assert.equal(await page.getByRole('dialog').count(),0,c.name+': a docked panel is not a dialog');
      assert.equal(await chat.getAttribute('aria-modal'),null,c.name+': a docked panel is not aria-modal');
      assert.equal(await backdrop(page).count(),0,c.name+': no backdrop is rendered');
      assert.equal(await page.locator('[inert]:not([data-stage-card])').count(),inertBefore,c.name+': opening chat makes nothing inert');
      assert.equal(await chatToggle.getAttribute('aria-pressed'),'true',c.name+': the dock toggle reports the open panel');
      assert.equal(await focusInside(page,'aside'),true,c.name+': opening moves focus into the panel');

      const [panelBox]=await dimensions(chat);
      const [stageOpen]=await dimensions(stage);
      const [dockOpen]=await dimensions(dock);
      const tilesOpen=await pageTiles(page);
      const [scroller]=await dimensions(page.locator('[data-stage-view]'));
      assert.ok(Math.abs(panelBox.width-360)<=1,c.name+': the docked panel is 360px wide, got '+panelBox.width);
      assert.ok(Math.abs(panelBox.right-c.width)<=1&&panelBox.y<=1&&Math.abs(panelBox.bottom-c.height)<=1,c.name+': the panel is a full-height right column');
      assert.ok(stageOpen.right<=panelBox.x+0.5,c.name+': the stage ends left of the panel ('+stageOpen.right+' > '+panelBox.x+')');
      assert.ok(Math.abs(stageClosed.width-stageOpen.width-360)<=1,c.name+': the stage gives up exactly the panel width');
      assert.ok(stageOpen.width>=600,c.name+': the stage keeps a usable width, got '+stageOpen.width);
      assert.ok(dockOpen.right<=panelBox.x+0.5,c.name+': the dock ends left of the panel');
      assert.ok(tilesOpen.length>1,c.name+': the current page shows several tiles');
      assert.ok(scroller.right<=panelBox.x+0.5,c.name+': the gallery scroller, which clips other pages, ends left of the panel');
      for(const [index,tile] of tilesOpen.entries())assert.ok(tile.right<=panelBox.x+0.5&&tile.x>=-0.5,c.name+': tile '+index+' sits under the panel ('+tile.right+' > '+panelBox.x+')');
      // The layout module re-lays the page for the narrower stage box; the
      // page's tiles stay centred in the stage beside the panel.
      // Speaker centres its main tile (the filmstrip ends with "See everyone");
      // Grid and Hosts centre the page of tiles.
      const speaker=await page.locator('[data-stage-view]').getAttribute('data-stage-view')==='speaker';
      const centred=speaker?[tilesOpen[0]]:tilesOpen;
      const pageLeft=Math.min(...centred.map(tile=>tile.x)),pageRight=Math.max(...centred.map(tile=>tile.right));
      assert.ok(Math.abs((pageLeft+pageRight)/2-(stageOpen.x+stageOpen.right)/2)<=2,c.name+': the '+(speaker?'main tile':'page of tiles')+' is centred beside the panel ('+pageLeft+'..'+pageRight+' in '+stageOpen.x+'..'+stageOpen.right+')');
      assertNoOverlap(tilesOpen,c.name+' docked stage tiles');
      await assertWebGeometry(page,c);
      await assertMediaFollowsDecode(page,c.name+' docked');

      // Nothing intercepts the pointer over the stage or the dock.
      assert.equal(await hit(page,stageOpen.x+stageOpen.width/2,stageOpen.y+stageOpen.height/2,'[data-stage-participants]'),true,c.name+': the stage centre receives pointer events');
      assert.equal(await hit(page,stageOpen.right-4,stageOpen.y+stageOpen.height/2,'[data-room-content]'),true,c.name+': the stage edge beside the panel receives pointer events');
      for(const [index,box] of (await dimensions(dock.locator('button:visible'))).entries()) {
        const target=await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.closest('button')?.getAttribute('aria-label'),[box.x+box.width/2,box.y+box.height/2]);
        assert.equal(target,await dock.locator('button:visible').nth(index).getAttribute('aria-label'),c.name+': dock control '+index+' is not covered');
      }
      await mic.click();
      await page.waitForFunction(()=>window.fixture.actions.some(action=>action.startsWith('mic:')));
      await dock.getByRole('button',{name:'Raise hand',exact:true}).click();
      await dock.getByRole('button',{name:'Lower hand',exact:true}).waitFor();
      await dock.getByRole('button',{name:'Reactions',exact:true}).click();
      await page.getByRole('button',{name:'React 🔥',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.actions.includes('reaction:🔥'));
      assert.equal(await chat.count(),1,c.name+': mic, hand and reactions all work with chat still open');
      assert.equal(await chat.getByRole('button',{name:'Send message',exact:true}).isDisabled(),true,'an empty composer has no send action');
      await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Docked message');
      await chat.getByRole('button',{name:'Send message',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.sent.includes('Docked message'));
      assert.equal(await focusInside(page,'input[aria-label="Message"]'),true,'sending by pointer preserves the composer focus');

      // Keyboard: Tab is free to leave, Escape belongs to the panel only.
      await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Next message');
      await chat.getByRole('button',{name:'Send message',exact:true}).focus();
      await page.keyboard.press('Tab');
      assert.equal(await focusInside(page,'[data-room-controls]'),true,c.name+': Tab from the end of the panel lands in the dock');
      await page.keyboard.press('Shift+Tab');
      assert.equal(await focusInside(page,'aside'),true,c.name+': Shift+Tab from the dock returns to the panel');
      await mic.focus();await page.keyboard.press('Escape');
      await page.locator('[data-stage-card][data-on-page="true"] [data-tile]').first().click({position:{x:8,y:8}});await page.keyboard.press('Escape');
      await tick(page);
      assert.equal(await chat.count(),1,c.name+': Escape outside the panel leaves it open');
      await chat.getByRole('textbox',{name:'Message',exact:true}).focus();
      await page.keyboard.press('Escape');
      await chat.waitFor({state:'detached'});
      assert.equal(await chatToggle.evaluate(el=>el===document.activeElement),true,c.name+': Escape inside returns focus to the Chat toggle');
      assert.equal(await chatToggle.getAttribute('aria-pressed'),'false');
      await tick(page);
      assert.ok(Math.abs((await dimensions(stage))[0].width-stageClosed.width)<=1,c.name+': closing gives the stage its width back');

      // One column: a second panel replaces the first.
      await chatToggle.click();await chat.waitFor();
      const people=page.locator('[data-room-header]').getByRole('button',{name:'Participants',exact:true});
      await people.click();
      const roster=page.getByRole('complementary',{name:/^In the room/});
      await roster.waitFor();
      assert.equal(await page.locator('aside').count(),1,c.name+': participants replaces chat instead of stacking');
      assert.equal(await chat.count(),0);
      assert.equal(await chatToggle.getAttribute('aria-pressed'),'false');
      assert.equal(await people.getAttribute('aria-expanded'),'true');
      assert.equal(await focusInside(page,'aside'),true,c.name+': the replacement panel takes focus');
      await page.locator('[data-room-header]').getByRole('button',{name:'Audio and camera settings',exact:true}).click();
      await page.getByRole('complementary',{name:'Audio & camera',exact:true}).waitFor();
      assert.equal(await page.locator('aside').count(),1,c.name+': device settings replaces participants');
      await chatToggle.click();await chat.waitFor();
      assert.equal(await page.locator('aside').count(),1,c.name+': chat replaces device settings');
      assert.equal(await people.getAttribute('aria-expanded'),'false');
      await people.click();await roster.waitFor();await people.click();
      await roster.waitFor({state:'detached'});
      assert.equal(await people.evaluate(el=>el===document.activeElement),true,c.name+': toggling a panel shut leaves focus on its toggle');

      // Crossing the breakpoint with a panel open changes its kind in place.
      await chatToggle.click();await chat.waitFor();
      await page.setViewportSize({width:1023,height:c.height});await tick(page);
      const modal=page.getByRole('dialog',{name:'Chat',exact:true});
      await modal.waitFor();
      assert.equal(await modal.getAttribute('aria-modal'),'true',c.name+': narrowing below 1024px makes the open panel modal');
      assert.equal(await backdrop(page).count(),1);
      assert.equal(await mic.evaluate(el=>!!el.closest('[inert]')),true);
      await page.setViewportSize({width:c.width,height:c.height});await tick(page);
      await chat.waitFor();
      assert.equal(await backdrop(page).count(),0,c.name+': widening docks it again');
      assert.equal(await page.locator('[inert]:not([data-stage-card])').count(),inertBefore);
      assert.deepEqual(errors,[],c.name+' runtime errors');
      assert.deepEqual(unexpectedRequests,[],c.name+' must not access live endpoints');
      await evidence(page,'panels-'+c.name);
      console.log('PASS docked panels '+c.name+': complementary region, live stage and dock, re-measured grid, Tab/Escape scope, single column, breakpoint crossing');
    } catch(error) {await evidence(page,'FAIL-panels-'+c.name,error);recordFailure('panels-'+c.name,error)} finally {await context.close()}
  }
  for(const c of [{name:'modal-1023',width:1023,height:768},{name:'modal-390',width:390,height:844}]) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'host');
    try {
      await page.evaluate(()=>window.fixture.configure({publishers:12,listeners:6}));await tick(page);
      const stage=page.locator('[data-stage-participants]');
      const dock=page.locator('[data-room-controls]');
      const chatToggle=dock.getByRole('button',{name:'Chat',exact:true});
      const mic=dock.getByTitle(/^(Mute|Unmute)$/);
      const [stageClosed]=await dimensions(stage);
      const [micBox]=await dimensions(mic);
      const inertBefore=await page.locator('[inert]:not([data-stage-card])').count();
      await chatToggle.click();
      const chat=page.getByRole('dialog',{name:'Chat',exact:true});
      await chat.waitFor();await tick(page);
      assert.equal(await page.getByRole('complementary').count(),0,c.name+': below 1024px the panel is not a docked region');
      assert.equal(await chat.getAttribute('aria-modal'),'true',c.name+': the panel is a modal dialog');
      assert.equal(await backdrop(page).count(),1,c.name+': the backdrop is rendered');
      assert.equal(await hit(page,12,12,'[data-room-side-panel-root] > button[aria-hidden="true"]'),true,c.name+': the backdrop intercepts the pointer over the room');
      assert.equal(await mic.evaluate(el=>!!el.closest('[inert]')),true,c.name+': the dock is inert behind the dialog');
      assert.equal(await page.locator('[data-room-content]').evaluate(el=>el.inert),true,c.name+': the stage is inert behind the dialog');
      assert.ok(Math.abs((await dimensions(stage))[0].width-stageClosed.width)<=1,c.name+': a modal panel overlays the stage without resizing it');
      const [sheet]=await dimensions(chat);
      if(c.width<640)assert.ok(Math.abs(sheet.width-c.width)<=1&&Math.abs(sheet.bottom-c.height)<=1&&sheet.y>0,c.name+': phones keep the bottom sheet');
      else assert.ok(Math.abs(sheet.width-448)<=1&&Math.abs(sheet.right-c.width)<=1,c.name+': 640–1023px keeps the 448px overlay');

      // Focus stays trapped in both directions.
      assert.equal(await focusInside(page,'[role="dialog"]'),true,c.name+': focus starts in the dialog');
      await page.keyboard.press('Shift+Tab');
      assert.equal(await focusInside(page,'[role="dialog"]'),true,c.name+': Shift+Tab wraps inside the dialog');
      for(let press=0;press<12;press++) {
        await page.keyboard.press('Tab');
        assert.equal(await focusInside(page,'[role="dialog"]'),true,c.name+': Tab '+press+' stays inside the dialog');
      }
      // The pointer cannot reach the microphone: it lands on the backdrop or the sheet.
      const before=await actions(page);
      await page.mouse.click(micBox.x+micBox.width/2,micBox.y+micBox.height/2);await tick(page);
      assert.deepEqual(await actions(page),before,c.name+': the microphone cannot be toggled through an open dialog');
      if(await chat.count()===0){await chatToggle.click();await chat.waitFor();}
      // The pointer can hit a composer control in the owning sheet on a
      // phone. That may open the emoji disclosure, but never the room mic.
      const emojiTray=chat.getByRole('group',{name:'Choose an emoji',exact:true});
      if(await emojiTray.count()){
        await page.keyboard.press('Escape');
        await emojiTray.waitFor({state:'detached'});
        assert.equal(await chat.count(),1,c.name+': Escape closes the inner disclosure first');
      }
      // Escape closes from anywhere, because the dialog owns the keyboard.
      await page.evaluate(()=>document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await chat.waitFor({state:'detached'});
      assert.equal(await page.locator('[inert]:not([data-stage-card])').count(),inertBefore,c.name+': closing restores the room');
      assert.deepEqual(errors,[],c.name+' runtime errors');
      assert.deepEqual(unexpectedRequests,[],c.name+' must not access live endpoints');
      await evidence(page,'panels-'+c.name);
      console.log('PASS modal panels '+c.name+': dialog, backdrop, inert room, trapped focus, Escape');
    } catch(error) {await evidence(page,'FAIL-panels-'+c.name,error);recordFailure('panels-'+c.name,error)} finally {await context.close()}
  }
}

// Exercise the production RoomInner callbacks and ParticipantsPanel, not copied
// controls. Media/account boundaries remain fixtures; this is not a live call.
async function moderationCases(browser,url) {
  for(const c of cases)for(const role of (process.env.LYNK_MODERATION_ROLES || 'host,co-host,participant,moderator').split(',')) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,role);
    try {
      await assertActiveCaptureGuard(page);
      await page.evaluate(role=>{
        const f=window.fixture;
        f.configure({publishers:12,listeners:0});
        f.roster[1].role=role==='host'?'co-host':'host';
        if(role==='moderator')f.roster[2].role='moderator';
        f.deliverRoster();
      },role);
      await tick(page);
      await page.getByRole('button',{name:'Participants',exact:true}).click();
      const panel=roomPanel(page,{name:'In the room · 12',exact:true});
      await panel.waitFor();
      const guest='Participant 03';
      const mute=panel.getByRole('button',{name:'Mute '+guest,exact:true});
      const allowed=role!=='participant';
      assert.equal(await mute.count(),allowed?1:0,role+' individual moderation');
      assert.equal(await panel.getByRole('button',{name:'Mute Local Host',exact:true}).count(),0,'never moderate self');
      if(role!=='host')assert.equal(await panel.getByRole('button',{name:'Mute Participant 01',exact:true}).count(),0,'never moderate room host');
      assert.equal(await panel.getByRole('button',{name:'Make '+guest+' a co-host',exact:true}).count(),role==='host'?1:0,'promotion is host-only');
      assert.equal(await panel.getByRole('button',{name:'Mute everyone',exact:true}).count(),role==='host'?1:0,'bulk mute is host-only');
      if(role==='moderator')assert.equal(await panel.getByRole('button',{name:'Remove Participant 02 from the room',exact:true}).count(),0,'moderator cannot kick peer moderator');
      if(allowed) {
        for(const [name,action] of [['Mute '+guest,'mute'],['Let '+guest+' unmute','unmute'],['Remove '+guest+' from the room','kick']]) {
          const button=panel.getByRole('button',{name,exact:true});
          await button.scrollIntoViewIfNeeded();await tick(page);
          await assertReachable(button,c.name+' '+role+' '+action);
          // Removing someone is confirmed first; cancelling must do nothing.
          const confirmRemoval=()=>page.getByRole('button',{name:'Remove',exact:true}).click();
          await button.click();
          if(action==='kick') {
            await page.getByRole('button',{name:'Cancel',exact:true}).click();await tick(page);
            assert.equal(await page.evaluate(()=>window.fixture.actions.includes('kick:publisher-03')),false,'cancelled removal reaches no server action');
            await button.click();await confirmRemoval();
          }
          await page.waitForFunction(action=>window.fixture.actions.includes(action+':publisher-03'),action);
          await page.evaluate(action=>window.fixture.failActions=[action],action);
          await button.click();
          if(action==='kick')await confirmRemoval();
          await page.waitForFunction(()=>window.fixture.toasts.some(t=>t[0]==='error'&&t[1]==='Change not saved'));
          await page.evaluate(()=>{window.fixture.failActions=[];window.fixture.toasts=[]});
        }
      }
      if(role==='host') {
        await panel.getByRole('button',{name:'Make '+guest+' a co-host',exact:true}).click();
        await panel.getByRole('button',{name:'Remove co-host from Participant 01',exact:true}).click();
        await page.waitForFunction(()=>window.fixture.actions.includes('co-host:publisher-03')&&window.fixture.actions.includes('participant:publisher-01'));
      }
      await evidence(page,'moderation-'+c.name+'-'+role);
      // Realtime role changes must remove and restore controls with the panel open.
      await page.evaluate(()=>{const f=window.fixture;f.roster[0].role='participant';f.deliverRoster()});await tick(page);
      assert.equal(await panel.getByRole('button',{name:'Mute '+guest,exact:true}).count(),0,'demotion removes controls immediately');
      assert.equal(await page.locator('[data-tile="local"]').getByText('Co-host',{exact:true}).count(),0,'demotion removes stale local cohost badge');
      await page.evaluate(()=>{const f=window.fixture;f.roster[0].role='co-host';f.deliverRoster()});await tick(page);
      assert.equal(await panel.getByRole('button',{name:'Mute '+guest,exact:true}).count(),1,'promotion restores per-peer controls');
      if(role!=='host')assert.equal(await page.locator('[data-tile="local"]').getByText('Co-host',{exact:true}).count(),1,'promotion updates local cohost badge');
      assert.equal(await panel.getByRole('button',{name:'Make '+guest+' a co-host',exact:true}).count(),0,'cohost promotion does not grant host controls');
      await panel.getByRole('button',{name:'Close',exact:true}).click();
      await page.getByRole('button',{name:'Participants',exact:true}).click();
      await panel.waitFor();
      assert.equal(await panel.getByRole('button',{name:'Mute '+guest,exact:true}).count(),1,'reopen preserves current role');
      if(role==='host') {
        await panel.getByRole('button',{name:'Close',exact:true}).click();
        await page.locator('[data-room-controls]').getByRole('button',{name:'Leave Lynk',exact:true}).click();
        await page.waitForFunction(()=>window.fixture.routes.includes('/feed/messages?tab=lynk'));
        assert.equal(await page.evaluate(()=>window.fixture.actions.includes('endRoom')),false,'a demoted host exits as co-host without ending everyone’s room');
        assert.equal(await page.getByRole('dialog',{name:'End this Lynk?',exact:true}).count(),0,'former host must not keep host-end confirmation');
        assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
        console.log('PASS production moderation '+c.name+' '+role+': 12 members, guarded callbacks, role changes and co-host-only departure');
        continue;
      }
      await page.evaluate(()=>{const f=window.fixture;f.roster[0].status='left';f.deliverRoster()});await tick(page);
      assert.equal(await page.getByRole('button',{name:'Mute '+guest,exact:true}).count(),0,'inactive actor has no controls');
      assert.deepEqual(errors,[],role+' moderation runtime errors');
      assert.deepEqual(unexpectedRequests,[],role+' no live endpoints');
      console.log('PASS production moderation '+c.name+' '+role+': 12 members, callbacks, failure feedback, role changes, close/reopen');
    } catch(error) {await evidence(page,'FAIL-moderation-'+c.name+'-'+role,error);recordFailure('moderation-'+c.name+'-'+role,error)} finally {await context.close()}
  }
}

async function consentCases(browser,url) {
  for (const initialRole of ['participant','listener']) {
    // Every conference grant is a publisher (docs/adr/005): a listener is a
    // participant the roster demoted after admission.
    const {page,context}=await createPage(browser,url,{...cases[0],chosenMedia:true},'participant');
    try {
      if(initialRole==='listener') {
        await page.evaluate(()=>window.fixture.configure({role:'listener'}));await tick(page);
        await page.evaluate(()=>{window.fixture.roomEvent({type:'mute_peer',targetId:'fixture-host'});window.fixture.actions=[];});
        await tick(page);
        await page.evaluate(()=>window.fixture.configure({role:'participant'}));await tick(page);
        const first=await page.evaluate(()=>window.fixture.actions);
        assert.ok(!first.includes('mic:true'),'first promotion must respect existing host mute');
      }
      // Media adapter currently reports both intents false (manual-off state).
      // Repeated role changes must not write the original pre-join true values.
      await page.evaluate(()=>{window.fixture.roomEvent({type:'mute_peer',targetId:'fixture-host'});window.fixture.actions=[];});
      for(let i=0;i<3;i++) {
        await page.evaluate(()=>window.fixture.configure({role:'listener'}));await tick(page);
        await page.evaluate(()=>window.fixture.configure({role:'participant'}));await tick(page);
      }
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),[], 'promotion must not reset camera/mic intent or override host mute');
      console.log('PASS capture consent across repeated demotion/promotion from '+initialRole);
    } finally {await context.close()}
  }
  for (const c of new Set([cases[0], cases.find(c => c.width >= 1200) ?? cases[0]])) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant');
    try {
      await page.waitForFunction(()=>typeof window.fixture.roomEvent==='function');
      const controls=page.locator('[data-room-controls]');
      await page.evaluate(()=>window.fixture.configure({micStateful:true}));
      await controls.locator('button[title="Unmute"]').click();
      await controls.locator('button[title="Mute"]').waitFor();
      await page.evaluate(()=>{
        const f=window.fixture;f.actions=[];f.toasts=[];
        f.roomEvent({type:'unmute_peer',targetId:'fixture-host'});
        f.roomEvent({type:'mute_peer',targetId:'publisher-01'});
      });
      assert.deepEqual(await page.evaluate(()=>({actions:window.fixture.actions,toasts:window.fixture.toasts})),{actions:[],toasts:[]});
      await page.evaluate(()=>{
        const f=window.fixture;
        f.roomEvent({type:'mute_peer',targetId:'fixture-host'});
        f.roomEvent({type:'mute_peer',targetId:'fixture-host'});
      });
      const stayOff=controls.getByRole('button',{name:'Stay muted after the host lifts mute'});
      await stayOff.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['mic:host-pause'],'one transition should pause without clearing mic intent');
      await page.evaluate(()=>window.fixture.roomEvent({type:'unmute_peer',targetId:'fixture-host'}));
      await controls.locator('button[title="Mute"]').waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['mic:host-pause'],'release must not force local intent on or off');
      await page.evaluate(()=>window.fixture.roomEvent({type:'mute_peer',targetId:'fixture-host'}));
      await stayOff.click();
      await controls.locator('button[title="Muted by host"]').waitFor();
      await page.evaluate(()=>window.fixture.roomEvent({type:'unmute_peer',targetId:'fixture-host'}));
      await controls.locator('button[title="Unmute"]').waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.actions),['mic:host-pause','mic:host-pause','mic:false']);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS host mute / release / Stay off on '+c.name);
    } finally {await context.close()}
  }
}

async function fillCases(browser,url) {
  for(const c of cases) {
    const context=await browser.newContext({viewport:{width:c.width,height:c.height}});
    const page=await context.newPage();
    try {
      await page.goto(url+'?rail=fill');
      await page.locator('[data-tile="local"] video').waitFor();await tick(page);
      for(const selector of ['[data-tile="local"] video','[data-tile="remote"] video']) {
        assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).objectFit),'cover','portrait media must fill rather than pillarbox');
        const box=await page.locator(selector).boundingBox();const tile=await page.locator(selector.split(' ')[0]).boundingBox();
        assert.ok(Math.abs(box.width-tile.width)<3&&Math.abs(box.height-tile.height)<3,'media box fills tile');
      }
      const mounts=await page.evaluate(()=>window.fixture.attachments.length);
      // The quarter-turn control existed only for MoQ canvases (canRotate needed
      // a canvasPath); conference video has none.
      assert.equal(await page.getByRole('button',{name:"Rotate Portrait caller's video clockwise"}).count(),0,'no rotate control on conference video');
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mounts,'checking the tile never rebuilds media');
      // Conference media (docs/adr/005): a remote <video> exists only while that
      // camera is on; camera off shows the avatar and the conference keeps
      // playing audio. Camera on attaches the same stream again.
      for(let interruption=1;interruption<=3;interruption++) {
        await page.evaluate(()=>window.fixture.configure({hasVideo:false}));await tick(page);
        assert.equal(await page.locator('[data-tile="remote"] video').count(),0,'unavailable video reveals avatar');
        await page.evaluate(()=>window.fixture.configure({hasVideo:true}));await tick(page);
        assert.equal(await page.locator('[data-tile="remote"] video').evaluate(el=>el.srcObject===window.fixture.fillStream),true,'available video returns with the same stream');
        assert.deepEqual(await page.evaluate(count=>window.fixture.attachments.slice(count).map(entry=>[entry.peer,entry.attached]),mounts),
          Array.from({length:interruption},()=>[['fill',false],['fill',true]]).flat(),'only the interrupted video detaches and reattaches');
      }
      const remounted=await page.evaluate(()=>window.fixture.attachments.length);
      await page.setViewportSize({width:c.height,height:c.width});await tick(page);
      const resized=await page.locator('[data-tile="remote"] video').boundingBox();const resizedTile=await page.locator('[data-tile="remote"]').boundingBox();
      assert.ok(Math.abs(resized.width-resizedTile.width)<3&&Math.abs(resized.height-resizedTile.height)<3,'viewport rotation stays filled');
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),remounted,'viewport rotation never rebuilds media');
      await evidence(page,'fill-'+c.name);
      console.log('PASS portrait local and remote video cover '+c.name+', camera interruptions reattach the same stream');
    } catch(error){recordFailure('fill-'+c.name,error)}finally{await context.close()}
  }
}

async function countdownCases(browser,url) {
  for (const paid of [false,true]) for (const role of ['host','co-host','participant','moderator']) {
    const c={name:'countdown-'+(paid?'paid-':'free-')+role,width:320,height:700,paid,chosenMedia:true};
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,role,'web','ready',paid?'1800':'300');
    try {
      await page.evaluate(()=>{const now=Date.now();Date.now=()=>now;window.dispatchEvent(new Event('pageshow'));});await tick(page);
      const timer=page.getByRole('timer');
      assert.match(await timer.textContent(), paid ? /Time left (29:[0-5][0-9]|30:00)/ : /Time left [45]:[0-5][0-9]/, 'all roles see the absolute initial server allowance');
      assert.equal(await timer.getAttribute('aria-live'), 'off', 'do not announce every tick');
      const row=page.locator('[data-room-countdown]');
      assert.equal(await row.getAttribute('data-warning'), 'false');
      await assertFullyVisibleCard(row,'countdown remains legible on narrow phone');
      const [stageBounds]=await dimensions(page.locator('[data-stage-participants]'));
      const [dockBounds]=await dimensions(page.locator('[data-room-controls]'));
      assert.ok(stageBounds.bottom<=dockBounds.y,'settled countdown stage must end above dock');
      for(const tile of await dimensions(page.locator('[data-tile]')))assert.ok(tile.bottom<=dockBounds.y,'initial participant tile must not extend behind dock');
      console.log('PASS countdown initial bounds '+role+': '+JSON.stringify({stageBottom:stageBounds.bottom,dockTop:dockBounds.y}));
      await evidence(page,c.name+'-initial');
      const initial=await timer.textContent();
      await page.evaluate(()=>window.fixture.configure({publishers:12}));await tick(page);
      assert.equal(await timer.textContent(),initial,'roster changes do not reset the deadline');
      await page.evaluate(()=>{Date.now=()=>Date.parse(window.fixture.deadline)-30000;window.dispatchEvent(new Event('pageshow'));});await tick(page);
      assert.equal(await row.getAttribute('data-warning'),'true');
      assert.match(await row.textContent(),/Time left 0:30.*Ending in 30 seconds or less/);
      await assertFullyVisibleCard(row,'thirty-second warning is not truncated');
      await evidence(page,c.name+'-30sec');
      await page.setViewportSize({width:700,height:320});await tick(page);
      await assertFullyVisibleCard(row,'warning remains visible in landscape');
      // Simulate suspended timers: only a visibility event, not a timer tick,
      // may catch the display up. No new local budget on resume.
      await page.evaluate(()=>{Date.now=()=>Date.parse(window.fixture.deadline)-7000;Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});await tick(page);
      assert.match(await timer.textContent(),/0:07/);
      // Wait for a mounted conference before exercising the actual end path.
      await page.waitForFunction(()=>window.fixture.conferenceMounted===true);
      const beforeEnds=await page.evaluate(()=>window.fixture.conferenceEnds||0);
      await page.evaluate(()=>{window.fixture.actions.length=0;Date.now=()=>Date.parse(window.fixture.deadline)+1000;window.dispatchEvent(new Event('pageshow'));});await tick(page);
      if (!paid && role==='host') {
        const actions=await page.evaluate(()=>window.fixture.actions);
        assert.ok(actions.includes('camera:false'),'free host camera is stopped before upsell');
        assert.ok(actions.includes('mic:false'),'free host mic is stopped before upsell');
        await page.getByRole('dialog',{name:'Session time limit'}).waitFor();
      } else {
        await page.getByRole('alertdialog',{name:'This Lynk has ended'}).waitFor();
        await page.waitForFunction(()=>window.fixture.conferenceMounted===false);
        assert.equal(await page.evaluate(()=>window.fixture.conferenceEnds||0),beforeEnds+1,'expiry ends the conference media exactly once');
        assert.equal(await page.getByRole('dialog',{name:'Session time limit'}).count(),0,'paid hosts and all guests never see the free host billing paywall');
      }
      const stopped=await page.evaluate(()=>({actions:window.fixture.actions.slice(),ends:window.fixture.conferenceEnds||0}));
      await page.evaluate(()=>{window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'));});await tick(page);
      assert.deepEqual(await page.evaluate(()=>({actions:window.fixture.actions,ends:window.fixture.conferenceEnds||0})),stopped,'expiry callback fires once across repeated resumes');
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
    } finally {await context.close()}
  }
  for(const deadline of ['22','unlimited']) {
    const {page,context}=await createPage(browser,url,{name:'latejoin',width:390,height:844},'participant','web','ready',deadline);
    try {
      if(deadline==='unlimited')assert.equal(await page.getByRole('timer').count(),0,'unlimited server room has no fabricated countdown');
      else {
        assert.match(await page.getByRole('timer').textContent(),/0:2[0-2]/,'late join uses remaining server time, not five minutes');
        assert.equal(await page.locator('[data-room-countdown]').getAttribute('data-warning'),'true');
      }
    } finally {await context.close()}
  }
  console.log('PASS free five-minute/paid 30-minute countdown all roles, initial/late join, 30-second warning, background return, media teardown, free-host upsell and legacy unlimited rooms');
}

async function timeUpCases(browser,url) {
  for(const c of cases) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'host');
    try {
      const insets={...zeroInsets,...c.insets};
      const bounds={left:insets.left,right:c.width-insets.right,top:insets.top,bottom:c.height-insets.bottom};
      // Enter through the real UI store; both buttons exercise production room
      // handlers. Only billing navigation and server end calls are recorded.
      await page.evaluate(()=>window.fixture.expireSession());
      const dialog=page.getByRole('dialog',{name:'Session time limit',exact:true});
      await dialog.waitFor();
      const upgrade=dialog.getByRole('button',{name:'Upgrade plan',exact:true});
      await upgrade.scrollIntoViewIfNeeded();await tick(page);
      assertContained(await dimensions(upgrade),bounds,c.name+' time-limit upgrade');
      await assertReachable(upgrade,c.name+' time-limit upgrade');
      await upgrade.click();
      await page.waitForFunction(()=>window.fixture.routes.includes('/feed/sneaky-lynk/billing'));
      await dialog.waitFor({state:'detached'});
      await page.evaluate(()=>window.fixture.expireSession());await dialog.waitFor();
      const leave=dialog.getByRole('button',{name:'Leave Lynk',exact:true});
      await leave.scrollIntoViewIfNeeded();await tick(page);
      assertContained(await dimensions(leave),bounds,c.name+' time-limit leave');
      await assertReachable(leave,c.name+' time-limit leave');
      await evidence(page,'time-limit-'+c.name);
      await leave.click();
      await page.waitForFunction(()=>window.fixture.actions.includes('endRoom')&&window.fixture.routes.includes('/feed/messages?tab=lynk'));
      assert.deepEqual(errors,[],c.name+' time-limit runtime errors');
      assert.deepEqual(unexpectedRequests,[],c.name+' time-limit must not access live endpoints');
      console.log('PASS time-limit dialog '+c.name+': scroll-safe upgrade and leave actions');
    } catch(error) {await evidence(page,'FAIL-time-limit-'+c.name,error);recordFailure('time-limit-'+c.name,error)} finally {await context.close()}
  }
}

async function rosterNoticeCases(browser,url) {
  for(const c of cases.filter(c=>['narrow-short-phone','landscape-667'].includes(c.name))) {
  for(const state of ['pending','error']) {
    const name='roster-'+state+'-'+c.name;
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','web',state);
    try {
      const notice=page.getByTestId('lynk-roster-pending');
      await notice.waitFor();
      assert.match(await notice.textContent(),state==='error'?/Couldn't load participants/:/Connecting participants/);
      assert.equal(await page.getByText('Just you here — invite someone to join.',{exact:true}).count(),0,'unknown roster must not claim the room is empty');
      assert.equal(await page.locator('[data-stage-card="local"]').count(),1,'local preview stays mounted while roster is unknown');
      await assertWebGeometry(page,c);
      const dock=page.locator('[data-room-controls]');
      const mic=dock.getByTitle('Unmute',{exact:true});
      const camera=dock.getByTitle('Turn camera on',{exact:true});
      const leave=dock.getByRole('button',{name:'Leave Lynk',exact:true});
      await assertReachable(mic,name+' microphone');
      await assertReachable(camera,name+' camera');
      await assertReachable(leave,name+' leave');
      await page.evaluate(()=>{window.fixture.actions.length=0});
      await mic.click();await camera.click();
      await page.waitForFunction(()=>window.fixture.actions.includes('mic:true')&&window.fixture.actions.includes('camera:true'));
      await evidence(page,name);
      // The real hook recovers once a fresh roster arrives, then retains it
      // through a subsequent service error without re-showing the initial notice.
      await page.evaluate(()=>window.fixture.configure({rosterState:'ready'}));
      await notice.waitFor({state:'hidden'});await tick(page);
      const tileCount=await page.locator('[data-tile]').count();
      assert.equal(tileCount,2,'recovery must render the local and roster-identified remote participant');
      const remote=page.locator('[data-tile]').filter({hasText:'Participant 01'});
      assert.equal(await remote.count(),1,'remote tile must retain its roster display identity');
      const mounts=await page.evaluate(()=>window.fixture.attachments.length);
      assert.ok(await page.evaluate(()=>window.fixture.attachments.some(entry=>entry.attached)),'recovery must attach a real remote media stream');
      await page.evaluate(()=>window.fixture.configure({rosterState:'error'}));await tick(page);
      assert.equal(await notice.count(),0,'later failures must not restore initial-loading UI');
      assert.equal(await page.locator('[data-tile]').count(),tileCount,'last good roster must remain visible');
      assert.equal(await remote.count(),1,'later failure must preserve the remote roster display identity');
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mounts,'transient roster errors preserve media mounts');
      await assertWebGeometry(page,c);
      await page.evaluate(()=>window.fixture.configure({rosterState:'ready',publishers:1,listeners:1}));
      await page.locator('[data-listener]').first().waitFor();
      assert.equal(await page.getByText('Just you here — invite someone to join.',{exact:true}).count(),0,'a listener is in the room even without a publishing tile');
      await page.evaluate(()=>window.fixture.configure({listeners:0}));
      await page.getByText('Just you here — invite someone to join.',{exact:true}).waitFor();
      await assertWebGeometry(page,c);
      await leave.click();
      await page.waitForFunction(()=>window.fixture.actions.includes('leaveRoom')&&window.fixture.routes.includes('/feed/messages?tab=lynk'));
      assert.deepEqual(errors,[],name+' runtime errors');
      assert.deepEqual(unexpectedRequests,[],name+' must not access live endpoints');
      console.log('PASS '+name+': reachable camera/mic/leave, recovery and retained roster');
    } catch(error) {await evidence(page,'FAIL-'+name,error);recordFailure(name,error)} finally {await context.close()}
  }
  }
}

async function keyboardCase(browser,url) {
  const c={name:'keyboard-pan',width:390,height:844,insets:{top:0,right:0,bottom:0,left:0}};
  const {page,context,errors}=await createPage(browser,url,c,'host');
  try {
    // A software keyboard can shrink/pan visualViewport without changing CSS
    // dvh or window.innerHeight. Use the real viewport event handlers.
    // initScript supplies the mock before the production effect subscribes.
    await page.addInitScript(()=>{
      const vv=new EventTarget();Object.assign(vv,{height:window.innerHeight,width:window.innerWidth,offsetTop:0,offsetLeft:0,scale:1});
      Object.defineProperty(window,'visualViewport',{configurable:true,value:vv});
      window.setFixtureViewport=patch=>{Object.assign(vv,patch);vv.dispatchEvent(new Event('resize'));vv.dispatchEvent(new Event('scroll'))};
    });
    await page.reload();
    await page.locator('main[data-room-phase="connected"]').waitFor();
    await tick(page);
    await assertActiveCaptureGuard(page);
    const mediaMounts=await page.evaluate(()=>window.fixture.attachments.length);
    await assertWebGeometry(page,c);
    await page.evaluate(()=>window.setFixtureViewport({height:310,offsetTop:70}));await tick(page);
    await assertWebGeometry(page,c,{top:70,height:310});
    await page.getByRole('button',{name:'Chat',exact:true}).click();
    const chat=page.getByRole('dialog',{name:'Chat',exact:true});
    await page.evaluate(()=>window.setFixtureViewport({height:310,offsetTop:70}));await tick(page);
    const targets=page.getByRole('dialog',{name:'Chat',exact:true}).locator('button[aria-label="Close"],button[aria-label="Send message"],input');
    assertContained(await dimensions(targets),{left:0,right:390,top:70,bottom:380},'keyboard chat');
    await assertReachable(targets,'keyboard chat');
    const input=chat.getByRole('textbox',{name:'Message',exact:true});
    await input.fill('Keyboard remains usable');
    await page.keyboard.press('Control+p');
    const recovery=page.getByRole('dialog',{name:'Sneaky Lynk is protected.',exact:true});
    await recovery.waitFor();
    await page.evaluate(()=>window.setFixtureViewport({height:240,offsetTop:70}));await tick(page);
    const returnButton=recovery.getByRole('button',{name:'Return to room',exact:true});
    assert.equal(await returnButton.evaluate(el=>!!el.closest('[inert]')),false,'recovery escapes the open chat inert subtree');
    await page.keyboard.press('Tab');
    assert.equal(await returnButton.evaluate(el=>el===document.activeElement),true,'Tab stays on recovery above the chat focus trap');
    const recoveryScroll=recovery.locator('[data-secure-capture-blackout-scroll]');
    assert.equal(await recoveryScroll.evaluate(el=>el.scrollHeight>el.clientHeight),true,'short keyboard viewport has a real recovery scroll surface');
    await returnButton.scrollIntoViewIfNeeded();
    assertContained(await dimensions(returnButton),{left:0,right:390,top:70,bottom:310},'short keyboard Return');
    await assertReachable(returnButton,'short keyboard Return');
    await returnButton.click();
    await recovery.waitFor({state:'detached'});
    assert.equal(await input.evaluate(el=>el===document.activeElement),true,'Return restores the chat input');
    assert.equal(await input.inputValue(),'Keyboard remains usable','recovery retains the draft');
    await page.evaluate(()=>window.setFixtureViewport({height:310,offsetTop:70}));await tick(page);
    const log=chat.getByRole('log',{name:'Room messages'});
    await log.evaluate(el=>{el.scrollTop=0});await log.focus();await page.keyboard.press('PageDown');await tick(page);
    assert.ok(await log.evaluate(el=>el.scrollTop)>0,'focused message history supports PageDown');
    await chat.getByRole('button',{name:'Send message',exact:true}).click();
    await page.waitForFunction(()=>window.fixture.sent.length===1);
    await chat.getByRole('button',{name:'Close',exact:true}).click();
    await assertWebGeometry(page,c,{top:70,height:310});
    await page.evaluate(()=>window.setFixtureViewport({offsetTop:110}));await tick(page);
    await assertWebGeometry(page,c,{top:110,height:310});
    await page.evaluate(()=>window.setFixtureViewport({height:844,offsetTop:0}));await tick(page);
    await assertWebGeometry(page,c);
    assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mediaMounts,'recovery, chat and keyboard resize/scroll never detach media');
    assert.deepEqual(errors,[]);
    await evidence(page,'web-keyboard-restored');
    console.log('PASS keyboard visualViewport resize, scroll offset, send, close and restore');
  } catch(error) {await evidence(page,'FAIL-keyboard',error);recordFailure('keyboard',error)} finally {await context.close()}
}

async function browserChromeCase(browser,url) {
  // The supplied iPhone Chrome screenshot has much less visible content height
  // than the layout viewport. Exercise the production visualViewport listener,
  // with browser chrome opening/closing independently of window.innerHeight.
  const c={name:'chrome-toolbar',width:393,height:852};
  const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'host');
  try {
    await page.addInitScript(()=>{
      const vv=new EventTarget();Object.assign(vv,{height:640,width:393,offsetTop:0,offsetLeft:0,scale:1});
      Object.defineProperty(window,'visualViewport',{configurable:true,value:vv});
      window.setFixtureViewport=patch=>{Object.assign(vv,patch);vv.dispatchEvent(new Event('resize'));vv.dispatchEvent(new Event('scroll'))};
      Object.defineProperty(navigator,'share',{configurable:true,value:async()=>window.fixture.actions.push('share')});
    });
    await page.reload();await page.locator('main[data-room-phase="connected"]').waitFor();await tick(page);
    const mediaMounts=await page.evaluate(()=>window.fixture.attachments.length);
    for(const height of [640,730,560,640]) {
      await page.evaluate(height=>window.setFixtureViewport({height}),height);await tick(page);
      await assertWebGeometry(page,c,{top:0,height});
      const bounds={left:0,right:c.width,top:0,bottom:height};
      await page.getByRole('button',{name:'Reactions',exact:true}).click();
      const reactions=page.getByRole('button',{name:/^React /});
      assertContained(await dimensions(reactions),bounds,'Chrome toolbar reactions');await assertReachable(reactions,'Chrome toolbar reactions');
      await evidence(page,'web-chrome-toolbar-'+height+'-picker');
      await page.getByRole('button',{name:'React ❤️',exact:true}).click();
      await page.getByRole('button',{name:'Room actions',exact:true}).click();
      const menu=page.getByRole('group',{name:'Room actions',exact:true});
      assertContained(await dimensions(menu.locator('button')),bounds,'Chrome toolbar host actions');await assertReachable(menu.locator('button'),'Chrome toolbar host actions');
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button',{name:'Room actions',exact:true}).click();
    await page.getByRole('group',{name:'Room actions',exact:true}).getByRole('button',{name:'Share invite link',exact:true}).click();
    await page.waitForFunction(()=>window.fixture.actions.includes('share'));
    assert.ok(!await page.evaluate(()=>window.fixture.actions.includes('endRoom')),'sharing must not leave/end the room');
    await page.getByRole('button',{name:'Reactions',exact:true}).click();
    await page.getByRole('button',{name:'Participants',exact:true}).click();
    const participants=page.getByRole('dialog',{name:/In the room/});await participants.waitFor();
    assert.equal(await page.getByRole('group',{name:'Choose a reaction',exact:true}).count(),0,'participants panel closes picker');
    await participants.getByRole('button',{name:'Close',exact:true}).click();
    assert.equal(await page.getByRole('group',{name:'Choose a reaction',exact:true}).count(),0,'closing participants leaves picker closed');
    assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mediaMounts,'browser chrome, menus and panels preserve video ownership');
    assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
    await evidence(page,'web-chrome-toolbar-restored');
    console.log('PASS screenshot-like Chrome visualViewport: 393×852 layout / 560–730px visible, single header row, picker, Share, participants and stable media');
  } catch(error) {await evidence(page,'FAIL-browser-chrome',error);recordFailure('browser-chrome',error)} finally {await context.close()}
}

// Decode budget (07-handoff section 12): only cards the layout marks decoded
// bind their remote stream, so a layout change can attach or detach video.
// What must hold is that live attachments match the decoded cards exactly.
async function assertMediaFollowsDecode(page,label) {
  const {live,decoded}=await page.evaluate(()=>{
    const state=new Map();for(const entry of window.fixture.attachments)state.set(entry.peer,entry.attached);
    const live=[...state].filter(([,on])=>on).map(([peer])=>peer.replace(/^fixture\//,'')).sort();
    const decoded=[...document.querySelectorAll('[data-stage-card][data-video="decoded"]')].filter(card=>card.querySelector('video')?.srcObject).map(card=>card.dataset.stageCard).filter(key=>key!=='local').sort();
    return {live,decoded};
  });
  assert.deepEqual(live,decoded,label+': attached remote video is exactly the decoded cards');
}

async function tileChromeCases(browser,url) {
  // The phone duo stages a floating self thumbnail. Its framing action never
  // paints over that thumbnail or reattaches either participant's video.
  {
    const c={name:'floating-self-controls',width:390,height:844,touch:true};
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'host');
    try {
      await page.evaluate(()=>window.fixture.configure({publishers:2,localPreview:true,cameraEnabled:true}));
      const card=page.locator('[data-stage-card="local"]');
      const media=card.locator('[data-tile="local"] video');
      const more=card.locator('[data-floating-video-controls]');
      await more.waitFor();await media.waitFor();
      assert.equal(await page.locator('[data-stage-mode="duo"]').count(),1);
      assert.equal(await card.locator('[data-tile] button').count(),0,'no expand or framing button on floating video');
      const target=await more.boundingBox(), video=await media.boundingBox();
      assert.ok(target.width>=44&&target.height>=44&&target.x+target.width<=video.x,'video controls are a reachable target beside the thumbnail');
      await assertReachable(more,c.name+' thumbnail controls');
      const mounted=await media.elementHandle();
      const count=await page.evaluate(()=>window.fixture.attachments.length);
      const label=await more.getAttribute('aria-label');
      await more.tap();
      const panel=roomPanel(page,{name:label,exact:true});await panel.waitFor();
      await panel.getByRole('button',{name:/Show .*whole picture/i}).tap();
      assert.equal(await card.locator('[data-tile]').getAttribute('data-video-fit'),'contain');
      await panel.getByRole('button',{name:'Close',exact:true}).tap();
      assert.equal(await more.getAttribute('aria-expanded'),'false');
      assert.equal(await media.evaluate((el,original)=>el===original,mounted),true,'framing never remounts the thumbnail');
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),count,'framing never detaches a stream');
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS floating phone self-view: camera picture clear, framing action beside it, controls intact, no media reattachment');
    } catch(error){recordFailure(c.name,error)} finally {await context.close()}
  }
  // Full-bleed tiles: the picture is the whole card, controls wait for hover,
  // keyboard focus or (with no hover to rely on) the touch affordance.
  const style=locator=>locator.evaluate(el=>{const s=getComputedStyle(el);return {opacity:Number(s.opacity),pointerEvents:s.pointerEvents,display:s.display}});
  {
    const c={name:'compact-docked-controls',width:1050,height:375};
    const {page,context}=await createPage(browser,url,c,'host');
    try {
      await page.evaluate(()=>window.fixture.configure({publishers:7,hasVideo:true}));await tick(page);
      const mounts=await page.evaluate(()=>window.fixture.attachments.length);
      const chat=page.getByRole('button',{name:'Chat',exact:true});
      const guest=page.locator('[data-tile="publisher-01"]');
      const more=guest.getByRole('button',{name:'Video controls for Participant 01'});
      const panel=roomPanel(page,{name:'Video controls for Participant 01'});
      await chat.click();await more.click();await panel.waitFor();
      assert.equal(await page.getByRole('complementary').count(),1);
      await chat.click();
      await roomPanel(page,{name:'Chat',exact:true}).getByRole('textbox').fill('Still here');
      assert.equal(await panel.count(),0);
      await more.focus();await page.keyboard.press('Enter');
      await panel.getByRole('button',{name:'Pin Participant 01',exact:true}).focus();
      await page.keyboard.press('Enter');await tick(page);
      assert.equal(await page.locator('[data-stage-view]').evaluate(el=>el===document.activeElement||el.contains(document.activeElement)),true,'keyboard focus returns to the stage');
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mounts);
      console.log('PASS docked video controls exchange places with chat and return keyboard focus to the gallery');
    } catch(error){recordFailure(c.name,error)} finally {await context.close()}
  }
  for(const publishers of [2,7]) {
    const c={name:'tile-controls-landscape-'+publishers,width:667,height:375,touch:true};
    const {page,context}=await createPage(browser,url,c,'host');
    try {
      await page.evaluate(publishers=>window.fixture.configure({publishers,hasVideo:true}),publishers);await tick(page);
      const tile=page.locator('[data-tile="publisher-01"]');
      const trigger=tile.getByRole('button',{name:'Video controls for Participant 01'});
      const mediaMounts=await page.evaluate(()=>window.fixture.attachments.length);
      await trigger.tap();
      const panel=page.getByRole('dialog',{name:'Video controls for Participant 01'});
      const controls=await panel.count()?panel:tile;
      const fit=controls.getByRole('button',{name:/Show Participant 01's whole picture/});
      await assertReachable(fit,c.name+' fit');await fit.tap();
      assert.equal(await tile.getAttribute('data-video-fit'),'contain');
      // Conference video has no rotate control (it needed a MoQ canvas).
      assert.equal(await controls.getByRole('button',{name:/Rotate Participant 01/}).count(),0,c.name+': no rotate control');
      if(await panel.count())await panel.getByRole('button',{name:'Close'}).tap();
      else await trigger.tap();
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mediaMounts);
      assert.equal(await trigger.getAttribute('aria-expanded'),'false');
      console.log('PASS short landscape, '+publishers+' participants: open and fit the guest video, then return to the same tile');
    } catch(error){recordFailure(c.name,error)} finally {await context.close()}
  }
  // WS-2 (03-system): phone tiles are square or portrait, too short for
  // in-tile controls, so a phone shows them in the compact panel (checked by
  // the touch-phone case below and the short-landscape cases above). In-tile
  // touch reveal is checked on a touch tablet, whose tiles still hold them.
  for(const c of [{name:'tile-chrome-pointer',width:1024,height:768},{name:'tile-chrome-touch',width:768,height:1024,touch:true}]) {
    const {page,context,errors}=await createPage(browser,url,c,'host');
    try {
      await page.evaluate(()=>window.fixture.configure({publishers:5,listeners:0,raisedHands:1}));await tick(page);
      assert.equal(await page.evaluate(()=>matchMedia('(hover:none)').matches),!!c.touch,c.name+': fixture device hover capability');
      for(const key of ['local','publisher-01','publisher-04']) {
        const [card]=await dimensions(page.locator('[data-stage-card="'+key+'"]'));
        const [tile]=await dimensions(page.locator('[data-stage-card="'+key+'"] [data-tile]'));
        for(const side of ['x','y','width','height'])assert.ok(Math.abs(card[side]-tile[side])<=0.5,c.name+' '+key+': the tile fills its card ('+side+' '+tile[side]+' vs '+card[side]+')');
      }
      const [guestTile]=await dimensions(page.locator('[data-tile="publisher-01"]'));
      const [guestVideo]=await dimensions(page.locator('[data-tile="publisher-01"] video'));
      // The tile's own 1px border is the only thing between video and card edge.
      assert.ok(guestTile.width-guestVideo.width<=2&&guestTile.height-guestVideo.height<=2,c.name+': guest video fills the tile');

      const raised=page.getByRole('img',{name:'Participant 01 raised their hand',exact:true});
      assert.equal(await raised.count(),1,c.name+': a raised hand shows on that guest tile');
      assert.equal(await page.locator('[data-tile="publisher-01"]').getByRole('img',{name:'Participant 01 raised their hand',exact:true}).count(),1);
      assert.equal(await page.getByRole('img',{name:/ raised their hand$/}).count(),1,c.name+': nobody else is shown with a raised hand');
      assert.equal(await page.getByRole('img',{name:/^Participant .* is muted$/}).count(),0,c.name+': remote mute is never inferred');
      await page.evaluate(()=>window.fixture.configure({raisedHands:0}));await tick(page);
      assert.equal(await page.getByRole('img',{name:/ raised their hand$/}).count(),0,c.name+': a lowered hand clears the indicator');

      const guest=page.locator('[data-tile="publisher-02"]');
      const controls=[guest.getByRole('button',{name:'Pin Participant 02',exact:true}),guest.getByRole('button',{name:"Show Participant 02's whole picture",exact:true})];
      const affordance=guest.getByRole('button',{name:'Video controls for Participant 02',exact:true});
      for(const control of controls)assert.equal((await style(control)).opacity,0,c.name+': tile controls stay off the picture at rest');
      if(c.touch) {
        for(const control of controls)assert.equal((await style(control)).pointerEvents,'none',c.name+': an unseen control cannot take a tap');
        const [hit]=await dimensions(affordance),[mark]=await dimensions(affordance.locator('span'));
        assert.ok(hit.width>=44&&hit.height>=44,c.name+': affordance hit target is at least 44px');
        assert.ok(mark.width<=32&&mark.height<=32,c.name+': affordance draws no larger than 32px');
        await assertReachable(affordance,c.name+' affordance');
        await affordance.tap();await tick(page);
        assert.equal(await affordance.getAttribute('aria-expanded'),'true');
      } else {
        assert.equal(await affordance.count(),0,c.name+': hover devices need no extra affordance');
        await controls[0].focus();await tick(page);
        for(const control of controls)assert.equal((await style(control)).opacity,1,c.name+': keyboard focus inside the tile reveals its controls');
        await controls[0].evaluate(el=>el.blur());await tick(page);
        assert.equal((await style(controls[0])).opacity,0);
        await guest.hover();await tick(page);
      }
      const rects=[];
      for(const control of controls) {
        const shown=await style(control);
        assert.equal(shown.opacity,1,c.name+': revealed controls are visible');
        assert.equal(shown.pointerEvents,'auto',c.name+': revealed controls take input');
        const [rect]=await dimensions(control);rects.push(rect);
        assert.ok(rect.width>=44&&rect.height>=44,c.name+': '+rect.label+' is at least 44px');
        await assertReachable(control,c.name+' '+rect.label);
      }
      const [guestBox]=await dimensions(guest);
      assertContained(rects,{left:guestBox.x,right:guestBox.right,top:guestBox.y,bottom:guestBox.bottom},c.name+' revealed controls stay inside the tile');
      assertNoOverlap(rects,c.name+' revealed controls');
      if(c.touch) {
        await affordance.tap();await tick(page);
        assert.equal(await affordance.getAttribute('aria-expanded'),'false');
        assert.equal((await style(controls[0])).opacity,0,c.name+': the affordance hides the controls again');
        await affordance.tap();await tick(page);
        await controls[0].tap();await tick(page);
      } else await controls[0].click();
      await tick(page);
      const unpin=page.getByRole('button',{name:'Unpin Participant 02',exact:true});
      assert.equal(await page.locator('[data-stage-card="publisher-02"][data-pinned="true"]').count(),1,c.name+': the overlay control pins its tile');
      await page.mouse.move(0,0);await page.evaluate(()=>document.activeElement?.blur?.());
      if(c.touch){await page.getByRole('button',{name:'Video controls for Participant 02',exact:true}).tap();}
      await tick(page);
      assert.equal((await style(unpin)).opacity,1,c.name+': a pin stays labelled without hover');
      assert.match(await unpin.textContent(),/Pinned for you/);
      assert.deepEqual(errors,[]);
      await evidence(page,'web-'+c.name);
      console.log('PASS '+c.name+': full-bleed tiles, raised-hand indicator, '+(c.touch?'touch affordance':'hover and keyboard')+' reveal 44px controls');
    } catch(error) {await evidence(page,'FAIL-'+c.name,error);recordFailure(c.name,error)} finally {await context.close()}
  }
  {
    // A short landscape phone stage in Grid gives tiles under 120 pt, the
    // size at which tile controls move off the picture into a panel.
    const c={name:'tile-chrome-touch-phone',width:667,height:375,touch:true};
    const {page,context,errors}=await createPage(browser,url,c,'host');
    try {
      await page.evaluate(()=>window.fixture.configure({publishers:12,listeners:0,raisedHands:0}));await tick(page);
      await page.getByRole('button',{name:/^View: /}).click();await page.getByRole('menuitemradio',{name:'Grid'}).click();await tick(page);
      const guest=page.locator('[data-tile="publisher-02"]');
      const affordance=guest.getByRole('button',{name:'Video controls for Participant 02',exact:true});
      assert.equal(await guest.getByRole('button',{name:'Pin Participant 02',exact:true}).count(),0,c.name+': a short phone tile draws no controls on the picture');
      await assertReachable(affordance,c.name+' affordance');
      await affordance.tap();await tick(page);
      const panel=page.getByRole('dialog',{name:'Video controls for Participant 02'});
      assert.equal(await panel.count(),1,c.name+': the affordance opens the controls panel');
      for(const name of ['Pin Participant 02',"Show Participant 02's whole picture"]) {
        const control=panel.getByRole('button',{name,exact:true});
        const [rect]=await dimensions(control);
        assert.ok(rect.width>=44&&rect.height>=44,c.name+': '+name+' is at least 44px');
        await assertReachable(control,c.name+' '+name);
      }
      await panel.getByRole('button',{name:'Pin Participant 02',exact:true}).tap();await tick(page);
      assert.equal(await page.locator('[data-stage-card="publisher-02"][data-pinned="true"]').count(),1,c.name+': the panel control pins its tile');
      assert.deepEqual(errors,[]);
      console.log('PASS '+c.name+': short phone tiles keep the picture clear; the affordance opens 44px controls in a panel');
    } catch(error) {await evidence(page,'FAIL-'+c.name,error);recordFailure(c.name,error)} finally {await context.close()}
  }
}

// Compact cards present the same actions in a room panel.
async function groupTileAction(page,card,name) {
  const inline=card.getByRole('button',{name,exact:true});
  if(await inline.count())return inline;
  await card.getByRole('button',{name:/^Video controls for /}).click();
  return roomPanel(page,{name:/^Video controls for /}).getByRole('button',{name,exact:true});
}

async function hostsRailCases(browser,url) {
  for(const c of [{name:'phone',width:390,height:760,touch:true}, {name:'desktop',width:1440,height:900}]) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant');
    try {
      await page.evaluate(mobile=>window.fixture.configure({
        publishers:mobile?5:4, hostPeer:'publisher-01', peerRoles:mobile?{'publisher-02':'co-host'}:{},
        localPreview:true, proofMedia:true,
      }),!!c.touch);
      await page.getByRole('button',{name:/^View: /}).click();
      await page.getByRole('menuitemradio',{name:'Hosts',exact:true}).click();
      await tick(page);
      const card=key=>page.locator('[data-stage-card="'+key+'"]');
      const guests=[card(c.touch?'publisher-03':'publisher-02'),card(c.touch?'publisher-04':'publisher-03'),card('local')];
      const hosts=c.touch?[card('publisher-01'),card('publisher-02')]:[card('publisher-01')];
      if(!c.touch) {
        await guests[0].hover();
        await guests[0].getByRole('button',{name:'Pin Participant 02',exact:true}).click();
        await page.mouse.move(0,0);
        await page.evaluate(()=>document.activeElement?.blur?.());
      }
      await tick(page);
      // Chromium may ask for a gesture the first time it paints synthetic video.
      // Resume the mocked host video so the proof shows the stage, not that prompt.
      const playHost=hosts[0].getByRole('button',{name:'Show my video',exact:true});
      if(await playHost.isVisible()) {await playHost.click();await tick(page);}
      await page.mouse.move(0,0);
      await evidence(page,'hosts-rail-'+c.name);
      const [hostBoxes,guestBoxes]=await Promise.all([
        Promise.all(hosts.map(x=>x.boundingBox())),Promise.all(guests.map(x=>x.boundingBox())),
      ]);
      assert.ok([...hostBoxes,...guestBoxes].every(Boolean),'all hosts and guests have a tile');
      const left=boxes=>Math.min(...boxes.map(b=>b.x));
      const right=boxes=>Math.max(...boxes.map(b=>b.x+b.width));
      const bottom=boxes=>Math.max(...boxes.map(b=>b.y+b.height));
      const top=boxes=>Math.min(...boxes.map(b=>b.y));
      assert.ok(left(guestBoxes)>=left(hostBoxes)-1&&right(guestBoxes)<=right(hostBoxes)+1,'guest strip must not extend past the host stage');
      assert.ok(top(guestBoxes)-bottom(hostBoxes)>=7&&top(guestBoxes)-bottom(hostBoxes)<=9,'guest strip must sit one gap below the hosts');
      assert.ok(guestBoxes.every(b=>b.width===guestBoxes[0].width&&b.height===guestBoxes[0].height&&b.y===guestBoxes[0].y),'equal guest thumbnails share a row');
      const row=[...guestBoxes].sort((a,b)=>a.x-b.x);
      for(let i=1;i<row.length;i++) assert.equal(Math.round(row[i].x-row[i-1].x-row[i-1].width),8,'thumbnail gaps are equal');
      if(c.touch) {
        const more=guests[0].getByRole('button',{name:/^Video controls for /});
        const hit=await more.boundingBox(),mark=await more.locator('span').boundingBox();
        assert.ok(hit.width>=44&&hit.height>=44,'thumb target remains 44px');
        assert.ok(mark.width<=26&&mark.height<=26,'guest ellipsis has a compact surface');
        await more.tap();await tick(page);
        assert.equal(await more.getAttribute('aria-expanded'),'true');
      } else {
        const unpin=guests[0].getByRole('button',{name:'Unpin Participant 02',exact:true});
        const hit=await unpin.boundingBox();
        assert.ok(hit.width===44&&hit.height===44,'pinned guest has a compact 44px hit target, not a large text badge');
        assert.equal(await unpin.getAttribute('aria-pressed'),'true');
        // The accent resolves from the token variable through generated CSS.
        assert.equal(await unpin.evaluate(el=>getComputedStyle(el).color),'rgb(55, 158, 216)','pinned mark uses color.cyan');
        await unpin.click();
        assert.equal(await guests[0].getAttribute('data-pinned'),null,'compact pin still unpins');
      }
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS Hosts guest rail on '+c.name);
    } finally {await context.close();}
  }
}

async function groupStageCase(browser,url) {
  for(const viewport of cases) {
  const c={...viewport,name:'large-room-'+viewport.name,touch:viewport.name==='notched-phone'};
  const {page,context,errors}=await createPage(browser,url,c,'host');
  try {
    // 30 people, two of them hosts: the local host and Participant 01.
    await page.evaluate(()=>window.fixture.configure({publishers:30,listeners:0,hostPeer:'publisher-01'}));await tick(page);
    assert.equal(await page.locator('[data-tile]').count(),30,'every publisher has one card');
    await assertWebGeometry(page,c);
    assert.equal(await page.locator('[data-room-listeners]').count(),0,'all 30 guests are publishers in stage fixture');
    await assertNoVerticalScroll(page,c,c.name);
    const stage=page.locator('[data-stage-view]');
    const viewButton=page.getByRole('button',{name:/^View: /});
    const chooseView=async label=>{
      await viewButton.click();
      assert.equal(await viewButton.getAttribute('aria-expanded'),'true',c.name+': the View menu reports it is open');
      assert.deepEqual(await page.getByRole('menuitemradio').allTextContents(),['Hosts','Speaker','Grid'],c.name+': the menu offers the three views');
      await page.getByRole('menuitemradio',{name:label,exact:true}).click();await tick(page);
      assert.equal(await viewButton.getAttribute('aria-label')||await viewButton.textContent(),'View: '+label);
    };
    const onPage=key=>page.locator('[data-stage-card="'+key+'"][data-on-page="true"]').count().then(n=>n===1);
    await evidence(page,'web-'+c.name+'-initial');

    // Hosts view: the two hosts share one row, side by side and equal.
    await chooseView('Hosts');
    assert.equal(await stage.getAttribute('data-stage-view'),'stage');
    // A stage too short for a host row and 44 pt guests lays out as Grid.
    const hostsFallback=await stage.getAttribute('data-stage-mode')==='grid';
    if(hostsFallback) {
      assert.ok(c.height<=500,c.name+': only a short stage falls back from the Hosts view');
      assert.equal(await onPage('local'),true,c.name+': the host leads page 1');
    } else {
    const [localHost]=await dimensions(page.locator('[data-stage-card="local"]'));
    const [remoteHost]=await dimensions(page.locator('[data-stage-card="publisher-01"]'));
    assert.ok(Math.abs(localHost.y-remoteHost.y)<=1,c.name+': both hosts sit in one row');
    assert.ok(Math.abs(localHost.width-remoteHost.width)<=1&&Math.abs(localHost.height-remoteHost.height)<=1,c.name+': the two hosts are the same size');
    assert.ok(localHost.right<=remoteHost.x+1||remoteHost.right<=localHost.x+1,c.name+': the hosts are side by side, not stacked');
    await assertFullyVisibleCard(page.locator('[data-stage-card="local"]'),c.name+' host');
    await assertFullyVisibleCard(page.locator('[data-stage-card="publisher-01"]'),c.name+' co-host');
    const hostsBand=page.locator('[data-stage-page-band] [aria-live="polite"]');
    if(await hostsBand.count())assert.match(await hostsBand.textContent(),/^Guests 1 to \d+ of 28$/,c.name+': the Hosts view pages guests');
    }
    if(c.touch&&!hostsFallback) {
      // Physical touch input through Chromium, not manually dispatched pointer
      // events. The browser used to cancel the gesture instead of paging.
      const host=page.locator('[data-stage-card="local"]');
      const stationary=await host.boundingBox();
      const box=await stage.boundingBox();
      const guest=await page.locator('[data-stage-card][data-on-page="true"]:not([data-stage-card="local"]):not([data-stage-card="publisher-01"])').first().boundingBox();
      assert.ok(stationary&&box&&guest,'mobile host and guest tiles render');
      const y=Math.round(guest.y+guest.height/2);
      const cdp=await context.newCDPSession(page);
      try {
        const drag=async forward=>{
          const start=Math.round(forward?box.x+box.width-20:box.x+20);
          const end=Math.round(forward?box.x+20:box.x+box.width-20);
          await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start,y}]});
          for(let step=1;step<=8;step++) {
            await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:Math.round(start+(end-start)*step/8),y}]});
          }
          await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await page.waitForFunction(pageIndex=>document.querySelector('[data-stage-view]')?.getAttribute('data-stage-page')===pageIndex,forward?'1':'0');
          assert.deepEqual(await host.boundingBox(),stationary,'host remains stationary while guests page');
        };
        await drag(true);
        await drag(false);
      } finally {await cdp.detach();}
    }
    await assertMediaFollowsDecode(page,c.name+' Hosts view');
    await evidence(page,'web-'+c.name+'-hosts');

    // Grid: pages with "People 1 to n of 30", buttons, keys and inert pages.
    await chooseView('Grid');
    assert.equal(await stage.getAttribute('data-stage-view'),'grid');
    const pageCount=Number(await stage.getAttribute('data-stage-pages'));
    assert.ok(pageCount>1,c.name+': 30 people page in Grid');
    const band=page.locator('[data-stage-page-band] [aria-live="polite"]');
    assert.equal(await band.getAttribute('aria-atomic'),'true');
    assert.match(await band.textContent(),/^People 1 to \d+ of 30$/,c.name+': page text');
    const previous=page.getByRole('button',{name:'Previous page',exact:true}),next=page.getByRole('button',{name:'Next page',exact:true});
    assert.equal(await previous.isDisabled(),true,c.name+': previous is disabled on page 1, never hidden');
    assert.equal(Number((await previous.evaluate(el=>getComputedStyle(el).opacity))),0.3,c.name+': a disabled page button is dimmed to 30%');
    for(const button of [previous,next]) {const [rect]=await dimensions(button);assert.ok(rect.width>=44&&rect.height>=44,c.name+': page buttons are 44px');}
    const offPageCard=page.locator('[data-stage-card][data-on-page="false"]').first();
    assert.equal(await offPageCard.getAttribute('inert'),'',c.name+': cards on other pages are inert');
    assert.equal(await offPageCard.getAttribute('data-video'),'avatar',c.name+': cards on other pages are outside the decode list');
    await assertMediaFollowsDecode(page,c.name+' Grid page 1');
    const cards=new Map();for(const key of await page.locator('[data-stage-card]').evaluateAll(els=>els.map(el=>el.dataset.stageCard)))cards.set(key,await page.locator('[data-stage-card="'+key+'"]').elementHandle());
    await next.click();await tick(page);
    assert.equal(await stage.getAttribute('data-stage-page'),'1',c.name+': next page advances');
    assert.match(await band.textContent(),/^People \d+ to \d+ of 30$/);
    await assertMediaFollowsDecode(page,c.name+' Grid page 2');
    await stage.focus();await page.keyboard.press('Home');await tick(page);
    assert.equal(await stage.getAttribute('data-stage-page'),'0',c.name+': Home returns to page 1');
    await page.keyboard.press('End');await tick(page);
    assert.equal(await stage.getAttribute('data-stage-page'),String(pageCount-1),c.name+': End reaches the last page');
    assert.equal(await next.isDisabled(),true,c.name+': next is disabled on the last page');
    for(const [key,handle] of cards)assert.equal(await handle.evaluate(el=>el.isConnected),true,key+': paging never remounts a card');

    // The last participant is reachable, and a pin brings them to page 1.
    const lastCard=page.locator('[data-stage-card="publisher-29"]');
    for(let turn=0;turn<pageCount&&!(await onPage('publisher-29'));turn++){await page.keyboard.press('ArrowLeft');await tick(page);}
    assert.equal(await onPage('publisher-29'),true,c.name+': the last participant is on some page');
    await assertFullyVisibleCard(lastCard,c.name+' last participant');
    await evidence(page,'web-'+c.name+'-last-participant');
    const pin=await groupTileAction(page,lastCard,'Pin Participant 29');
    await assertReachable(pin,c.name+' pin last participant');await pin.click();await tick(page);
    const videoPanel=roomPanel(page,{name:/^Video controls for /});
    if(await videoPanel.count())await videoPanel.getByRole('button',{name:'Close',exact:true}).click();
    assert.equal(await page.locator('[data-stage-card="publisher-29"][data-pinned="true"]').count(),1,c.name+': the pin is recorded on the card');
    await stage.focus();await page.keyboard.press('Home');await tick(page);
    assert.equal(await onPage('publisher-29'),true,c.name+': a pinned person comes to page 1');
    await assertFullyVisibleCard(lastCard,c.name+' pinned participant');
    await (await groupTileAction(page,lastCard,'Unpin Participant 29')).click();await tick(page);
    if(await videoPanel.count())await videoPanel.getByRole('button',{name:'Close',exact:true}).click();
    assert.equal(await page.locator('[data-stage-card][data-pinned="true"]').count(),0,c.name+': unpin clears the pin');

    // Leave from the last page down to two people: no stranded empty pages.
    await stage.focus();await page.keyboard.press('End');await tick(page);
    await page.evaluate(()=>window.fixture.configure({publishers:29}));await tick(page);
    assert.equal(await page.locator('[data-tile]').count(),29,'departed publisher is removed');
    await page.evaluate(()=>window.fixture.configure({publishers:2,listeners:0,hostPeer:null}));await tick(page);
    assert.equal(await stage.getAttribute('data-stage-mode'),'duo',c.name+': two people are a Duo');
    assert.equal(await page.locator('[data-stage-page-band]').count(),0,c.name+': no page band for two people');
    await assertMediaFollowsDecode(page,c.name+' duo');
    await page.evaluate(()=>window.fixture.configure({publishers:30,listeners:0}));await tick(page);
    assert.equal(await page.locator('[data-tile]').count(),30,'new participants join without duplicates');
    await showRoomTop(page);
    await assertWebGeometry(page,c,{top:0,height:c.height},false);
    assert.deepEqual(errors,[]);
    await evidence(page,'web-'+c.name);
    console.log('PASS 30-person rendered stage '+c.name+': View menu, two hosts side by side, Grid pages "People 1 to n of 30", page buttons and keys, inert off-page cards, media follows the decode list, pin to page 1, leave to Duo, rejoin');
  } catch(error) {await evidence(page,'FAIL-'+c.name,error);recordFailure(c.name,error)} finally {await context.close()}
  }
}

// A host and six guests through one whole session, once from each seat. The
// room, stage, panels, dialogs and dock are the production components; the
// roster, chat rows and recorded server calls are the fixture's. Not a live
// call: no backend, no media and no second browser is involved.
const partyViewports=[
  {name:'desktop',width:1440,height:900},{name:'tablet-landscape',width:1024,height:768},{name:'tablet-portrait',width:768,height:1024},
  {name:'phone',width:390,height:844},{name:'small-phone',width:320,height:568},
  {name:'phone-landscape',width:844,height:390},{name:'phone-landscape-667',width:667,height:375},
  {name:'small-phone-landscape',width:568,height:320},
];
const readPartyStage=page=>page.evaluate(()=>{
  const stage=document.querySelector('[data-stage-view]'),box=stage.getBoundingClientRect();
  const pager=label=>document.querySelector('[data-room-stage] button[aria-label="'+label+'"]');
  return {view:stage.dataset.stageView,mode:stage.dataset.stageMode,page:Number(stage.dataset.stagePage),pages:Number(stage.dataset.stagePages),
    box:{left:box.left,right:box.right,top:box.top,bottom:box.bottom},previous:pager('Previous page')?.disabled,next:pager('Next page')?.disabled,
    band:document.querySelector('[data-stage-page-band] [aria-live="polite"]')?.textContent||null,
    cards:[...document.querySelectorAll('[data-stage-card]')].map(card=>{
      const r=card.getBoundingClientRect(),name=card.querySelector('[data-tile] span[title]')?.textContent||'';
      return {key:card.dataset.stageCard,name,label:name||card.dataset.stageCard,onPage:card.dataset.onPage==='true',inert:card.inert,role:card.getAttribute('role'),spoken:card.getAttribute('aria-label')||'',
        named:!!name&&card.querySelector('[data-tile] span[title]').title===name&&(card.dataset.stageCard==='local'||!!card.querySelector('button[aria-label="Pin '+name+'"],button[aria-label="Unpin '+name+'"],button[aria-label="Video controls for '+name+'"]')),
        x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};
    })};
});
async function turnGuestPage(page,label,target) {
  await page.locator('[data-room-stage]').getByRole('button',{name:label,exact:true}).click();
  await page.waitForFunction(target=>document.querySelector('[data-stage-view]').dataset.stagePage===String(target),target);
}
// Room content may still scroll for extras such as a listener row; resetting it
// keeps every check on the room's opening composition. The frames let the
// scroll event land first: it closes the room-actions menu.
const showRoomTop=async page=>{await page.locator('[data-room-content]').evaluate(el=>{el.scrollTop=0});await tick(page)};
// A landscape phone fits the whole room: header, stage and dock, no vertical scroll.
async function assertNoVerticalScroll(page,c,context) {
  if(!(c.width>c.height&&c.height<=500))return;
  const scroll=await page.evaluate(()=>{const content=document.querySelector('[data-room-content]'),page=document.scrollingElement;
    return {content:content.scrollHeight-content.clientHeight,page:page.scrollHeight-innerHeight};});
  assert.ok(scroll.content<=1,context+': the room content fits '+c.width+'x'+c.height+' without scrolling, overflow '+scroll.content+'px');
  assert.ok(scroll.page<=1,context+': the page does not scroll at '+c.width+'x'+c.height+', overflow '+scroll.page+'px');
}
// people[0] is the host. Checks the stage holds exactly these people in the
// Hosts view (layout module): the host in the host row on every page, the
// guests in pages that reach everyone once, and the dock clear of them.
async function assertPartyStage(page,c,context,people) {
  const inside=(r,b)=>r.x>=b.left-1&&r.right<=b.right+1&&r.y>=b.top-1&&r.bottom<=b.bottom+1;
  const apart=(r,b)=>Math.min(r.right,b.right)-Math.max(r.x,b.left)<=1||Math.min(r.bottom,b.bottom)-Math.max(r.y,b.top)<=1;
  const guests=people.slice(1).map(person=>person.key).sort();
  // A roster that never settles is reported by the comparison below, with the tiles it left.
  await page.waitForFunction(count=>document.querySelectorAll('[data-tile]').length===count,people.length).catch(()=>{});await tick(page);
  let stage=await readPartyStage(page);
  if(stage.view!=='stage') {
    await page.getByRole('button',{name:/^View: /}).click();
    await page.getByRole('menuitemradio',{name:'Hosts',exact:true}).click();await tick(page);
  }
  if(stage.page!==0&&stage.pages>1){await page.locator('[data-stage-view]').focus();await page.keyboard.press('Home');await tick(page);}
  stage=await readPartyStage(page);
  assert.equal(stage.view,'stage',context+': the Hosts view is on');
  assert.deepEqual(stage.cards.map(card=>card.key).sort(),people.map(person=>person.key).sort(),context+': one tile per person, none stale and none duplicated');
  for(const person of people) {
    const card=stage.cards.find(card=>card.key===person.key);
    assert.equal(card.name,person.name,context+': the tile for '+person.key+' carries that person’s name');
    assert.ok(card.named,context+': '+person.name+' is named on the tile and on its controls');
    assert.equal(card.role,'group',context+': the tile for '+person.name+' is a named group');
    assert.ok(card.spoken.startsWith(person.name),context+': the tile announces '+person.name+', got "'+card.spoken+'"');
    assert.equal(card.spoken.endsWith(', host'),person===people[0],context+': only the host tile announces the host role, got "'+card.spoken+'"');
  }
  const pages=Math.max(1,stage.pages),forward=[];
  const shownOn=async index=>{
    stage=await readPartyStage(page);
    // A stage too short for a host row and 44 pt guests falls back to Grid,
    // where the host leads page 1 only.
    const grid=stage.mode==='grid';
    const host=stage.cards.find(card=>card.key===people[0].key);
    const shown=stage.cards.filter(card=>card.onPage&&card.key!==people[0].key);
    if(!grid||index===0)assert.ok(host.onPage&&inside(host,stage.box),context+': the host is on stage on page '+(index+1));
    for(const card of shown) {
      assert.ok(inside(card,stage.box),context+': '+card.name+' is inside the stage on page '+(index+1));
      assert.equal(card.inert,false,context+': '+card.name+' is reachable on its own page');
      assert.ok(card.width>=44&&card.height>=44,context+': '+card.name+' holds a 44px control, got '+card.width+'x'+card.height);
    }
    for(const card of stage.cards.filter(card=>!card.onPage))assert.equal(card.inert,true,context+': '+card.name+' is inert while off the page');
    assertNoOverlap(host.onPage?[host,...shown]:shown,context+' page '+(index+1));
    if(pages>1) {
      assert.deepEqual([stage.previous,stage.next],[index===0,index===pages-1],context+': page controls on page '+(index+1));
      assert.match(stage.band,grid?new RegExp('^People \\d+ to \\d+ of '+people.length+'$'):new RegExp('^Guests \\d+ to \\d+ of '+guests.length+'$'),context+': page text on page '+(index+1)+', got '+stage.band);
    } else assert.deepEqual([stage.previous,stage.next],[undefined,undefined],context+': a single page offers no page control');
    return shown.map(card=>card.key).sort();
  };
  for(let index=0;index<pages;index++) {
    if(index)await turnGuestPage(page,'Next page',index);
    forward.push(await shownOn(index));
  }
  assert.deepEqual(forward.flat().sort(),guests,context+': paging forward reaches every guest exactly once');
  for(let index=pages-2;index>=0;index--) {
    await turnGuestPage(page,'Previous page',index);
    assert.deepEqual(await shownOn(index),forward[index],context+': paging back shows the same guests on page '+(index+1));
  }
  await showRoomTop(page);
  await assertNoVerticalScroll(page,c,context);
  await assertWebGeometry(page,c);
  const controls=await dimensions(page.locator('main[data-room-phase] > footer button:visible'));
  const [content]=await dimensions(page.locator('[data-room-content]'));
  // Only the part of a tile the scrolling content actually shows can cover a control.
  const drawn=(await readPartyStage(page)).cards.map(card=>({...card,x:Math.max(card.x,content.x),y:Math.max(card.y,content.y),right:Math.min(card.right,content.right),bottom:Math.min(card.bottom,content.bottom)}));
  for(const card of drawn.filter(card=>card.right>card.x&&card.bottom>card.y))for(const control of controls) {
    assert.ok(apart(card,{left:control.x,right:control.right,top:control.y,bottom:control.bottom}),context+': '+card.name+' covers the '+control.label+' control');
  }
}

async function partyOfSevenCases(browser,url) {
  const viewer={key:'local',id:'fixture-host',name:'Local Host'};
  const others=[1,2,3,4,5,6].map(index=>({key:'publisher-0'+index,id:'publisher-0'+index,name:'Participant 0'+index}));
  for(const viewport of partyViewports)for(const seat of ['host','guest']) {
    const c={...viewport,name:'party-'+viewport.name},name=c.name+'-'+seat,phone=c.width<640;
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,seat==='host'?'host':'participant');
    try {
      // From the host seat the viewer hosts; from a guest seat Participant 01 does.
      const people=seat==='host'?[viewer,...others]:[others[0],viewer,...others.slice(1)];
      const without=id=>people.filter(person=>person.id!==id);
      const configure=patch=>page.evaluate(patch=>window.fixture.configure(patch),patch);
      const recorded=prefix=>page.evaluate(prefix=>window.fixture.actions.filter(entry=>entry.startsWith(prefix)),prefix);
      const routes=()=>page.evaluate(()=>window.fixture.routes);
      const dock=page.locator('[data-room-controls]');
      const counter=page.locator('[data-room-header]').getByRole('button',{name:'Participants',exact:true});
      const headcount=async expected=>{
        assert.equal(await counter.getAttribute('title'),expected+' participants',name+': header count');
        assert.equal((await counter.textContent()).trim(),String(expected),name+': header count badge');
      };
      const panel=expected=>roomPanel(page,{name:'In the room · '+expected,exact:true});
      const openPanel=async expected=>{await counter.click();await panel(expected).waitFor();return panel(expected)};
      const close=async dialog=>{await dialog.getByRole('button',{name:'Close',exact:true}).click();await dialog.waitFor({state:'detached'})};
      const roomAction=async label=>{
        if(phone) {
          await page.getByRole('button',{name:/^Room actions/}).click();
          await page.getByRole('group',{name:'Room actions',exact:true}).getByRole('button',{name:label,exact:true}).click();
        } else await page.locator('[data-room-header]').getByRole('button',{name:label,exact:true}).click();
      };
      const rosterRows=dialog=>dialog.locator('ul[aria-label="On stage"] > li').evaluateAll(rows=>rows.map(row=>{
        const notes=[...row.querySelectorAll('span')].map(note=>note.textContent.trim());
        return {name:row.querySelector('p[title]').title,host:notes.includes('Host'),hand:notes.includes('Hand raised'),managed:!!row.querySelector('[role="group"]')};
      }));
      const listed=person=>person.name+(person===viewer?' (you)':'');
      // Every button a host has and a guest must not, hidden ones included.
      const hostOnly=()=>page.evaluate(()=>[...document.querySelectorAll('button')].map(button=>button.getAttribute('aria-label')||button.textContent.trim())
        .filter(label=>/^(Mute everyone|Let everyone unmute|End for everyone|Remove .+ from the room|(Mute|Let) Participant .+|Make .+ a co-host|\d+ raised hands)$/.test(label)));

      // 1. Seven on stage.
      await configure({publishers:7,listeners:0,raisedHands:0,hands:[],hostPeer:seat==='guest'?others[0].id:null});
      await assertPartyStage(page,c,name+' seven',people);
      await evidence(page,'web-'+name+'-seven');

      // 2. The roster says seven people and one host, and the header agrees.
      await headcount(7);
      let roster=await openPanel(7);
      let rows=await rosterRows(roster);
      assert.deepEqual(rows.map(row=>row.name).sort(),people.map(listed).sort(),name+': the roster lists exactly the seven, each once');
      assert.deepEqual(rows.filter(row=>row.host).map(row=>row.name),[listed(people[0])],name+': exactly one host');
      assert.equal(await roster.locator('ul[aria-label="Listening"]').count(),0,name+': nobody is counted as an audience member');
      assert.deepEqual(rows.filter(row=>row.managed).map(row=>row.name).sort(),seat==='host'?others.map(listed).sort():[],name+': only a host manages people');
      await evidence(page,'web-'+name+'-roster');
      await close(roster);

      // 3. One guest raises a hand.
      const raiser=others[3],raisedLabel=raiser.name+' raised their hand';
      const raisedTiles=()=>page.locator('[data-tile] [role="img"][aria-label$=" raised their hand"]').evaluateAll(marks=>marks.map(mark=>[mark.closest('[data-tile]').dataset.tile,mark.getAttribute('aria-label')]));
      await configure({hands:[raiser.id]});
      await page.waitForFunction(()=>document.querySelector('[data-tile] [aria-label$=" raised their hand"]'));
      assert.deepEqual(await raisedTiles(),[[raiser.id,raisedLabel]],name+': the hand shows on that guest’s tile and on nobody else’s');
      // A raised hand moves its guest up the order (room-order.ts); page to them if needed.
      const raiserCard=page.locator('[data-stage-card="'+raiser.id+'"]');
      let raiserPage=0;
      while(await raiserCard.getAttribute('data-on-page')!=='true'){raiserPage++;await turnGuestPage(page,'Next page',raiserPage);}
      const mark=page.getByRole('img',{name:raisedLabel,exact:true});
      assert.equal(await mark.count(),1,name+': the raised hand is exposed once its tile is on the page');
      const [markBox]=await dimensions(mark),[raiserTile]=await dimensions(page.locator('[data-tile="'+raiser.id+'"]'));
      assertContained([markBox],{left:raiserTile.x,right:raiserTile.right,top:raiserTile.y,bottom:raiserTile.bottom},name+' raised hand inside its tile');
      await evidence(page,'web-'+name+'-raised-hand');
      for(let index=raiserPage-1;index>=0;index--)await turnGuestPage(page,'Previous page',index);
      await showRoomTop(page);
      if(seat==='host') {
        if(phone) await page.getByRole('button',{name:'Review 1 raised hand',exact:true}).click();
        else await roomAction('1 raised hands');
        const queue=roomPanel(page,{name:'Raised hands · 1',exact:true});
        await queue.waitFor();
        assert.deepEqual(await queue.locator('ol[aria-label="Raised hands, oldest first"] > li').evaluateAll(entries=>entries.map(entry=>[...entry.querySelectorAll('p')].map(text=>text.textContent))),
          [[raiser.name,'Wants to speak']],name+': the hand queue holds that guest alone');
        await close(queue);
      } else {
        assert.deepEqual(await hostOnly(),[],name+': a guest gets no hand queue');
        assert.equal(await roomPanel(page,{name:/^Raised hands/}).count(),0,name+': a guest never sees the hand queue');
      }
      roster=await openPanel(7);
      assert.deepEqual((await rosterRows(roster)).filter(row=>row.hand).map(row=>row.name),[raiser.name],name+': the roster marks that guest’s hand alone');
      await close(roster);
      await configure({hands:[]});
      await page.waitForFunction(()=>!document.querySelector('[aria-label$=" raised their hand"],button[aria-label^="Review 1 raised"],button[aria-label="1 raised hands"]'));
      if (seat === 'host' && phone) await page.getByRole('button', {name: 'Review raised hands', exact: true}).waitFor();
      assert.deepEqual(await raisedTiles(),[],name+': a lowered hand clears the tile');

      // 4. Chat: the six others and the viewer each speak once, in turn.
      await dock.getByRole('button',{name:'Chat',exact:true}).click();
      const chat=roomPanel(page,{name:'Chat',exact:true});
      await chat.waitFor();
      const line=person=>'Seven-seat '+seat+' line from '+person.name;
      const spoken=body=>page.waitForFunction(body=>[...document.querySelectorAll('[data-room-chat-messages] p.whitespace-pre-wrap')].filter(text=>text.textContent===body&&!text.classList.contains('opacity-60')).length===1,body);
      const speakers=[others[2],others[0],others[5],viewer,others[1],others[4],others[3]];
      for(const person of speakers) {
        if(person===viewer) {
          await chat.getByRole('textbox',{name:'Message',exact:true}).fill(line(person));
          await chat.getByRole('button',{name:'Send message',exact:true}).click();
          await page.waitForFunction(body=>window.fixture.sent.includes(body),line(person));
        } else await page.evaluate(message=>window.fixture.receiveComment(message),{authorId:person.id,displayName:person.name,body:line(person)});
        await spoken(line(person));
      }
      // A reconnect redelivers the whole snapshot; nothing may double.
      await page.evaluate(()=>window.fixture.receiveComment());await tick(page);
      const said=await chat.locator('[data-room-chat-messages] p.whitespace-pre-wrap').evaluateAll(texts=>texts.filter(text=>text.textContent.startsWith('Seven-seat '))
        .map(text=>({from:text.parentElement.querySelector('span').textContent.replace(/: $/,''),body:text.textContent,sending:text.classList.contains('opacity-60')})));
      assert.deepEqual(said,speakers.map(person=>({from:person===viewer?'You':person.name,body:line(person),sending:false})),name+': each message appears once, attributed and in the order it was said');
      assert.deepEqual(await page.evaluate(()=>window.fixture.sent),[line(viewer)],name+': the viewer’s message is sent exactly once');
      assert.equal(await chat.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'',name+': the sent draft is cleared');
      await evidence(page,'web-'+name+'-chat');
      await close(chat);

      // 5. A guest leaves and comes back: 7 → 6 → 7.
      const leaver=others[2],leaverPath='fixture/'+leaver.id;
      const mounts=()=>page.evaluate(path=>({steady:window.fixture.attachments.filter(entry=>entry.peer!==path).length,theirs:window.fixture.attachments.filter(entry=>entry.peer===path).map(entry=>entry.attached)}),leaverPath);
      const before=await mounts();
      // Paging attaches and detaches video by the decode list, so the checks
      // here are the leaver's last state and that media matches the decode list.
      await assertMediaFollowsDecode(page,name+' before a guest leaves');
      await page.evaluate(id=>{window.fixture.departed=[id];window.fixture.configure({})},leaver.id);
      assert.equal((await mounts()).theirs.at(-1)??false,false,name+': a guest who leaves has no attached media');
      await assertPartyStage(page,c,name+' six after '+leaver.name+' leaves',without(leaver.id));
      await headcount(6);
      await evidence(page,'web-'+name+'-six');
      await page.evaluate(()=>{window.fixture.departed=[];window.fixture.configure({})});
      await assertPartyStage(page,c,name+' seven after '+leaver.name+' rejoins',people);
      await headcount(7);
      await assertMediaFollowsDecode(page,name+' after a guest rejoins');
      if(await page.locator('[data-stage-card="'+leaver.id+'"][data-video="decoded"]').count())assert.equal((await mounts()).theirs.at(-1),true,name+': the returning guest, on the page, plays again');
      void before;

      if(seat==='host') {
        // 6. Host actions: mute one guest, remove one guest, mute everyone.
        const muted=others[1],removed=others[4];
        roster=await openPanel(7);
        assert.ok((await hostOnly()).includes('Remove '+removed.name+' from the room'),name+': the host-only probe sees host controls');
        await roster.getByRole('button',{name:'Mute '+muted.name,exact:true}).click();
        await page.waitForFunction(id=>window.fixture.actions.includes('mute:'+id),muted.id);
        const remove=roster.getByRole('button',{name:'Remove '+removed.name+' from the room',exact:true});
        const confirmRemove=page.getByRole('dialog',{name:'Remove '+removed.name+'?',exact:true});
        await page.evaluate(()=>{window.fixture.kicksLeave=true});
        await remove.click();await confirmRemove.waitFor();
        assert.deepEqual(await recorded('kick:'),[],name+': nothing is sent while the removal waits for confirmation');
        await evidence(page,'web-'+name+'-confirm-remove');
        await confirmRemove.getByRole('button',{name:'Cancel',exact:true}).click();await confirmRemove.waitFor({state:'detached'});
        await tick(page);
        assert.deepEqual(await recorded('kick:'),[],name+': a cancelled removal sends nothing');
        assert.equal(await page.locator('[data-tile]').count(),7,name+': a cancelled removal leaves everyone in the room');
        await remove.click();await confirmRemove.waitFor();
        await confirmRemove.getByRole('button',{name:'Remove',exact:true}).click();
        await panel(6).waitFor();
        assert.deepEqual(await recorded('kick:'),['kick:'+removed.id],name+': a confirmed removal sends exactly one action');
        assert.deepEqual(await recorded('mute:'),['mute:'+muted.id],name+': exactly one guest was muted, once');
        assert.equal(await confirmRemove.count(),0,name+': the confirmation closes');
        assert.deepEqual((await rosterRows(panel(6))).map(row=>row.name).sort(),without(removed.id).map(listed).sort(),name+': the roster drops the removed guest alone');
        await close(panel(6));
        await headcount(6);
        await assertPartyStage(page,c,name+' six after removing '+removed.name,without(removed.id));
        const confirmMuteAll=page.getByRole('dialog',{name:'Mute everyone?',exact:true});
        await roomAction('Mute everyone');await confirmMuteAll.waitFor();
        await confirmMuteAll.getByRole('button',{name:'Cancel',exact:true}).click();await confirmMuteAll.waitFor({state:'detached'});
        await tick(page);
        assert.deepEqual(await recorded('muteAll'),[],name+': a cancelled mute-everyone sends nothing');
        await roomAction('Mute everyone');await confirmMuteAll.waitFor();
        await confirmMuteAll.getByRole('button',{name:'Mute everyone',exact:true}).click();
        await page.waitForFunction(()=>window.fixture.actions.includes('muteAll')&&window.fixture.toasts.some(toast=>toast[1]==='Muted everyone'));
        assert.deepEqual(await recorded('muteAll'),['muteAll'],name+': a confirmed mute-everyone sends exactly one action');
        assert.equal(await confirmMuteAll.count(),0,name+': the confirmation closes');
        // The host's own exit is the one that ends the room, so it asks first.
        await dock.getByRole('button',{name:'Leave Lynk',exact:true}).click();
        const end=page.getByRole('dialog',{name:'End this Lynk?',exact:true});
        await end.waitFor();
        assert.equal(await end.getByRole('button',{name:'End for everyone',exact:true}).count(),1,name+': the host is offered End for everyone');
        await end.getByRole('button',{name:'Stay',exact:true}).click();await end.waitFor({state:'detached'});
        assert.deepEqual([await recorded('endRoom'),await recorded('leaveRoom'),await routes()],[[],[],[]],name+': staying ends nothing and goes nowhere');
        assert.equal(await page.locator('[data-tile]').count(),6,name+': the room carries on with six');
      } else {
        // 6. Guest seat: no host controls anywhere, report available, leaving goes to the Lynks list.
        if(phone) {
          await page.getByRole('button',{name:'Room actions',exact:true}).click();
          const menu=page.getByRole('group',{name:'Room actions',exact:true});
          assert.deepEqual(await menu.locator('button').allTextContents(),['Audio & camera','Report this Lynk'],name+': a guest’s room actions');
          assert.deepEqual(await hostOnly(),[],name+': no host control in a guest’s room actions');
          await page.keyboard.press('Escape');
          assert.equal(await menu.count(),0,name+': Escape closes room actions');
        } else {
          assert.deepEqual(await page.locator('[data-room-header-actions] button:visible').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label'))),
            ['Share invite link','Participants','Audio and camera settings','Report this Lynk'],name+': a guest’s header actions');
        }
        roster=await openPanel(7);
        assert.deepEqual(await hostOnly(),[],name+': no host control in a guest’s participants panel');
        await close(roster);
        await roomAction('Report this Lynk');
        const report=page.getByRole('dialog',{name:'Report this Lynk?',exact:true});
        await report.waitFor();
        await report.getByRole('button',{name:'Cancel',exact:true}).click();await report.waitFor({state:'detached'});
        assert.equal(await page.evaluate(()=>window.fixture.reports.length),0,name+': opening the report sends nothing');
        assert.deepEqual(await routes(),[],name+': the guest is still in the room');
        await dock.getByRole('button',{name:'Leave Lynk',exact:true}).click();
        await page.waitForFunction(()=>window.fixture.routes.length>0&&window.fixture.actions.includes('leaveRoom'));
        assert.deepEqual(await routes(),['/feed/messages?tab=lynk'],name+': leaving returns to the Lynks list, once');
        assert.deepEqual([await recorded('leaveRoom'),await recorded('endRoom')],[['leaveRoom'],[]],name+': a guest leaves alone and ends nothing');
        assert.equal(await page.getByRole('dialog',{name:'End this Lynk?',exact:true}).count(),0,name+': a guest is never asked to end the Lynk');
        assert.deepEqual(await recorded('kick:').then(async kicks=>[...kicks,...await recorded('mute')]),[],name+': a guest seat sends no moderation');
      }
      assert.deepEqual(errors,[],name+' runtime errors');
      assert.deepEqual(unexpectedRequests,[],name+' must not access live endpoints');
      console.log('PASS host plus six '+c.name+' '+seat+' seat: '+'Hosts view with guests paged, each reached once'+', roster of seven with one host, raised hand, chat from all seven, leave and rejoin, '
        +(seat==='host'?'mute, confirmed removal to six, confirmed mute-everyone, end-for-everyone prompt':'no host controls, report, leave to the Lynks list')+', dock clear');
    } catch(error) {await evidence(page,'FAIL-'+name,error);recordFailure(name,error)} finally {await context.close()}
  }
}

async function nativeCases(browser,url) {
  for(const c of cases) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','native');
    try {
      await page.evaluate(()=>window.fixture.configure({role:'host',publishers:1}));await tick(page);
      const share=page.getByRole('button',{name:'Share link',exact:true});
      await share.click();
      assert.ok(await page.evaluate(()=>window.fixture.actions.includes('solo-share')),'solo host can share from the stage');
      await page.evaluate(()=>window.fixture.configure({role:'participant'}));await tick(page);
      assert.equal(await share.count(),0,'solo guest has no host share action');
      for(const publishers of [1,2,10,20,30]) {
        await page.evaluate(publishers=>window.fixture.configure({publishers}),publishers);await tick(page);
        assert.equal(await page.locator('[data-testid^="native-tile-"]').count(),publishers,c.name+' real native stage count');
      }
      const stage=page.getByTestId('lynk-native-stage');
      const dock=page.locator('[data-native-room] > :last-child');
      const [stageRect]=await dimensions(stage),[dockRect]=await dimensions(dock);
      assert.ok(stageRect.height>0&&stageRect.bottom<=dockRect.y+1,c.name+': measured native stage stays above dock');
      const nativeMounts=await page.evaluate(()=>window.fixture.nativeMounts.length);
      assert.ok(nativeMounts>=30,'real native stage must mount every media boundary');
      // The stage pages its people (layout module): choose Grid, then page to
      // the last participant. Paging moves boxes and never remounts media.
      // The app is portrait-locked (apps/mobile/app.config.js orientation
      // "portrait"), so a landscape phone stage never reaches the app. There
      // the stage is too short for the View row and a tile; the room still
      // renders and the dock stays clear, which the checks below cover.
      const nativeLandscapePhone=c.width>c.height&&c.height<=500;
      const viewControl=page.getByRole('button',{name:/^View: /});
      assert.equal(await viewControl.count(),nativeLandscapePhone?0:1,c.name+': the View control shows when the stage has room for it');
      if(!nativeLandscapePhone) {
        await viewControl.click();await tick(page);
        await page.getByRole('radio',{name:'Grid',exact:true}).click();await tick(page);
        const last=page.getByTestId('native-tile-publisher-19');
        const next=page.getByRole('button',{name:'Next page',exact:true});
        for(let turn=0;turn<30&&(await dimensions(last))[0].width<=1;turn++){
          assert.equal(await next.count(),1,c.name+': a page band appears while someone is off the page');
          await next.click();await tick(page);
        }
        await assertFullyVisibleCard(last,c.name+' native last participant');
        assert.match(await page.getByTestId('lynk-native-page-text').textContent(),/^People \d+ to \d+ of 30$/,c.name+': page text');
      }
      assert.equal(await page.evaluate(()=>window.fixture.nativeMounts.length),nativeMounts,'native paging must not remount media tiles');
      const buttons=page.locator('[data-native-room] [role="button"]');
      const insets={...zeroInsets,...c.insets};
      const bounds={left:insets.left,right:c.width-insets.right,top:insets.top,bottom:c.height-insets.bottom};
      const rects=await dimensions(buttons);
      assertContained(rects,bounds,c.name+' native dock');assertNoOverlap(rects,c.name+' native dock');await assertReachable(buttons,c.name+' native dock');
      assert.ok(rects.length>=8,'full video dock and secondary actions are covered');
      await page.getByRole('button',{name:'Open reactions',exact:true}).click();await tick(page);
      const reactions=page.locator('[data-native-room]').getByText('😂',{exact:true});
      assertContained(await dimensions(reactions),bounds,c.name+' reaction palette');await reactions.click();
      await page.waitForFunction(()=>window.fixture.actions.includes('reaction:😂'));
      await page.getByRole('button',{name:'Open chat',exact:true}).click();
      // accessibilityElementsHidden is native-only. RNW still exposes the
      // actual dock's interaction/animation styles for this geometry fixture.
      await page.waitForFunction(()=>{
        const dock=document.querySelector('[data-native-room] > :last-child');
        return dock&&getComputedStyle(dock).pointerEvents==='none'&&Number(getComputedStyle(dock).opacity)===0;
      });
      await page.evaluate(()=>window.fixture.configure({overlayOpen:false,hasVideo:false}));
      await page.waitForTimeout(250);await tick(page);
      assertContained(await dimensions(buttons),bounds,c.name+' native audio dock');
      assertNoOverlap(await dimensions(buttons),c.name+' native audio dock');
      await assertReachable(buttons,c.name+' native audio dock');
      assert.deepEqual(errors,[],c.name+' native runtime errors');
      assert.deepEqual(unexpectedRequests,[],c.name+' native must not access live endpoints');
      await evidence(page,'native-'+c.name);
      console.log('PASS actual native stage+dock via RNW '+c.name+': 1/2/10/20/30 participants, last tile, stable mounts, video/audio, safe areas, reactions, overlay restore');
    } catch(error) {await evidence(page,'FAIL-native-'+c.name,error);recordFailure('native-'+c.name,error)} finally {await context.close()}
  }
}

async function connectionStatusCases(browser,url) {
  for (const c of cases) for (const role of ['host', 'participant']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,role,'connection-status');
    try {
      const header=page.locator('[data-room-header]');
      const status=header.locator('[data-room-connection][role=status]');
      const dock=page.locator('[data-room-controls]');
      const bounds=()=>page.evaluate(() => {
        const box = selector => {
          const rect = document.querySelector(selector).getBoundingClientRect();
          return [rect.top, rect.height];
        };
        return [box('[data-room-header]'),box('[data-room-content]'),box('[data-room-controls]')];
      });
      await status.waitFor();await tick(page);
      assert.equal(await status.textContent(),'Connected');
      const baseline=await bounds();
      const pane=page.locator('[data-room-content]');
      await pane.evaluate(el=>{ const extra=document.createElement('div');extra.id='recovery-scroll-spacer';extra.style.flex='0 0 1200px';el.append(extra);el.scrollTop=400; });
      assert.ok(await pane.evaluate(el=>el.scrollTop>0),'the video pane must actually scroll');
      assert.deepEqual(await bounds(),baseline,c.name+' '+role+': scrolling video must leave header and dock visible');
      await pane.evaluate(el=>{el.scrollTop=0;el.querySelector('#recovery-scroll-spacer')?.remove();});await tick(page);
      const stage=await page.locator('[data-tile]:not([data-tile="local"]) video').first().elementHandle();
      for (const [transport,label] of [['connecting','Connecting'],['reconnecting','Reconnecting'],['error','Retry media'],['live','Connected']]) {
        await page.evaluate(transport=>window.fixture.configure({transport}),transport);await tick(page);
        assert.match(await status.textContent(),new RegExp('^'+label));
        assert.equal(await status.getAttribute('aria-live'),'polite');
        assert.equal(await page.locator('[data-room-connection]').count(),1);
        assert.deepEqual(await bounds(),baseline,c.name+' '+role+': media state must not move the stage or dock');
        assert.equal(await page.locator('[data-tile]:not([data-tile="local"]) video').first().evaluate((video,baselineVideo)=>video===baselineVideo,stage),true,'media state must not remount video');
        await assertReachable(dock.getByRole('button',{name:'Leave Lynk',exact:true}),c.name+' '+role+' dock leave control');
        if (transport==='error') {
          assert.match(await status.textContent(),/Rejoin this Lynk/);
          await assertReachable(header.getByRole('button',{name:'Rejoin this Lynk',exact:true}),c.name+' '+role+' recovery');
          const retry=header.getByRole('button',{name:'Retry audio and video',exact:true});
          await assertReachable(retry,c.name+' '+role+' inline retry control');
          await retry.click();
          await page.waitForFunction(()=>window.fixture.actions.includes('retry-media'));
        }
      }
      await page.evaluate(()=>window.fixture.configure({transport:'connecting'}));await tick(page);
      await page.clock.runFor(12001);await tick(page);
      assert.match(await status.textContent(),/^Retry media/);
      assert.deepEqual(await bounds(),baseline,c.name+' '+role+': a stalled first connection cannot shift the layout');
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS compact connection status '+c.name+' '+role+': no geometry shift, live recovery guidance, stage and dock retained');
    } catch(error) { recordFailure('connection-status-'+c.name+'-'+role,error); }
    finally { await context.close(); }
  }
}

async function recoveryCases(browser,url) {
  const c={name:'room-recovery',width:390,height:844};
  for(const mode of ['throw','full','timeout']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','recovery&join='+mode);
    try {
      if(mode==='timeout')await page.clock.runFor(25001);
      const retry=page.getByRole('button',{name:'Try again',exact:true});await retry.waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),1);
      assert.doesNotMatch(await page.locator('body').innerText(),/SECRET|slide you in|Notify me/);
      if(mode==='timeout') {
        await page.evaluate(()=>window.fixture.resolveJoin());await tick(page);
        assert.equal(await page.locator('main[data-room-phase="connected"]').count(),0,'late timed-out admission must not activate capture');
      }
      await page.evaluate(()=>window.fixture.joinMode=null);await retry.click();
      await page.locator('main[data-room-phase="connected"]').waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),2,'manual retry performs one new checked admission');
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0);
      await assertActiveCaptureGuard(page);await tick(page);
      const canvas=await page.locator('[data-tile]:not([data-tile="local"]) video').first().elementHandle();
      const mounted=await page.evaluate(()=>window.fixture.attachments.length);
      await page.evaluate(()=>window.fixture.configure({transport:'error'}));await tick(page);
      assert.match(await page.locator('[data-room-connection][role=status]').textContent(),/Retry media/);
      await page.getByRole('button',{name:'Retry audio and video',exact:true}).waitFor();
      assert.equal(await page.locator('main[data-room-phase="connected"]').count(),1,'transport error retains admitted room');
      assert.equal(await page.locator('[data-tile]:not([data-tile="local"]) video').first().evaluate((el,old)=>el===old,canvas),true);
      assert.equal(await page.evaluate(()=>window.fixture.attachments.length),mounted,'error must not reset receiving player');
      assert.doesNotMatch(await page.locator('body').innerText(),/SECRET relay/);
      await page.locator('[data-room-controls]').getByRole('button',{name:'Leave Lynk',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.routes.includes('/feed/messages?tab=lynk'));
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual room recovery '+mode+': bounded admission, safe retry/copy, controls and player retained on transport failure, leave');
    }catch(error){recordFailure('recovery-'+mode,error)}finally{await context.close()}
  }
  for(const mode of ['join','cancel','hidden','hidden-batch','account-batch']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','recovery-auto&join=full');
    try {
      const automatic=page.getByRole('button',{name:'Try automatically',exact:true});await automatic.waitFor();
      await page.clock.runFor(31000);assert.equal(await page.evaluate(()=>window.fixture.joinCalls),1,'full rooms never retry without opt-in');
      await automatic.click();await page.clock.runFor(5001);await tick(page);
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),2,'opt-in performs one checked admission after five seconds');
      assert.match(await page.locator('body').innerText(),/Next attempt in/);
      await page.getByRole('button',{name:'Stop automatic tries',exact:true}).click();
      await page.clock.runFor(31000);assert.equal(await page.evaluate(()=>window.fixture.joinCalls),2,'Stop cancels scheduled retries');
      await automatic.click();
      if(mode==='join') {
        await page.evaluate(()=>window.fixture.joinMode=null);
        await page.clock.runFor(5001);await page.locator('main[data-room-phase="connected"]').waitFor();
        assert.equal(await page.evaluate(()=>window.fixture.joinCalls),3);
        assert.equal(await page.evaluate(()=>window.fixture.joinArgs.every(args=>args[1]===true)),true,'automatic admission preserves anonymous intent');
        assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0,'automatic entry never starts unreviewed capture');
      } else {
        await page.evaluate(()=>window.fixture.joinMode='timeout');
        await page.clock.runFor(5001);await tick(page);
        assert.equal(await page.evaluate(()=>window.fixture.joinCalls),3);
        await page.evaluate(()=>window.fixture.configure({hasVideo:false}));await tick(page);
        assert.equal(await page.evaluate(()=>window.fixture.joinCalls),3,'media metadata cannot replace an owned admission request');
        if(mode==='cancel')await page.getByRole('button',{name:'Stop automatic tries',exact:true}).click();
        else if(mode==='account-batch')await page.evaluate(()=>{window.fixture.switchAccount({id:'another-account'});window.fixture.switchAccount(window.fixture.originalUser)});
        else await page.evaluate(batch=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));if(batch){Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'))}},mode==='hidden-batch');
        await page.evaluate(()=>window.fixture.resolveJoin());await tick(page);
        assert.equal(await page.locator('main[data-room-phase="connected"]').count(),0,'cancelled/backgrounded late admission cannot start media');
        assert.equal(await page.evaluate(()=>window.fixture.actions.filter(action=>action==='leaveRoom').length),mode==='account-batch'?0:1,'only the unchanged owner can release an abandoned seat');
        await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'))});
        await page.clock.runFor(31000);assert.equal(await page.evaluate(()=>window.fixture.joinCalls),3,'returning to foreground never opts in again');
        await automatic.waitFor();
      }
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS full-room '+mode+': opt-in, paced single-flight admission, stop, preserved anonymity, cancelled late-seat cleanup and foreground boundaries');
    }catch(error){recordFailure('full-room-'+mode,error)}finally{await context.close()}
  }
  for(const mode of ['throw','timeout']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','entry&join='+mode);
    try {
      if(mode==='timeout')await page.clock.runFor(20001);
      const retry=page.getByRole('button',{name:'Try again',exact:true});await retry.waitFor();
      assert.match(await page.locator('body').innerText(),/Couldn't load this Lynk/);
      assert.doesNotMatch(await page.locator('body').innerText(),/SECRET/);
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0);
      if(mode==='timeout'){await page.evaluate(()=>window.fixture.resolveLookup());await tick(page);await retry.waitFor();}
      await page.evaluate(()=>window.fixture.joinMode=null);await retry.click();
      await page.getByRole('region',{name:'Join an audio Lynk'}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0,'retried audio-room lookup must not capture video');
      assert.equal(await page.evaluate(()=>window.fixture.lookupCalls),2);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual room lookup '+mode+': bounded no-capture failure, ignores late result, retry reaches prejoin');
    }catch(error){recordFailure('entry-'+mode,error)}finally{await context.close()}
  }
}

async function entryIdentityCases(browser,url) {
  const c=cases.find(c=>c.name==='small-phone')||cases[0];
  for(const auth of ['unhydrated','loading','signed-out']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','entry&auth='+auth);
    try {
      await page.getByRole('heading',{name:auth==='signed-out'?'Sign in to open this Lynk':'Checking your account',exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.lookupCalls),0,'signed-out/persisted/loading profile cannot look up room');
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),0);assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0);
      if(auth==='signed-out'){await page.getByRole('button',{name:'Sign in',exact:true}).click();assert.equal(await page.evaluate(()=>window.fixture.routes.at(-1)),'/auth/login?returnTo=%2Ffeed%2Fsneaky-lynk%2Froom%2Ffixture-room');}
      await page.evaluate(()=>window.fixture.setAuthState({_hasHydrated:true,isAuthenticated:true,authStatus:'authenticated'}));
      await page.getByRole('region',{name:'Join an audio Lynk'}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.fixture.lookupArgs),['fixture-room']);
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),0);assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual web auth '+auth+': no lookup/media until signed in; exact-room prejoin retained');
    }catch(error){recordFailure('entry-auth-'+auth,error)}finally{await context.close()}
  }
  for(const id of ['', '..', 'room/other', 'room?isHost=1', 'room%252fother', 'room\n']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','entry&roomId='+encodeURIComponent(id));
    try {
      await page.getByText('This Lynk link is incomplete or invalid. Ask the host for a new link.',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.lookupCalls),0,'malformed room ID cannot look up another room');
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),0);
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual web malformed room link: terminal guidance, no lookup/admission/media');
    }catch(error){recordFailure('entry-malformed-'+JSON.stringify(id),error)}finally{await context.close()}
  }
  for(const hint of ['isHost=1','viaInvite=1','identity=named','identity=anonymous','identity=error']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','entry&'+hint);
    try {
      if(hint==='identity=error') {
        await page.getByRole('button',{name:'Try again',exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>window.fixture.joinCalls),0);
        assert.doesNotMatch(await page.locator('body').innerText(),/SECRET/);
        await page.evaluate(()=>window.fixture.identityRecovered=true);
        await page.getByRole('button',{name:'Try again',exact:true}).click();
      }
      await page.getByRole('region',{name:'Join an audio Lynk'}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),0,'hints never admit or grant media consent');
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),0,'authoritative audio-only mode suppresses camera preview');
      assert.equal(await page.getByRole('button',{name:'Join anonymously',exact:true}).count(),0,'audio entry is profile-only');
      if(hint==='identity=anonymous') {
        await page.getByRole('button',{name:'Check again',exact:true}).waitFor();
        assert.match(await page.locator('body').innerText(),/Leave your previous anonymous session/);
        assert.equal(await page.getByRole('button',{name:'Join Audio Lynk',exact:true}).count(),0);
        assert.equal(await page.evaluate(()=>window.fixture.joinCalls),0,'preexisting alias is not unmasked');
        assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
        console.log('PASS active audio alias cannot be unmasked or rejoin');
        continue;
      }
      await page.getByRole('button',{name:'Join Audio Lynk',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.joinCalls===1);
      assert.equal(await page.evaluate(()=>window.fixture.joinArgs[0][1]),false);
      assert.deepEqual(await page.evaluate(()=>window.fixture.lookupArgs),hint==='identity=error'?['fixture-room','fixture-room']:['fixture-room']);
      assert.equal(await page.evaluate(()=>window.fixture.joinArgs[0][0]),'fixture-room','the reviewed exact room reaches admission');
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual web entry '+hint+': explicit media review, authoritative membership identity, guarded deferred verification');
    }catch(error){recordFailure('entry-identity-'+hint,error)}finally{await context.close()}
  }
}

async function livePreviewCases(browser,url) {
  for(const [device,role] of [['small-phone','host'],['desktop','participant']]) {
    const c=cases.find(c=>c.name===device);
    // Chromium CI also covers forced denial. An alternate browser run can
    // exercise its real muted autoplay policy instead of emulating denial.
    const forceAutoplayDenied=role==='host'&&process.env.LYNK_LAYOUT_NATIVE_AUTOPLAY!=='1';
    const hints=(role==='host'?'&isHost=1&identity=named':'')+(forceAutoplayDenied?'&previewBlocked=1':'');
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,role,'entry&preview=live'+hints);
    try {
      const setup=page.getByRole('region',{name:'Set up your Lynk'});
      const camera=setup.getByRole('button',{name:'Turn camera off',exact:true});
      const join=setup.getByRole('button',{name:'Join Lynk',exact:true});
      await camera.waitFor();
      assert.equal(await setup.getByRole('button',{name:'Rejoin Lynk',exact:true}).count(),0);
      const box=await camera.boundingBox();
      assert.ok(box.height>=44 && box.y+box.height<=c.height,'camera Off is reachable without scrolling on '+device);
      if(forceAutoplayDenied) {
        const play=setup.getByRole('button',{name:'Play preview',exact:true});
        await play.waitFor();
        assert.equal(await setup.getByText('Camera ready',{exact:true}).count(),0);
        await setup.getByRole('button',{name:'Join without camera',exact:true}).waitFor();
        await play.click();
      }
      await setup.getByText('Camera ready',{exact:true}).waitFor();
      const beforeJoin=await page.evaluate(()=>{
        const f=window.fixture;
        const video=document.querySelector('video[aria-label="Your camera preview"]');
        const pixels=document.createElement('canvas').getContext('2d');
        pixels.drawImage(video,0,0);
        return {joins:f.joinCalls,broadcasts:f.publishRequests||0,requests:f.previewRequests,
          local:video.muted&&video.playsInline&&!video.paused&&video.videoWidth===240&&video.srcObject.getAudioTracks().length===0,
          inlineOnly:video.hasAttribute('disablepictureinpicture'),
          rgba:Array.from(pixels.getImageData(20,20,1,1).data)};
      });
      const {rgba,...boundary}=beforeJoin;
      assert.deepEqual(boundary,{joins:0,broadcasts:0,requests:1,local:true,inlineOnly:true});
      assert.equal(rgba[3],255,'video has decoded a frame');
      await page.waitForFunction(initial=>{
        const video=document.querySelector('video[aria-label="Your camera preview"]');
        const pixels=document.createElement('canvas').getContext('2d');
        pixels.drawImage(video,0,0);
        return Math.abs(pixels.getImageData(20,20,1,1).data[0]-initial)>50;
      },rgba[0]);
      await join.click();
      await page.locator('main[data-room-phase="connected"]').waitFor();
      await page.waitForFunction(()=>window.fixture.actions.includes('camera:true'));
      assert.deepEqual(await page.evaluate(()=>({joins:window.fixture.joinCalls,track:window.fixture.previewTrack.readyState})),{joins:1,track:'ended'});
      // The desktop guest has turned off their in-room camera; the host
      // still wants theirs. A fallback reconnect respects that distinction.
      await page.evaluate(cameraEnabled=>window.fixture.configure({transport:'error',cameraEnabled}),role==='host');
      await page.getByRole('button',{name:'Rejoin this Lynk',exact:true}).click();
      await setup.getByRole('button',{name:'Rejoin Lynk',exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>({joins:window.fixture.joinCalls,requests:window.fixture.previewRequests})),{joins:1,requests:role==='host'?2:1});
      assert.equal(await setup.getByText('Camera ready',{exact:true}).count(),role==='host'?1:0);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS default moving private preview, explicit consent, and retained camera choice when rejoining on '+device+' ('+role+')');
    } catch(error) { await evidence(page,'FAIL-live-preview-'+device,error);recordFailure('live-preview-'+device,error) } finally { await context.close() }
  }
}

async function entryCancellationCases(browser,url) {
  const c=cases.find(c=>c.name==='small-phone')||cases[0];
  {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant','entry');
    try {
      await page.getByRole('region',{name:'Join an audio Lynk'}).waitFor();
      await page.evaluate(()=>{window.fixture.joinMode='timeout';window.fixture.publishRequests=0;});
      await page.getByRole('button',{name:'Join Audio Lynk',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.joinCalls===1&&window.fixture.resolveJoin);
      await page.evaluate(()=>{const f=window.fixture;f.joinMode=null;f.setAuthState({isAuthenticated:false});f.setAuthState({isAuthenticated:true});f.resolveJoin();});
      await page.getByRole('region',{name:'Join an audio Lynk'}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.publishRequests),0,'cached identity cannot revive admission after status-only sign-out');
      assert.equal(await page.locator('main[data-room-phase="connected"]').count(),0);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual web admission auth roundtrip: delayed success cannot enable publishing');
    }catch(error){recordFailure('entry-admission-auth-roundtrip',error)}finally{await context.close()}
  }

  for(const cancel of ['back','account-roundtrip','auth-roundtrip','identity-roundtrip','microphone-roundtrip']) {
    const video = cancel==='microphone-roundtrip' || cancel==='identity-roundtrip';
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant',video?'entry&preview=live':'entry');
    try {
      await page.getByRole('region',{name:video?'Set up your Lynk':'Join an audio Lynk'}).waitFor();
      await page.evaluate(()=>window.fixture.deferVerify=true);
      // Prejoin starts with the microphone off; this case is a person who turned it on before joining.
      if(cancel==='microphone-roundtrip')await page.getByRole('button',{name:'Unmute microphone',exact:true}).click();
      await page.getByRole('button',{name:video?'Join Lynk':'Join Audio Lynk',exact:true}).click();
      if(cancel==='back')await page.getByRole('button',{name:'Back',exact:true}).click();
      if(cancel==='account-roundtrip')await page.evaluate(()=>{const f=window.fixture;f.switchAccount({id:'other',authId:'other'});f.switchAccount(f.originalUser);f.pendingVerify();});
      if(cancel==='auth-roundtrip')await page.evaluate(()=>{const f=window.fixture;f.setAuthState({isAuthenticated:false});f.setAuthState({isAuthenticated:true});f.pendingVerify();});
      if(cancel==='identity-roundtrip'){
        await page.getByRole('switch',{name:'Join anonymously',exact:true}).click();
        await page.getByRole('switch',{name:'Join anonymously',exact:true}).click();
      }
      if(cancel==='microphone-roundtrip'){await page.getByRole('button',{name:'Mute microphone',exact:true}).click();await page.getByRole('button',{name:'Unmute microphone',exact:true}).click();}
      await page.evaluate(()=>{const f=window.fixture;(f.oldConsent||f.pendingVerify)();});await tick(page);
      assert.equal(await page.evaluate(()=>window.fixture.joinCalls),0,'cancelled verification must not admit');
      assert.equal(await page.evaluate(()=>window.fixture.previewRequests),video?1:0);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual web entry '+cancel+': synchronous stale-consent revocation');
    }catch(error){recordFailure('entry-cancel-'+cancel,error)}finally{await context.close()}
  }
}

// These are two views of the production web room backed by isolated fixture rosters.
async function audioRoomCases(browser,url) {
  for (const c of cases.filter(c=>['small-phone','notched-phone','desktop'].includes(c.name))) {
    const guest=await createPage(browser,url,c,'participant','entry&hasVideo=1');
    const host=await createPage(browser,url,c,'host','entry');
    const main='main[data-room-phase="connected"]';
    const dock='[data-audio-room="dock"]';
    try {
      for(const peer of [guest,host]) {
        const entry=peer.page.getByRole('region',{name:'Join an audio Lynk'});
        await entry.waitFor();
        assert.equal(await entry.getByRole('button',{name:'Join anonymously',exact:true}).count(),0);
        const join=entry.getByRole('button',{name:'Join Audio Lynk',exact:true});
        await assertReachable(join,c.name+' audio Join');
        assert.equal(await entry.locator('video').count(),0);
        assert.equal(await entry.getByRole('button',{name:'Unmute microphone',exact:true}).count(),0);
        assert.equal(await peer.page.evaluate(()=>window.fixture.previewRequests),0);
        await join.click();
        await peer.page.locator(main).waitFor();
        assert.equal(await peer.page.evaluate(()=>window.fixture.joinArgs[0][1]),false);
      }
      await guest.page.evaluate(()=>window.fixture.configure({hostPeer:'publisher-01'}));
      await host.page.evaluate(()=>window.fixture.configure({raisedHands:0}));
      const guestPrimary=guest.page.locator(dock+' [data-audio-primary]');
      await guestPrimary.filter({hasText:'Listening'}).waitFor();
      assert.equal(await guest.page.locator(main).getAttribute('data-can-publish'),'false');
      assert.match(await guest.page.locator('#audio-on-stage').textContent(),/1 person/);
      assert.match(await guest.page.locator('#audio-listening').textContent(),/1 person/);
      await assertReachable(guestPrimary,c.name+' Raise hand');
      if(process.env.LYNK_LAYOUT_OUTPUT) await evidence(guest.page,'audio-listening-'+c.name);
      assert.equal(await guest.page.getByRole('button',{name:'Manage Participant 01',exact:true}).count(),0);
      const listenerPhoto=host.page.getByRole('button',{name:'Manage Participant 01',exact:true});
      await listenerPhoto.scrollIntoViewIfNeeded();
      await assertReachable(listenerPhoto,c.name+' manage listener photo');
      await listenerPhoto.click();
      const stageAction=host.page.getByRole('dialog',{name:'Make Participant 01 a speaker?'});
      await stageAction.waitFor();
      assert.match(await stageAction.innerText(),/microphone stays off/);
      await stageAction.getByRole('button',{name:'Make speaker',exact:true}).click();
      await host.page.waitForFunction(()=>window.fixture.actions.includes('speaker:publisher-01'));
      // Feed the authoritative role update into both clients without re-entering.
      await host.page.evaluate(()=>{const f=window.fixture;f.roster[1]={...f.roster[1],role:'speaker',handRaised:false};f.deliverRoster()});
      await guest.page.evaluate(()=>window.fixture.configure({role:'speaker'}));
      await guestPrimary.filter({hasText:'Tap to unmute'}).waitFor();
      assert.equal(await guest.page.evaluate(()=>window.fixture.actions.includes('mic:true')),false,'host grant is not a mic consent');
      await guestPrimary.click();
      await guest.page.waitForFunction(()=>window.fixture.actions.includes('mic:true'));
      await host.page.getByRole('button',{name:'Participants',exact:true}).click();
      await host.page.getByRole('button',{name:'Move Participant 01 to listeners',exact:true}).click();
      await host.page.waitForFunction(()=>window.fixture.actions.includes('listener:publisher-01'));
      await guest.page.evaluate(()=>window.fixture.configure({role:'participant'}));
      await guestPrimary.filter({hasText:'Listening'}).waitFor();
      assert.equal(await guest.page.evaluate(()=>window.fixture.actions.filter(a=>a.startsWith('mic:')).at(-1)), 'mic:false');
      await guestPrimary.click();
      await guestPrimary.filter({hasText:'Hand raised'}).waitFor();
      if(c.name==='desktop'){
        const mic=await host.page.locator(dock+' [data-audio-primary]').boundingBox();
        assert.ok(mic.width<=200,'desktop mic control doesn’t grow into a banner');
      }
      for(const peer of [guest,host]) {
        assert.equal(await peer.page.evaluate(()=>window.fixture.joinCalls),1);
        assert.equal(await peer.page.locator(main+' video').count(),0);
        assert.deepEqual(peer.errors,[]);assert.deepEqual(peer.unexpectedRequests,[]);
      }
      console.log('PASS audio room '+c.name+': no prejoin devices; listener, raise hand, host approves, self unmute, demotion without rejoining');
    } catch(error) { await evidence(guest.page,'FAIL-audio-'+c.name,error);recordFailure('audio-'+c.name,error) }
    finally {await guest.context.close();await host.context.close()}
  }
}

// Full production stage, driven by the roster and the Fishjam VAD boundary.
async function audioStageCases(browser,url) {
  const screens = ['narrow-short-phone','notched-phone','landscape-667','tablet-portrait','desktop'];
  for (const c of cases.filter(c=>screens.includes(c.name))) {
    const peer=await createPage(browser,url,c,'host','entry');
    const {page,context,errors,unexpectedRequests}=peer;
    const stage=page.locator('[data-audio-room="stage"]');
    const dock=page.locator('[data-audio-room="dock"]');
    const content=page.locator('[data-room-content]');
    const role=kind=>stage.locator('[data-audio-role="'+kind+'"]');
    const tile=id=>stage.locator('[data-tile="'+id+'"]');
    try {
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.getByRole('button',{name:'Join Audio Lynk',exact:true}).click();
      await stage.waitFor();
      await page.evaluate(()=>window.fixture.configure({
        publishers:6, listeners:8,
        peerRoles:{'publisher-01':'speaker','publisher-02':'speaker','publisher-04':'co-host'},
        peerNames:{'publisher-01':'Riley','publisher-02':'Jules','publisher-03':'Ash','publisher-04':'Casey','publisher-05':'AlexandriaWithoutAnySpacesInHerName'},
        audioPeers:['peer-publisher-01'],
        speakingPeerIds:['peer-publisher-01','peer-publisher-02','peer-publisher-03'],
      }));
      await role('co-host').waitFor();
      assert.equal(await role('host').count(),1);
      assert.equal(await role('co-host').count(),1);
      assert.equal(await role('speaker').count(),2);
      assert.equal(await role('listener').count(),10);
      assert.deepEqual(await stage.locator('[data-audio-role]').evaluateAll(els=>els.map(el=>el.dataset.audioRole)),
        ['host','co-host','speaker','speaker', ...Array(10).fill('listener')]);
      assert.equal(await stage.locator('[data-lynk-audio-meter]').count(),1,'Only a streaming, authorized speaker shows activity');
      assert.equal(await tile('publisher-01').getAttribute('data-speaking'),'true');
      assert.equal(await tile('publisher-02').getAttribute('data-speaking'),'false','Stale VAD cannot light a muted mic');
      assert.equal(await tile('publisher-03').count(),0,'A listener with stale VAD does not take a stage seat');
      assert.equal(await role('host').locator('.lynk-audio-host-frame').evaluate(el=>getComputedStyle(el).animationName),'dvntCreateFlow');
      assert.equal(await role('co-host').locator('.lynk-audio-host-frame').count(),1);
      assert.equal(await role('speaker').locator('.lynk-audio-host-frame').count(),0);
      assert.equal(await tile('publisher-01').locator('[data-lynk-audio-meter]>span').first().evaluate(el=>getComputedStyle(el).animationName),'dvntAudioVoice');
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('.lynk-audio-tile')).every(el=>el.getAnimations().every(a=>a.playState==='finished')));
      const all=stage.locator('[data-audio-role]');
      const bounds=await dimensions(stage);
      const cards=await dimensions(all);
      assertNoOverlap(cards,c.name+' audio people');
      for(const card of cards) assert.ok(card.x>=bounds[0].x+(c.insets?.left||0)-1 && card.right<=bounds[0].right-(c.insets?.right||0)+1,c.name+' audio tile fits its safe area');
      assert.equal(await content.evaluate(el=>el.scrollWidth>el.clientWidth+1),false,c.name+' no horizontal scroll');
      const buttons=dock.locator('button:visible');
      const controls=await dimensions(buttons);
      assertContained(controls,{left:c.insets?.left||0,right:c.width-(c.insets?.right||0),top:c.insets?.top||0,bottom:c.height-(c.insets?.bottom||0)},c.name+' audio dock');
      assertNoOverlap(controls,c.name+' audio dock');
      for(const target of controls) assert.ok(target.width>=44&&target.height>=44,c.name+' audio tap target: '+target.label);
      await assertReachable(buttons,c.name+' audio dock');
      await stage.locator('[data-listener="listener-7"]').scrollIntoViewIfNeeded();
      await assertReachable(buttons,c.name+' audio dock while scrolling');
      await content.evaluate(el=>el.scrollTop=0);
      await evidence(page,'audio-stage-'+c.name);
      if(c.name==='desktop') {
        await page.getByRole('button',{name:'Chat',exact:true}).click();
        await page.getByRole('complementary',{name:'Chat'}).waitFor();
        assert.equal(await content.evaluate(el=>el.scrollWidth>el.clientWidth+1),false,'Audio stage reflows beside docked chat');
        await assertReachable(dock.locator('button:visible'),c.name+' audio dock with chat open');
        await evidence(page,'audio-stage-desktop-chat');
        await page.getByRole('complementary',{name:'Chat'}).getByRole('button',{name:'Close',exact:true}).click();
      }

      // A change in the person speaking must not shuffle or remount the stage.
      const first=await tile('publisher-01').elementHandle();
      await page.evaluate(()=>window.fixture.configure({audioPeers:['peer-publisher-02'],speakingPeerIds:['peer-publisher-02']}));
      await tile('publisher-02').locator('[data-lynk-audio-meter]').waitFor();
      assert.equal(await first.evaluate(el=>el===document.querySelector('[data-tile="publisher-01"]')),true);
      assert.equal(await tile('publisher-01').getAttribute('data-speaking'),'false');
      // Promotion moves the listener once. It animates in without opening a device.
      await page.evaluate(()=>{const f=window.fixture;
        const peerRoles=Object.fromEntries(f.roster.map(member=>[member.userId,member.role]));
        f.configure({peerRoles:{...peerRoles,'publisher-03':'speaker'}});
      });
      await tile('publisher-03').waitFor();
      assert.equal(await stage.locator('[data-listener="publisher-03"]').count(),0);
      assert.equal(await tile('publisher-03').evaluate(el=>getComputedStyle(el).animationName),'dvntAudioArrival');
      assert.equal(await tile('publisher-03').locator('[data-lynk-audio-meter]').count(),0);
      assert.equal(await page.evaluate(()=>window.fixture.actions.includes('mic:true')),false);
      await page.emulateMedia({reducedMotion:'reduce'});
      const reduced=await tile('publisher-02').locator('[data-lynk-audio-meter]>span').first().evaluate(el=>getComputedStyle(el).animationName);
      assert.equal(reduced,'none');
      assert.equal(await role('host').locator('.lynk-audio-host-frame').evaluate(el=>getComputedStyle(el).animationName),'none');
      assert.equal(await tile('publisher-03').evaluate(el=>getComputedStyle(el).animationName),'none');
      assert.equal(await stage.locator('[data-lynk-audio-meter]').count(),1,'Voice state remains visible with motion disabled');
      assert.deepEqual(errors,[]);
      assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS audio stage '+c.name+': hosts/co-hosts, speakers and listeners, VAD/mute, motion preferences and safe dock');
    } catch(error) { await evidence(page,'FAIL-audio-stage-'+c.name,error);recordFailure('audio-stage-'+c.name,error); }
    finally {await context.close();}
  }
}

async function roomShareCases(browser,url) {
  const c=cases.find(c=>c.name==='small-phone')||cases[0];
  for(const cancel of ['leave','dismiss','private-copy']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'participant');
    try {
      await assertActiveCaptureGuard(page);
      await page.locator('main[data-room-phase="connected"]').waitFor();
      await page.evaluate(cancel=>{
        const f=window.fixture;f.shareCalls=[];f.copies=[];
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>f.copies.push(text)}});
        Object.defineProperty(navigator,'share',{configurable:true,value:cancel==='private-copy'?undefined:data=>new Promise((resolve,reject)=>{f.shareCalls.push(data);f.rejectShare=reject;f.resolveShare=resolve;})});
        if(cancel==='private-copy')f.setRoomSnapshot({id:'fixture-room',title:'Private friends',status:'open',isPublic:false,hasVideo:true});
      },cancel);
      const share=page.getByRole('button',{name:'Share invite link',exact:true});
      await share.click();
      if(cancel==='private-copy'){
        await page.waitForFunction(()=>window.fixture.copies.length===1);
        assert.match(await page.evaluate(()=>window.fixture.copies[0]),/requires access/);
        assert.equal((await page.evaluate(()=>window.fixture.copies[0])).split('\n').at(-1),'https://dvntapp.live/sneaky-lynk/room/fixture-room','clipboard points to the exact active room without media/identity hints');
        assert.match(await page.evaluate(()=>window.fixture.toasts.at(-1)[2]),/Only people with access/);
      }else{
        await share.click();assert.equal(await page.evaluate(()=>window.fixture.shareCalls.length),1,'repeat taps do not stack share sheets');
        assert.equal(await page.evaluate(()=>window.fixture.shareCalls[0].url),'https://dvntapp.live/sneaky-lynk/room/fixture-room','system share points to the exact active room');
        if(cancel==='leave')await page.locator('header').getByRole('button',{name:'Leave Lynk',exact:true}).click();
        await page.evaluate(cancel=>window.fixture.rejectShare(Object.assign(Error('sheet closed'),{name:cancel==='dismiss'?'AbortError':'UnknownError'})),cancel);await tick(page);
        assert.equal(await page.evaluate(()=>window.fixture.copies.length),0,'dismissed/abandoned sharing never falls back to clipboard');
        assert.equal(await page.evaluate(()=>window.fixture.toasts.some(t=>String(t[1]).includes("Couldn't share"))),false);
      }
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual web sharing '+cancel+': single flight, private access copy, interruption-safe fallback');
    }catch(error){recordFailure('sharing-'+cancel,error)}finally{await context.close()}
  }
}

async function roomReportCases(browser,url) {
  const expected=title=>({table:'reports_video_rooms',row:{room_id:'fixture-room',reporter_id:'fixture-auth',reason:'in_room_report',details:'Reported from active Lynk room: '+title}});
  for(const c of cases.filter(c=>['small-phone','desktop'].includes(c.name)))for(const role of ['participant','host']) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,role);
    const name='report-'+c.name+'-'+role;
    try {
      const phone=c.width<640;
      const trigger=phone?page.getByRole('button',{name:/^Room actions/}):page.getByRole('button',{name:'Report this Lynk',exact:true});
      const open=async()=>{
        await trigger.click();
        if(phone) {
          const menu=page.getByRole('group',{name:'Room actions',exact:true});
          const item=menu.getByRole('button',{name:'Report this Lynk',exact:true});
          const bounds={left:0,right:c.width,top:0,bottom:c.height};
          assertContained(await dimensions(menu.locator('button')),bounds,name+' room actions');await assertReachable(menu.locator('button'),name+' room actions');
          for(const target of await dimensions(menu.locator('button')))assert.ok(target.height>=44,name+' menu target: '+target.label);
          await item.click();assert.equal(await menu.count(),0,'choosing Report closes the overflow');
        }
        await dialog.waitFor();
      };
      const dialog=page.getByRole('dialog',{name:'Report this Lynk?',exact:true});
      const send=dialog.getByRole('button',{name:'Send report',exact:true});
      const focusReturned=()=>trigger.evaluate(el=>el===document.activeElement);
      const state=()=>page.evaluate(()=>({reports:window.fixture.reports.length,toasts:window.fixture.toasts.length,actions:window.fixture.actions.length,sent:window.fixture.sent.length}));
      const title=await page.locator('[data-room-header-title] [data-room-title]').getAttribute('title');
      const before=await state();
      assert.ok((await dimensions(trigger))[0].width>=44&&(await dimensions(trigger))[0].height>=44,name+' trigger target');

      // Every role sees the action, and opening it sends nothing.
      await open();
      const targets=await dimensions(dialog.locator('button'));
      assertContained(targets,{left:0,right:c.width,top:0,bottom:c.height},name+' dialog');assertNoOverlap(targets,name+' dialog');
      for(const target of targets)assert.ok(target.width>=44&&target.height>=44,name+' dialog target: '+target.label);
      assert.match(await dialog.textContent(),/not told about your report/,'the dialog says the report is not disclosed');
      await evidence(page,'web-'+name);
      await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
      assert.equal(await dialog.count(),0,'Cancel closes the dialog');
      assert.equal(await focusReturned(),true,'Cancel returns focus to the trigger');
      await open();await page.keyboard.press('Escape');
      assert.equal(await dialog.count(),0,'Escape closes the dialog');
      assert.equal(await focusReturned(),true,'Escape returns focus to the trigger');
      assert.deepEqual(await state(),before,'opening and cancelling sends no report, toast or room action');

      // One report per confirmation, locked while the server has not answered.
      await page.evaluate(()=>{window.fixture.reportMode='hold'});
      await open();
      await send.evaluate(button=>{button.click();button.click();});
      await page.waitForFunction(()=>window.fixture.reports.length===1);
      const sending=dialog.getByRole('button',{name:'Sending report…',exact:true});
      await sending.waitFor();
      assert.equal(await sending.isDisabled(),true,'confirm is locked in flight');
      assert.equal(await dialog.getByRole('button',{name:'Cancel',exact:true}).isDisabled(),true,'cancel is locked in flight');
      await page.keyboard.press('Escape');await tick(page);
      assert.equal(await dialog.count(),1,'an in-flight report cannot be dismissed into a second one');
      await page.evaluate(()=>window.fixture.releaseReport());
      await dialog.waitFor({state:'detached'});
      assert.deepEqual(await page.evaluate(()=>window.fixture.reports),[expected(title)],'exactly one report with the native payload');
      assert.deepEqual(await page.evaluate(()=>window.fixture.toasts.at(-1)),['success','Report sent','Our safety team will review this Lynk.']);
      assert.equal(await focusReturned(),true,'sending returns focus to the trigger');
      const afterSend=await state();
      assert.deepEqual([afterSend.actions,afterSend.sent],[before.actions,before.sent],'a report reaches no room action or chat message');

      // A refused insert reports failure without leaking the server text.
      await page.evaluate(()=>{window.fixture.reportMode='fail'});
      await open();await send.click();
      await dialog.waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.fixture.reports.length),2,'the retry is one more attempt');
      assert.deepEqual(await page.evaluate(()=>window.fixture.toasts.at(-1)),['error','Report not sent','Check your connection and try again.']);
      await page.evaluate(()=>{window.fixture.reportMode='signed-out'});
      await open();await send.click();
      await dialog.waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.fixture.reports.length),2,'no row is written without a reporter');
      assert.deepEqual(await page.evaluate(()=>window.fixture.toasts.at(-1)),['error','Report not sent','Sign in to report this Lynk.']);
      assert.equal(await page.locator('main[data-room-phase="connected"]').count(),1,'reporting never leaves the room');
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS actual web report '+c.name+' '+role+': open, cancel/Escape send nothing, single locked submit with native payload, failure and signed-out feedback, focus return');
    }catch(error){await evidence(page,'FAIL-'+name,error);recordFailure(name,error)}finally{await context.close()}
  }
}

async function chatEmojiCases(browser,url) {
  const sizes=[
    {name:'emoji-short-phone',width:320,height:568,touch:true},
    {name:'emoji-notched-phone',width:390,height:844,touch:true,insets:{top:47,bottom:34,left:0,right:0}},
    {name:'emoji-desktop',width:1440,height:900},
  ];
  for(const c of sizes) {
    const {page,context,errors,unexpectedRequests}=await createPage(browser,url,c,'host');
    try {
      await page.getByRole('button',{name:'Chat',exact:true}).click();
      const panel=roomPanel(page,{name:'Chat',exact:true});
      await panel.waitFor();
      const input=panel.getByRole('textbox',{name:'Message'});
      const trigger=panel.getByRole('button',{name:'Add emoji',exact:true});
      const emoji='👩🏽‍💻';
      const body='Hi '+emoji+'team!';
      await input.fill('Hi team!');
      await input.evaluate(element=>element.setSelectionRange(3,3));
      await trigger.click();
      const tray=panel.getByRole('group',{name:'Choose an emoji'});
      await tray.waitFor();
      assert.equal(await trigger.getAttribute('aria-expanded'),'true');
      await assertReachable(trigger,c.name+' emoji trigger');
      for(const control of [trigger,input,panel.getByRole('button',{name:'Send message',exact:true})]){
        const [box]=await dimensions(control);const [within]=await dimensions(panel);
        assertContained([box],{left:within.x,top:within.y,right:within.right,bottom:within.bottom},c.name+' composer');
        assert.ok(box.height>=44,c.name+' composer touch target');
      }
      assert.equal(await tray.getByRole('button',{name:'Heart',exact:true}).evaluate(el=>el===document.activeElement),true,'opening puts focus in the picker');
      await page.keyboard.press('ArrowRight');
      assert.equal(await tray.getByRole('button',{name:'Fire',exact:true}).evaluate(el=>el===document.activeElement),true,'arrows move palette focus');
      await page.keyboard.press('Escape');
      await tray.waitFor({state:'detached'});
      assert.equal(await panel.count(),1,'Escape closes emoji without closing Chat');
      assert.equal(await trigger.evaluate(el=>el===document.activeElement),true,'Escape returns focus');
      await trigger.click();
      await evidence(page,'web-'+c.name+'-picker');
      await tray.getByRole('button',{name:'Technologist, medium skin tone',exact:true}).click();
      assert.equal(await input.inputValue(),body,'complete emoji inserted at cursor');
      assert.equal(await input.evaluate(el=>el===document.activeElement),true,'focus returns to composer');
      assert.deepEqual(await page.evaluate(()=>window.fixture.sent),[],'emoji selection does not send');
      await panel.getByRole('button',{name:'Send message',exact:true}).click();
      await page.waitForFunction((body)=>window.fixture.sent.includes(body),body);
      assert.deepEqual(await page.evaluate(()=>window.fixture.sent),[body],'same Unicode sequence sent once');
      await panel.getByText(body,{exact:true}).waitFor();
      await evidence(page,'web-'+c.name+'-sent');
      assert.deepEqual(errors,[]);assert.deepEqual(unexpectedRequests,[]);
      console.log('PASS chat emoji '+c.name+': bounds, focus, cursor insertion, whole glyph and one send');
    } catch(error) {await evidence(page,'FAIL-'+c.name,error);recordFailure(c.name,error);}
    finally {await context.close();}
  }
}

async function main() {
  const assets=await buildFixture();
  if(process.argv.includes('--build-only')) {
    console.log('PASS fixture bundle and production Tailwind compilation; browser geometry was not run');return;
  }
  if(process.argv.includes('--smoke')) {
    const {Window}=load('happy-dom');
    for(const rail of ['web','native']) {
      const window=new Window({url:'http://fixture.local/?rail='+rail});
      try {
        const errors=[];window.addEventListener('error',event=>errors.push(event.error?.stack||event.message));
        // React 19's development timing hook is absent in this DOM emulator.
        window.console.timeStamp=()=>{};
        window.document.body.innerHTML='<div id="root"></div>';
        window.eval(assets.js);await new Promise(resolve=>setTimeout(resolve,350));
        assert.ok(window.fixture,rail+' fixture mounted');
        assert.ok(window.document.querySelector(rail==='web'?'main[data-room-phase="connected"]':'[data-native-room] [role="button"]'),rail+' actual component mounted: '+window.document.body.innerHTML.slice(0,1200));
        if(rail==='web')assert.doesNotMatch(window.document.body.textContent,/Web viewers in room|capture protection limited on web/i,'the actual room omits the banner even with a web peer present');
        if(rail==='web')assert.ok(window.document.querySelector('[role="timer"]'),'host fixture must exercise the real always-visible timer badge');
        for(const publishers of [1,2,10,20,30]) {
          window.fixture.configure({publishers});await new Promise(resolve=>setTimeout(resolve,30));
          assert.equal(window.document.querySelectorAll(rail==='web'?'[data-tile]':'[data-testid^="native-tile-"]').length,publishers,rail+' rendered participant count');
        }
        if(rail==='web') {
          window.fixture.expireSession();await new Promise(resolve=>setTimeout(resolve,30));
          const dialog=window.document.querySelector('[aria-label="Session time limit"]');
          assert.ok(dialog,'actual session time-limit dialog opens');
          [...dialog.querySelectorAll('button')].find(button=>button.textContent.includes('Upgrade plan')).click();
          await new Promise(resolve=>setTimeout(resolve,30));
          assert.ok(window.fixture.routes.includes('/feed/sneaky-lynk/billing'),'real upgrade handler navigates to billing boundary');
          window.fixture.expireSession();await new Promise(resolve=>setTimeout(resolve,30));
          [...window.document.querySelector('[aria-label="Session time limit"]').querySelectorAll('button')].find(button=>button.textContent.includes('Leave Lynk')).click();
          await new Promise(resolve=>setTimeout(resolve,30));
          assert.ok(window.fixture.actions.includes('endRoom')&&window.fixture.routes.includes('/feed/messages?tab=lynk'),'real leave handler calls server boundary and exits');
        }
        assert.deepEqual(errors,[],rail+' runtime errors');
      } finally {await window.happyDOM.close()}
    }
    console.log('PASS actual React web/native stage+dock DOM smoke, 1/2/10/20/30 rosters and time-limit handlers; browser geometry was not run');return;
  }
  const server=http.createServer((req,res)=>{
    if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(assets.js)}
    else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(assets.css)}
    else {res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>')}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    // Use the version-matched, Playwright-managed browser. Never fall back to a
    // system executable or change sandbox settings to circumvent a denied run.
    browser=await load('@playwright/test').chromium.launch({headless:true});
    const url='http://127.0.0.1:'+server.address().port;
    const suites={audio:audioRoomCases,audioStage:audioStageCases,chatEmoji:chatEmojiCases,party:partyOfSevenCases,entry:entryIdentityCases,entryCancel:entryCancellationCases,sharing:roomShareCases,connectionStatus:connectionStatusCases,report:roomReportCases,recovery:recoveryCases,prejoin:prejoinCases,preview:livePreviewCases,consent:consentCases,countdown:countdownCases,fill:fillCases,moderation:moderationCases,web:webCases,panels:panelCases,roster:rosterNoticeCases,keyboard:keyboardCase,chrome:browserChromeCase,tiles:tileChromeCases,hostsRail:hostsRailCases,group:groupStageCase,time:timeUpCases,native:nativeCases};
    for(const name of (process.env.LYNK_LAYOUT_SUITES||Object.keys(suites).join(',')).split(','))await suites[name](browser,url);
    assert.equal(failures.length,0,'Rendered regression failures:\n'+JSON.stringify(failures,null,2));
    console.log('PASS all rendered Lynk viewport, room and control layout regressions');
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve))}
}
main().catch(error=>{console.error(error);process.exitCode=1});
