/**
 * The production native room route (default export of
 * features/routes/screens/(protected)/sneaky-lynk/room/[id].tsx) rendered in
 * happy-dom. Entry, prejoin, ServerRoom, RoomLayout, the stage, the roster,
 * the action sheet and the hand queue are the real components. The boundaries
 * are fakes a test controls: the media SDK hook (useVideoRoom), the room and
 * moderation APIs, Supabase realtime, auth, navigation and native modules.
 *
 * The fake useVideoRoom keeps the contract the screen relies on: join()
 * reports refusals through the onError option and returns false, and room
 * state changes arrive as new hook values.
 */
const { bundle, createDom, reactNativeFake, installNativeState } = require("./lynk-boundary-render.cjs");

const ROOM_ID = "11111111-2222-4333-8444-555555555555";
const SCREEN = "./packages/app/features/routes/screens/(protected)/sneaky-lynk/room/[id]";
const LYNK = "./packages/app/features/sneaky-lynk/";

const fakes = {
  "react-native": reactNativeFake,
  "react-native-safe-area-context": `export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});export const SafeAreaView=({children})=>children;`,
  "expo-router": `
    const r=()=>globalThis.__lynkRoom;
    const router={replace:(to)=>r().routes.push(['replace',to]),push:(to)=>r().routes.push(['push',to]),back:()=>r().routes.push(['back'])};
    export const useRouter=()=>router;export const useLocalSearchParams=()=>r().params;export {router};`,
  "@react-navigation/native": `
    const r=()=>globalThis.__lynkRoom;
    const navigation={addListener:(name,listener)=>{r().navigationListeners[name].add(listener);return()=>r().navigationListeners[name].delete(listener)}};
    export const useNavigation=()=>navigation;export const useIsFocused=()=>r().focused;`,
  "react-native-vision-camera": `
    const ok={hasPermission:true,requestPermission:async()=>true};
    export const useCameraPermission=()=>ok;export const useMicrophonePermission=()=>ok;`,
  "react-native-reanimated": `
    const {View,Text}=require('react-native');
    module.exports=globalThis.__lynkInert.module('react-native-reanimated',{default:{View,Text,ScrollView:View}});`,
  "@gorhom/bottom-sheet": `
    import React,{forwardRef,useImperativeHandle} from 'react';
    export default forwardRef(function Sheet({children,index},ref){useImperativeHandle(ref,()=>({snapToIndex(){},close(){},expand(){}}),[]);return index<0?null:<div data-bottom-sheet>{children}</div>});
    export const BottomSheetBackdrop=()=>null;export const BottomSheetView=({children})=><div>{children}</div>;
    export const BottomSheetFlatList=({data,renderItem,keyExtractor,ListEmptyComponent,ListFooterComponent,ListHeaderComponent})=><div>{ListHeaderComponent}{data.length?data.map((item,index)=><div key={keyExtractor(item,index)} data-queue-id={keyExtractor(item,index)}>{renderItem({item,index})}</div>):ListEmptyComponent}{ListFooterComponent}</div>;`,
  "packages/app/components/list": `import React from 'react';export function LegendList({data,renderItem,ListEmptyComponent}){return data.length?data.map((item,index)=><div key={item.id} data-roster-row={item.id}>{renderItem({item,index})}</div>):(ListEmptyComponent??null);}`,
  "packages/app/components/ui/avatar": `import React from 'react';export const Avatar=({uri})=><div data-avatar-uri={uri}/>;`,
  "packages/app/lib/hooks": `const scheme={colors:{primary:'#fff',mutedForeground:'#ccc',border:'#333',accent:'#0ff',destructive:'#f00',secondary:'#111',foreground:'#fff',background:'#000',card:'#111'}};export const useColorScheme=()=>scheme;`,
  "packages/app/lib/stores/auth-store": `
    import {create} from 'zustand';
    export const useAuthStore=create(()=>({user:{id:'me',authId:'me',username:'host_me',name:'Host Me'},isAuthenticated:true,_hasHydrated:true,authStatus:'authenticated'}));
    // Count live subscriptions so a test can prove the screen releases them.
    const subscribe=useAuthStore.subscribe;let live=0;
    useAuthStore.subscribe=(listener)=>{live++;const stop=subscribe(listener);let open=true;return()=>{if(open){open=false;live--;}stop()}};
    useAuthStore.liveSubscriptions=()=>live;
    globalThis.__lynkStores.auth=useAuthStore;globalThis.__lynkStores.authInitial=useAuthStore.getState();`,
  "packages/app/lib/stores/ui-store": `
    import {create} from 'zustand';
    export const useUIStore=create(()=>({showToast:(...args)=>globalThis.__lynkRoom.toasts.push(args)}));`,
  "packages/app/lib/stores/sneaky-lynk-capture-store": `const s={pulseUserIds:{}};export const useSneakyLynkCaptureStore=(select)=>select(s);`,
  "packages/app/lib/hooks/use-verified-gate": `const gate=(_reason,run)=>{run();return true};export const useVerifiedGate=()=>gate;`,
  "packages/app/lib/auth/verified-only-prompt": `export const readAdmissionRefusal=()=>null;`,
  "packages/app/lib/subscription/use-entitlements": `const value={entitlements:{planKey:'dvnt_vip',sessionMinutes:30},isLoading:false};export const useEntitlements=()=>value;`,
  "packages/app/lib/branding/lynk-branding": `export const getLynkDisplayName=()=>'Lynk';`,
  "packages/app/lib/deep-linking/share-link": `export const shareUrl=async(...args)=>{globalThis.__lynkRoom.shares.push(args);return 'shared'};`,
  "packages/app/lib/api/auth-helper": `export const getCurrentUserAuthId=async()=>'me';`,
  "packages/app/lib/supabase/client": `
    const r=()=>globalThis.__lynkRoom;
    export const supabase={removeChannel:(channel)=>{r().channels.delete(channel)},from:(table)=>({insert:async(row)=>{r().inserts.push({table,row});return {error:null}}})};`,
  "packages/app/lib/supabase/realtime": `
    const r=()=>globalThis.__lynkRoom;
    export function freshChannel(name){const channel={name,handlers:[],on(event,filter,handler){channel.handlers.push({event,filter,handler});return channel},subscribe(){r().channels.add(channel);return channel}};return channel}`,
  "packages/app/features/video": `
    import {create} from 'zustand';
    const r=()=>globalThis.__lynkRoom;
    const log=(...entry)=>r().mediaLog.push(entry);
    const store=create(()=>({
      isAdmitted:false,isEjected:false,room:null,localUser:null,participants:[],connectionState:{status:'connecting'},
      isMicOn:true,isCameraOn:true,isLive:false,hostMuteLocked:false,rosterReady:true,rosterError:null,serverEndsAt:null,
      cameraTrack:null,isFrontCamera:true,captureError:null,
      setCameraEnabled:async(value)=>{log('camera',value);store.setState({isCameraOn:value});return true},
      setMicEnabled:async(value)=>{log('mic',value);store.setState({isMicOn:value});return true},
      join:async(options)=>{log('join',options);return r().join(options)},
      leave:async()=>{log('leave')},notifyRoomEnded:()=>log('notifyRoomEnded'),switchCamera:async()=>log('switchCamera'),retryCapture:()=>log('retryCapture'),
    }));
    globalThis.__lynkStores.videoRoom=store;globalThis.__lynkStores.videoRoomInitial=store.getState();
    export function useVideoRoom(options){r().videoRoomOptions=options;return store();}`,
  "packages/app/features/video/api": `
    const r=()=>globalThis.__lynkRoom;
    const call=(method)=>async(params,options)=>r().moderate(method,params,options);
    export const videoApi={changeRole:call('changeRole'),kickUser:call('kickUser'),mutePeer:call('mutePeer'),unmutePeer:call('unmutePeer'),
      muteAll:(roomId,options)=>r().moderate('muteAll',{roomId},options),unmuteAll:(roomId,options)=>r().moderate('unmuteAll',{roomId},options),
      subscribeToMembers:(roomId,onChange,options)=>{r().members={roomId,onChange,options};return()=>{r().members=null}}};`,
  "packages/app/features/sneaky-lynk/api/room-entry-identity": `export const getRoomEntryIdentity=async(id,options)=>globalThis.__lynkRoom.identity(id,options);`,
  "packages/app/features/sneaky-lynk/hooks/useRoomHeartbeat": `export const useRoomHeartbeat=()=>{};`,
  "packages/app/features/sneaky-lynk/session/useRoomSession": `
    const session={state:'live',endReason:null};
    export function useRoomSession(_status,options){globalThis.__lynkRoom.sessionOptions=options;return session;}`,
  "packages/app/features/sneaky-lynk/ui/RoomConnectionNotice": `export const RoomConnectionNotice=()=>null;`,
  "packages/app/features/sneaky-lynk/ui/CaptureErrorBanner": `export const CaptureErrorBanner=()=>null;`,
  "packages/app/features/sneaky-lynk/ui/RoomVideo": `export const RoomVideo=()=>null;`,
  "packages/app/features/sneaky-lynk/ui": `
    import React from 'react';
    export {RoomStage} from '${LYNK}ui/RoomStage';
    // The view store and conference layers are outside this fixture; the stage itself is real.
    export {RoomStage as ConnectedRoomStage} from '${LYNK}ui/RoomStage';
    export {VideoGrid} from '${LYNK}ui/VideoGrid';
    export {ParticipantActions} from '${LYNK}ui/ParticipantActions';
    export {RoomParticipantsSheet} from '${LYNK}ui/RoomParticipantsSheet';
    export {HandQueueSheet} from '${LYNK}ui/HandQueueSheet';
    export const REACTION_EMOJIS=[];
    export const ChatSheet=()=>null;export const RemoteAudioLayer=()=>null;
    export function ControlsBar({onLeave,onToggleHand,disabled}){return <div data-controls>{!disabled&&onToggleHand?<button aria-label="Raise hand" onClick={onToggleHand}/>:null}<button aria-label="Leave from controls" onClick={onLeave}/></div>}
    export function EjectModal({visible,kind,onDismiss}){return visible?<div role="alertdialog" data-eject={kind??''}>You were removed<button aria-label="Dismiss removal" onClick={onDismiss}/></div>:null}`,
  "packages/app/features/sneaky-lynk": `
    import React from 'react';
    const r=()=>globalThis.__lynkRoom;
    export {getSneakyUserLabel,normalizeSneakyAnonLabel} from '${LYNK}ui/user-labels';
    export {useRoomStore} from '${LYNK}stores/room-store';
    const history={endRoom:(...args)=>r().history.push(args)};
    export const useLynkHistoryStore=(select)=>select(history);
    export const sneakyLynkApi={getRoomById:(...args)=>r().lookup(...args),leaveRoom:async(...args)=>{r().leaves.push(args);return {ok:true}},
      endRoom:async(...args)=>{r().ends.push(args);if(r().endGate)await r().endGate;return {ok:true}},toggleHand:async(...args)=>{r().hands.push(args);return {ok:true}}};
    export function useEventLynkWaitingRoom(options){r().waiting=options;return {status:r().waitingStatus,event:{ticketIsSeat:false},retry(){},cancel(){r().waitingCancels++}}}
    export function RoomJoinErrorSheet({error,onRetry}){return error?<div role="alert" data-join-error={error.reason}>{error.title}<button aria-label="Retry joining" onClick={onRetry}/></div>:null}
    export function RoomFullSheet({visible}){return visible?<div data-room-full/>:null}
    export const CaptureNotificationBanner=()=>null;
    const capture={notifyLocalScreenshot(){}};export const useSneakyLynkCaptureBroadcast=()=>capture;
    export const useSneakyLynkCaptureProtection=()=>{};
    const reactions={reactions:[],sendReaction(){}};export const useRoomReactions=()=>reactions;export const GPU_REACTION_CAP=6;
    export const SneakySubscriptionModal=()=>null;`,
};

const realModule = (key) => key.startsWith("packages/app/features/sneaky-lynk/") ||
  key.startsWith("packages/app/features/routes/stores/") ||
  key === "packages/app/features/routes/screens/(protected)/sneaky-lynk/room/[id]" ||
  ["packages/app/lib/user-label", "packages/app/lib/stores/scoped-store", "packages/app/lib/video/host-mute", "packages/app/lib/stores/deep-link-store"].includes(key);

const stores = globalThis.__lynkStores ??= {};
let compiled;
async function compile() {
  compiled ??= bundle({ entry: `export {default as Screen} from '${SCREEN}';`, real: realModule, fakes });
  return compiled;
}

const participant = (index, role = "participant", extra = {}) => ({
  userId: `guest-${index}`, role, username: `Person ${index}`, displayName: `Person ${index}`, isMicOn: true, isCameraOn: false, ...extra,
});

/**
 * Render the route. Returns the DOM helpers, the fixture state `r` and
 * helpers to admit, emit realtime rows and update SDK state.
 */
async function renderNativeRoom({ room = {}, role = "host", participants, identity = { kind: "choice" } } = {}) {
  const native = installNativeState();
  const r = globalThis.__lynkRoom = {
    params: { id: ROOM_ID }, focused: true, navigationListeners: { blur: new Set(), focus: new Set() },
    routes: [], toasts: [], shares: [], inserts: [], history: [], leaves: [], ends: [], hands: [],
    mediaLog: [], lookups: [], channels: new Set(), members: null, waiting: null, waitingStatus: "waiting", waitingCancels: 0,
    moderation: [], dispatched: [], role,
    roomRow: { id: ROOM_ID, title: "Friday Lynk", status: "open", isLive: true, hasVideo: true, isPublic: true, createdAt: "2026-12-09T10:00:00Z", host: { id: "me", username: "host_me", displayName: "Host Me", avatar: "" }, ...room },
    participants: participants ?? [participant(1, "co-host"), participant(2, "moderator"), participant(3), participant(4)],
  };
  r.lookup = async (id, options) => { r.lookups.push({ id, options }); return r.lookupAnswer ? r.lookupAnswer(r.lookups.length, id) : r.roomRow; };
  r.identity = async () => identity;
  r.admit = (patch = {}) => r.videoRoom.setState({
    isAdmitted: true, room: { id: ROOM_ID, status: "open", title: r.roomRow.title, isPublic: true }, localUser: { id: "me", role: r.role, username: "host_me" },
    participants: r.participants, connectionState: { status: "connected" }, isLive: true, ...patch,
  });
  r.join = async (options) => { if (!options.isCurrent()) return false; r.admit(); return true; };
  r.moderate = async (method, params, options) => {
    if (typeof options?.isCurrent !== "function") throw new Error(`${method} called without a currency guard`);
    r.moderation.push({ method, params });
    if (r.moderationGate) await r.moderationGate;
    if (!options.isCurrent()) return { ok: false };
    r.dispatched.push({ method, params });
    if (r.responseGate) await r.responseGate;
    if (r.moderationFailure === "throw") throw new Error("SECRET backend failure");
    return r.moderationFailure ? { ok: false, error: { message: "SECRET backend failure" } } : { ok: true };
  };

  const quiet = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = () => {};
  const { exports, inertCalls } = await compile();
  r.auth = stores.auth; r.videoRoom = stores.videoRoom;
  r.auth.setState(stores.authInitial, true);
  r.videoRoom.setState(stores.videoRoomInitial, true);
  const dom = await createDom();
  const h = {
    ...dom, r, native, inertCalls, ROOM_ID,
    render: () => dom.act(() => dom.root.render(dom.React.createElement(exports.Screen))),
    setRoom: (patch) => dom.act(() => r.videoRoom.setState(patch)),
    emitRoomRow: (row) => dom.act(() => {
      for (const channel of [...r.channels]) for (const { filter, handler } of channel.handlers) {
        if (filter?.table === "video_rooms") handler({ new: row });
      }
    }),
    emitMembers: (members) => dom.act(() => r.members?.options?.onSync?.(members)),
    alert: () => native.alerts.at(-1),
    pressAlert: (text) => dom.act(() => native.alerts.at(-1).buttons.find((button) => button.text === text).onPress?.()),
    longPress: (element) => dom.act(() => { if (!element?.__rn?.onLongPress) throw new Error("Element has no long-press action"); element.__rn.onLongPress(); }),
    joinFromPrejoin: async () => { await h.render(); await h.click(h.byLabel("Join Lynk")); },
    close: async () => { await dom.close(); Object.assign(console, quiet); },
    mediaBeforeJoin: () => { const at = r.mediaLog.findIndex((entry) => entry[0] === "join"); return at < 0 ? null : r.mediaLog.slice(0, at); },
  };
  return h;
}

module.exports = { renderNativeRoom, participant, ROOM_ID };
