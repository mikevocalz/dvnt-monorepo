#!/usr/bin/env node
/**
 * The production native room route (default export of
 * features/routes/screens/(protected)/sneaky-lynk/room/[id].tsx) rendered in
 * happy-dom, from entry through pre-join into the live room, to check wiring
 * that used to be asserted on source text:
 *   - the live room passes captureBroadcast.notifyLocalScreenshot to
 *     useSneakyLynkCaptureProtection, so an OS screenshot reaches the room;
 *   - it mounts RoomStage with every participant; remote audio plays through
 *     the Fishjam conference (docs/adr/005), so no MoQ RemoteAudioLayer;
 *   - it shows no removed platform warning.
 * react-native, Expo, the SDKs, services and the Lynk UI leaves are replaced at
 * the import boundary. Modules not listed below get an inert stub, so this is a
 * wiring check of the screen's own code, not of native rendering or media.
 *
 * Run: LYNK_PROBE_DEPS=<lynk-layout fixture> node scripts/test-lynk-native-room-wiring-dom.cjs
 */
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const deps = [process.env.LYNK_PROBE_DEPS || ROOT, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
const resolve = (name) => require.resolve(name, { paths: deps });
const ROUTE = path.join(ROOT, 'packages/app/features/routes/screens/(protected)/sneaky-lynk/room/[id].tsx');

// Pure modules the screen's own logic depends on run for real.
const REAL = new Set([
  '@dvnt/app/features/sneaky-lynk/ui/moderation-permissions',
  '@dvnt/app/features/sneaky-lynk/errors',
  '@dvnt/app/features/sneaky-lynk/room-entry-status',
  '@dvnt/app/features/sneaky-lynk/room-links',
  '@dvnt/app/features/sneaky-lynk/room-entry-auth',
  '@dvnt/app/features/sneaky-lynk/room-sharing',
  '@dvnt/app/features/sneaky-lynk/session/machine',
  '@dvnt/app/features/sneaky-lynk/session/room-admission-lock',
  '@dvnt/app/features/sneaky-lynk/ui/event-waiting-copy',
  '@dvnt/app/lib/video/host-mute',
  // The report row and its toast run for real against the faked client below.
  '@dvnt/app/features/sneaky-lynk/api/report-room',
  '@dvnt/app/features/sneaky-lynk/api/report-room-toast',
  '@dvnt/app/features/sneaky-lynk/hooks/heartbeat-gate',
]);

// Fakes whose values drive what the screen renders.
const FAKES = {
  'react-native': `
    import React from 'react';
    const f = globalThis.__nativeRoom;
    const View = ({ children, accessibilityRole, accessibilityLabel, testID }) => <div role={accessibilityRole} aria-label={accessibilityLabel} data-testid={testID}>{children}</div>;
    export { View };
    export const Text = ({ children }) => <span>{children}</span>;
    export const ScrollView = View, KeyboardAvoidingView = View, SafeAreaView = View;
    export const Pressable = ({ children, onPress, accessibilityLabel, disabled }) => <button aria-label={accessibilityLabel} disabled={!!disabled} onClick={onPress}>{typeof children === 'function' ? children({ pressed: false }) : children}</button>;
    export const TouchableOpacity = Pressable;
    export const ActivityIndicator = ({ accessibilityLabel }) => <div role="progressbar" aria-label={accessibilityLabel} />;
    export const Switch = ({ value, onValueChange, accessibilityLabel }) => <input type="checkbox" aria-label={accessibilityLabel} checked={!!value} onChange={(e) => onValueChange(e.currentTarget.checked)} />;
    export const Modal = ({ visible, children }) => (visible ? <div role="dialog">{children}</div> : null);
    export const Image = () => null;
    export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
    export const Alert = { alert: (...args) => f.alerts.push(args) };
    export const Linking = { openSettings: async () => {}, openURL: async () => {} };
    export const BackHandler = { addEventListener: () => ({ remove() {} }) };
    export const Platform = { OS: 'ios', select: (o) => o.ios ?? o.default };
    export const StyleSheet = { create: (s) => s, absoluteFill: {}, absoluteFillObject: {}, flatten: (s) => s };
    export const useWindowDimensions = () => ({ width: 390, height: 844 });
    export const Dimensions = { get: () => ({ width: 390, height: 844 }) };
  `,
  'react-native-safe-area-context': `export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });`,
  'expo-router': `const f = globalThis.__nativeRoom; const router = { replace: (p) => f.routes.push(p), push: (p) => f.routes.push(p), back() {} };
    export const useRouter = () => router; export const useLocalSearchParams = () => f.params;`,
  '@react-navigation/native': `const nav = { addListener: () => () => {} }; export const useIsFocused = () => true; export const useNavigation = () => nav;`,
  'react-native-vision-camera': `const allowed = { hasPermission: true, requestPermission: async () => true };
    export const useCameraPermission = () => allowed; export const useMicrophonePermission = () => allowed;`,
  'react-native-moq': `export const useCamera = () => ({ track: null }); export const useMicrophone = () => ({ track: null });`,
  '@dvnt/app/lib/stores/auth-store': `import { useSyncExternalStore } from 'react'; const f = globalThis.__nativeRoom;
    export const useAuthStore = (select) => useSyncExternalStore(() => () => {}, () => select(f.auth), () => select(f.auth));
    useAuthStore.getState = () => f.auth; useAuthStore.subscribe = () => () => {};`,
  '@dvnt/app/lib/stores/ui-store': `const f = globalThis.__nativeRoom; const state = { showToast: (...a) => f.toasts.push(a) }; export const useUIStore = (select) => select(state);`,
  '@dvnt/app/lib/hooks/use-verified-gate': `const gate = (_reason, run) => { run(); return true; }; export const useVerifiedGate = () => gate;`,
  '@dvnt/app/lib/stores/deep-link-store': `export const useDeepLinkStore = { getState: () => ({ pendingLink: null, setPendingLink() {} }) };`,
  '@dvnt/app/features/sneaky-lynk/api/room-entry-identity': `export const getRoomEntryIdentity = async () => ({ kind: 'choice' });`,
  '@dvnt/app/lib/subscription/use-entitlements': `export const useEntitlements = () => ({ entitlements: { planKey: 'free', sessionMinutes: 5, maxParticipants: 5 }, isLoading: false, isError: false, refetch() {} });`,
  '@dvnt/app/lib/branding/lynk-branding': `export const getLynkDisplayName = () => 'Sneaky Lynk';`,
  '@dvnt/app/components/layout/screen-shell': `export const DETAIL_HEADER_ROW = 56;`,
  '@dvnt/app/components/error-boundary': `export const ErrorBoundary = ({ children }) => children;`,
  '@dvnt/app/features/sneaky-lynk/session/useRoomSession': `export const useRoomSession = () => ({ state: 'connected' });`,
  // The native room writes its report row itself. The client records inserts
  // and channels; any other use is inert.
  '@dvnt/app/lib/supabase/client': `
    const f = globalThis.__nativeRoom;
    const inert = () => new Proxy(function () {}, { get: (_t, key) => key === 'then' ? undefined : inert(), apply: () => inert() });
    export const supabase = new Proxy({}, { get: (_t, key) =>
      key === 'from' ? (table) => ({ insert: async (row) => { f.reports.push({ table, row }); return { error: f.reportError }; } })
      : key === 'channel' ? (name) => { f.channels.push(name); return inert(); }
      : key === 'functions' ? { invoke: async (name) => { f.channels.push('invoke:' + name); return {}; } }
      : inert() });`,
  '@dvnt/app/lib/api/auth-helper': `export const getCurrentUserAuthId = async () => globalThis.__nativeRoom.auth.user.authId;`,
  '@dvnt/app/features/video': `const f = globalThis.__nativeRoom; export const useVideoRoom = () => f.videoRoom;`,
  '@dvnt/app/features/sneaky-lynk/ui': `
    import React from 'react'; const f = globalThis.__nativeRoom;
    export function RoomStage(props) { f.stageProps = props; return <div data-room-stage>{props.participants.map((p) => <div key={p.id} data-participant={p.id} />)}</div>; }
    export const ConnectedRoomStage = RoomStage;
    export function RemoteAudioLayer(props) { f.audioLayers.push(props.participants.map((p) => p.id)); return <div data-remote-audio />; }
    const Stub = ({ children }) => <>{children ?? null}</>;
    export const VideoGrid = Stub, ParticipantActions = () => null, ControlsBar = (props) => <div data-controls><button aria-label="Report this room" onClick={props.onReport} /></div>, EjectModal = () => null, ChatSheet = () => null, RoomParticipantsSheet = () => null, HandQueueSheet = () => null;
    export const REACTION_EMOJIS = [];
  `,
  '@dvnt/app/features/sneaky-lynk': `
    import { useSyncExternalStore } from 'react'; const f = globalThis.__nativeRoom;
    const noop = () => {};
    export const useSneakyLynkCaptureBroadcast = (options) => { f.captureBroadcastOptions.push(options); return f.captureBroadcast; };
    export const useSneakyLynkCaptureProtection = (onScreenshot) => { f.protection.push(onScreenshot); };
    const roomStore = { isHandRaised: false, raisedHands: {}, raisedHandOrder: [], isChatOpen: false, isHandQueueOpen: false, showEjectModal: false, ejectPayload: null, listeners: [],
      setIsHandRaised: noop, setRaisedHand: noop, setRaisedHands: noop, clearRaisedHands: noop, setActiveSpeakerId: noop, openChat: noop, closeChat: noop, openHandQueue: noop, closeHandQueue: noop, showEject: noop, hideEject: noop, reset: noop };
    export const useRoomStore = (select) => (select ? select(roomStore) : roomStore); useRoomStore.getState = () => roomStore;
    const history = { endRoom: noop }; export const useLynkHistoryStore = (select) => select(history);
    export const sneakyLynkApi = { getRoomById: async (id) => ({ id, title: 'Friday friends', status: 'open', hasVideo: true, isLive: true }), leaveRoom: async () => ({ ok: true }), endRoom: async () => ({ ok: true }) };
    export const useEventLynkWaitingRoom = () => ({ status: 'idle', event: { ticketIsSeat: false }, retry: noop, cancel: noop });
    export const useRoomReactions = () => ({ reactions: [], sendReaction: noop }); export const GPU_REACTION_CAP = 8;
    export const getSneakyUserLabel = (u) => u?.displayName || u?.username || ''; export const normalizeSneakyAnonLabel = (l) => l;
    export const RoomJoinErrorSheet = () => null, RoomFullSheet = () => null, CaptureNotificationBanner = () => null, SneakySubscriptionModal = () => null;
  `,
};

// Everything else imported from outside the screen is an inert stub with the
// names the screen imports: components render their children, other values are
// callable, chainable and awaitable. esbuild reports the missing names, and the
// build is repeated with them, so no list of imports is copied by hand.
const stubNames = new Map();
const stubModule = (name) => `
  import React from 'react';
  const component = function Stub({ children }) { return React.createElement(React.Fragment, null, typeof children === 'function' ? null : children ?? null); };
  const inert = () => new Proxy(function () {}, {
    get: (_t, key) => key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* () {} : inert(),
    apply: () => inert(),
  });
  ${[...(stubNames.get(name) || [])].map((n) => `export const ${n} = ${/^[A-Z]/.test(n) && (/lucide/.test(name) || !/^[A-Z0-9_]+$/.test(n)) ? 'component' : 'inert()'};`).join('\n')}
  export default component;
`;

(async () => {
  const { Window } = await import(resolve('happy-dom'));
  const window = new Window({ url: 'https://fixture.invalid/' });
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const React = require(resolve('react'));
  const { createRoot } = require(resolve('react-dom/client'));
  const localUser = { id: 'host-user', authId: 'host-auth', username: 'host', displayName: 'Host', avatar: '', isVerified: true };
  const peers = ['guest-1', 'guest-2', 'guest-3'].map((id) => ({ userId: id, username: id, displayName: id, role: 'participant', isCameraOn: false, isMicOn: true }));
  const f = global.__nativeRoom = {
    params: { id: 'room-1', hasVideo: '1' },
    auth: { user: localUser, isAuthenticated: true, _hasHydrated: true, authStatus: 'authenticated' },
    routes: [], toasts: [], alerts: [], reports: [], channels: [], reportError: null, audioLayers: [], protection: [], captureBroadcastOptions: [], screenshots: [],
    captureBroadcast: { notifyLocalScreenshot: (...args) => f.screenshots.push(args) },
    videoRoom: {
      localUser: { id: 'host-user', username: 'host', displayName: 'Host', role: 'host', isAnonymous: false },
      room: { id: 'room-1', title: 'Friday friends', status: 'open' }, participants: peers,
      isAdmitted: true, isLive: true, isEjected: false, isMicOn: false, isCameraOn: false, isFrontCamera: true, hostMuteLocked: false,
      connectionState: { status: 'connected' }, serverEndsAt: null, rosterReady: true, rosterError: null, captureError: null, cameraTrack: null,
      join: async () => true, leave: async () => {}, retryCapture() {}, switchCamera() {}, notifyRoomEnded() {},
      setMicEnabled: async () => true, setCameraEnabled: async () => true,
    },
  };
  const build = () => require(resolve('esbuild')).build({
    entryPoints: [ROUTE], bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } }, logLevel: 'silent',
    plugins: [{ name: 'native-room-boundaries', setup(build) {
      build.onResolve({ filter: /^(react|react\/jsx-runtime|react-dom.*)$/ }, ({ path: name }) => ({ path: resolve(name), external: true }));
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point' || args.path.startsWith('.')) return undefined;
        if (Object.hasOwn(FAKES, args.path)) return { path: args.path, namespace: 'fake' };
        if (REAL.has(args.path)) return build.resolve('./' + args.path.slice('@dvnt/app/'.length), { resolveDir: path.join(ROOT, 'packages/app'), kind: args.kind });
        return { path: args.path, namespace: 'stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'fake' }, ({ path: name }) => ({ loader: 'jsx', contents: FAKES[name], resolveDir: ROOT }));
      build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path: name }) => ({ loader: 'jsx', contents: stubModule(name), resolveDir: ROOT }));
    } }],
  });
  let bundle;
  for (let attempt = 0; !bundle; attempt++) {
    try { bundle = await build(); } catch (error) {
      const missing = (error.errors || []).map((e) => /No matching export in "stub:(.+)" for import "(.+)"/.exec(e.text)).filter(Boolean);
      if (!missing.length || attempt > 4) throw error;
      for (const [, mod, name] of missing) stubNames.set(mod, new Set([...(stubNames.get(mod) || []), name]));
    }
  }
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, loaded, loaded.exports);
  const Screen = loaded.exports.default;
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  const act = (fn) => React.act(async () => { await fn(); });
  const tick = () => act(() => new Promise((r) => setTimeout(r, 20)));
  const waitFor = async (check, label) => { const end = Date.now() + 4000; while (!check()) { if (Date.now() > end) throw new Error('Timed out: ' + label + '\n' + node.innerHTML.slice(0, 1500)); await tick(); } };
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => { errors.push(args.map(String).join(' ')); };
  try {
    await act(() => root.render(React.createElement(Screen)));
    await waitFor(() => node.querySelector('button[aria-label="Join Lynk"]'), 'pre-join screen');
    assert.equal(f.protection.length, 0, 'pre-join is not the room: no capture listener yet');
    await act(() => node.querySelector('button[aria-label="Join Lynk"]').click());
    await waitFor(() => node.querySelector('[data-room-stage]'), 'live room stage');

    // Capture: the protection hook receives the broadcast's screenshot notifier.
    assert.ok(f.captureBroadcastOptions.some((o) => o.roomId === 'room-1' && o.localUserId === 'host-user'), 'the capture broadcast is scoped to this room and person');
    assert.ok(f.protection.length > 0, 'the live room installs capture protection');
    const onScreenshot = f.protection.at(-1);
    assert.equal(onScreenshot, f.captureBroadcast.notifyLocalScreenshot, 'protection calls captureBroadcast.notifyLocalScreenshot');
    onScreenshot();
    assert.equal(f.screenshots.length, 1, 'an OS screenshot reaches the room broadcast');

    // Media: every participant reaches the stage. Audio is the conference's.
    const everyone = ['host-user', ...peers.map((p) => p.userId)];
    assert.deepEqual([...node.querySelectorAll('[data-participant]')].map((e) => e.getAttribute('data-participant')).sort(), [...everyone].sort(), 'RoomStage gets every participant');
    assert.equal(f.stageProps.isHost, true);
    assert.equal(node.querySelector('[data-remote-audio]'), null, 'no MoQ RemoteAudioLayer');
    assert.deepEqual(f.audioLayers, [], 'RemoteAudioLayer is never rendered');
    assert.doesNotMatch(node.textContent, /Web viewers in room|capture protection limited on web/i, 'no removed platform warning');

    // Report: the native room files the same row the web room files
    // (scripts/test-lynk-room-wiring-dom.cjs) and touches no room channel.
    const channelsBefore = f.channels.length;
    await act(() => node.querySelector('[data-controls] button[aria-label="Report this room"]').click());
    await waitFor(() => f.reports.length === 1 && f.toasts.length > 0, 'native report');
    assert.deepEqual(JSON.parse(JSON.stringify(f.reports)), [{ table: 'reports_video_rooms', row: {
      room_id: 'room-1', reporter_id: 'host-auth', reason: 'in_room_report', details: 'Reported from active Lynk room: Friday friends' } }]);
    assert.equal(f.channels.length, channelsBefore, 'a report opens no channel and calls no edge function');
    assert.equal(f.toasts.at(-1)[0], 'success');
    assert.deepEqual(f.toasts.at(-1).slice(0, 3), ['success', 'Report sent', 'Our safety team will review this Lynk.']);
    // A server failure shows the glossary line, never the database message.
    f.reportError = { message: 'SECRET insert failure' };
    const toastsBefore = f.toasts.length;
    await act(() => node.querySelector('[data-controls] button[aria-label="Report this room"]').click());
    await waitFor(() => f.reports.length === 2 && f.toasts.length > toastsBefore, 'native report failure');
    assert.deepEqual(f.toasts.at(-1).slice(0, 3), ['error', 'Report not sent', 'Check your connection and try again.']);
    assert.doesNotMatch(JSON.stringify(f.toasts), /SECRET/);
    f.reportError = null;
    console.log('PASS native room: pre-join to live room, capture protection wired to notifyLocalScreenshot, RoomStage receives all 4 participants with no MoQ audio layer, no platform warning, report files the shared reports_video_rooms row without a channel. Boundaries are fakes; no device, native renderer or media.');
  } finally {
    await act(() => root.unmount());
    console.error = originalError;
    await window.happyDOM.close();
  }
  const unexpected = errors.filter((e) => !/act\(|not wrapped in act/.test(e));
  if (unexpected.length) console.log('console.error during render (not failing):\n' + unexpected.slice(0, 5).join('\n'));
})().catch((error) => { console.error(error); process.exitCode = 1; });
