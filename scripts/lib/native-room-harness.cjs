/**
 * Shared happy-dom harness for the native Sneaky Lynk room screen.
 *
 * Bundles the real route module
 * packages/app/features/routes/screens/(protected)/sneaky-lynk/room/[id].tsx
 * (and the real useVideoRoom hook) with esbuild. Platform and network modules
 * are replaced at the module boundary by recording fakes: react-native,
 * expo-router, @react-navigation/native, vision-camera, react-native-moq, the
 * MoQ broadcast hook, the Supabase client and realtime channels, videoApi,
 * sneakyLynkApi, the auth and toast stores, audio session and entitlements.
 * Every other third-party package becomes an inert stub. Timers and Date inside
 * the bundle run on a fake clock that tests advance explicitly.
 *
 * Tests drive the screen through what a person does (press a labelled control,
 * background the app, switch accounts) and through what the server does
 * (resolve a join, emit a realtime row). They assert on rendered text and on
 * the calls the fakes recorded. Nothing here reaches a device, relay or server.
 *
 * API (keep stable; other lanes import it):
 *   const harness = await createNativeRoomHarness(options?)
 *   harness.render() / rerender() / unmount() / dispose()
 *   harness.text(), harness.query(label, { within }?), harness.press(label, { within }?), harness.has(label, { within }?)
 *   harness.setAccount(id|null), harness.setAppState(state), harness.blur(), harness.focus()
 *   harness.advance(ms), harness.flush(), harness.act(fn)
 *   harness.emitPostgres(channelPrefix, row), harness.emitMember(member, eventType),
 *   harness.emitRoomEvent(event), harness.joinWith(handler), harness.deferred()
 *   harness.renderHook(props) -> { current(), rerender(props), unmount() }
 *   harness.enterRoom({ camera, microphone, anonymous }), harness.watchCommittedText() -> { stop() }
 *   harness.fireLayout({ height, width = 390, x = 0, y = 0, match = (node) => true }) -> count
 *   bundledExportNames(file) -> export names of a module, read from esbuild's metafile
 *   harness.f (raw fixture state: calls, broadcasts, channels, toasts, alerts ...)
 */
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const routeFile = path.join(repoRoot, 'packages/app/features/routes/screens/(protected)/sneaky-lynk/room/[id].tsx');
const hookFile = path.join(repoRoot, 'packages/app/features/video/hooks/useVideoRoom.ts');

function dependencyPaths() {
  const paths = [];
  if (process.env.LYNK_PROBE_DEPS) paths.push(process.env.LYNK_PROBE_DEPS);
  for (const entry of (process.env.NODE_PATH || '').split(path.delimiter)) if (entry) paths.push(entry);
  paths.push(repoRoot);
  return paths;
}
const resolveDependency = (name) => require.resolve(name, { paths: dependencyPaths() });
const loadDependency = (name) => require(resolveDependency(name));

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

// ── Boundary fakes (bundled as plain JS; they read globalThis.__nativeRoomHarness) ──

// Any property of `fallback` is an inert component that renders its children,
// so `import { AnyIcon } from 'stubbed-package'` works without a name list.
const FALLBACK = `
const React = require('react');
function inert(name) {
  const component = function InertStub(props) {
    if (!props || typeof props !== 'object') return null;
    return typeof props.children === 'function' ? null : (props.children ?? null);
  };
  component.displayName = name;
  return component;
}
const cache = new Map();
const fallback = new Proxy(Object.create(null), { get(_, key) {
  if (typeof key !== 'string') return undefined;
  if (key === 'then' || key === '__esModule') return undefined;
  if (!cache.has(key)) cache.set(key, inert(key));
  return cache.get(key);
} });
function withFallback(exportsObject) {
  Object.setPrototypeOf(exportsObject, fallback);
  Object.defineProperty(exportsObject, '__esModule', { value: true });
  if (!('default' in exportsObject)) exportsObject.default = exportsObject;
  return exportsObject;
}
`;

const FAKES = {
  stub: `${FALLBACK} module.exports = withFallback({});`,

  'react-native': `${FALLBACK}
const h = React.createElement; const f = globalThis.__nativeRoomHarness;
const a11y = (p) => ({
  role: p.accessibilityRole === 'header' ? 'heading' : p.accessibilityRole,
  'aria-label': p.accessibilityLabel, 'aria-live': p.accessibilityLiveRegion,
  'aria-modal': p.accessibilityViewIsModal || undefined, 'data-testid': p.testID,
  'aria-disabled': p.accessibilityState?.disabled || undefined,
  'aria-busy': p.accessibilityState?.busy || undefined,
  'aria-selected': p.accessibilityState?.selected || undefined,
});
const content = (children) => typeof children === 'function' ? children({ pressed: false }) : children;
// View keeps its onLayout handler so a test can report a measured size
// (harness.fireLayout); nothing in happy-dom measures layout by itself.
const View = React.forwardRef((p, ref) => {
  const own = React.useRef(null);
  React.useLayoutEffect(() => {
    if (!own.current) return;
    if (p.onLayout) f.layoutHandlers.set(own.current, p.onLayout); else f.layoutHandlers.delete(own.current);
  });
  React.useLayoutEffect(() => () => { if (own.current) f.layoutHandlers.delete(own.current); }, []);
  const setRef = (node) => {
    if (node) own.current = node;
    if (typeof ref === 'function') ref(node); else if (ref) ref.current = node;
  };
  return h('div', { ref: setRef, ...a11y(p), 'data-onlayout': p.onLayout ? '' : undefined }, content(p.children));
});
const Text = React.forwardRef((p, ref) => h('span', { ref, ...a11y(p), onClick: p.onPress }, p.children));
const Pressable = React.forwardRef((p, ref) => h('div', { ref, ...a11y(p), role: 'button',
  'aria-disabled': p.disabled || p.accessibilityState?.disabled || undefined,
  onClick: p.disabled ? undefined : () => p.onPress?.({ nativeEvent: {} }) }, content(p.children)));
const ActivityIndicator = (p) => h('div', { role: 'progressbar', 'aria-label': p.accessibilityLabel });
const Switch = (p) => h('input', { type: 'checkbox', 'aria-label': p.accessibilityLabel, checked: !!p.value,
  disabled: p.disabled, onChange: (event) => p.onValueChange?.(event.currentTarget.checked) });
const TextInput = React.forwardRef((p, ref) => h('input', { ref, 'aria-label': p.accessibilityLabel, placeholder: p.placeholder,
  value: p.value ?? '', onInput: (event) => p.onChangeText?.(event.currentTarget.value), onChange() {} }));
const Modal = (p) => p.visible === false ? null : h('div', { role: 'dialog' }, p.children);
const Image = (p) => h('img', { alt: p.accessibilityLabel || '' });
const FlatList = React.forwardRef((p, ref) => h('div', { ref }, p.ListHeaderComponent ?? null,
  (p.data || []).length ? (p.data || []).map((item, index) => h(React.Fragment, { key: p.keyExtractor ? p.keyExtractor(item, index) : index }, p.renderItem({ item, index })))
    : (p.ListEmptyComponent ? (typeof p.ListEmptyComponent === 'function' ? h(p.ListEmptyComponent) : p.ListEmptyComponent) : null),
  p.ListFooterComponent ? (typeof p.ListFooterComponent === 'function' ? h(p.ListFooterComponent) : p.ListFooterComponent) : null));
const animation = () => ({ start(callback) { callback?.({ finished: true }); }, stop() {}, reset() {} });
class AnimatedValue { constructor(value) { this._value = value; } setValue(value) { this._value = value; }
  interpolate() { return this; } addListener() { return ''; } removeListener() {} removeAllListeners() {} stopAnimation() {} resetAnimation() {} }
const Animated = { View, Text, ScrollView: View, Image, FlatList, Value: AnimatedValue,
  ValueXY: class extends AnimatedValue { constructor() { super(0); this.x = new AnimatedValue(0); this.y = new AnimatedValue(0); } getLayout() { return {}; } },
  timing: animation, spring: animation, decay: animation, sequence: animation, parallel: animation, stagger: animation,
  loop: animation, delay: animation, event: () => () => {}, add: (a) => a, multiply: (a) => a, diffClamp: (a) => a,
  createAnimatedComponent: (component) => component };
const easingFunction = (x) => x;
const Easing = new Proxy({}, { get: () => (...args) => typeof args[0] === 'function' ? args[0] : easingFunction });
module.exports = withFallback({
  View, Text, Pressable, TouchableOpacity: Pressable, TouchableHighlight: Pressable, TouchableWithoutFeedback: Pressable,
  ScrollView: View, SafeAreaView: View, KeyboardAvoidingView: View, ImageBackground: View, SectionList: FlatList,
  ActivityIndicator, Switch, TextInput, Modal, Image, FlatList, Animated, Easing,
  StyleSheet: { create: (x) => x, flatten: (s) => Object.assign({}, ...[s].flat(Infinity).filter(Boolean)), compose: (a, b) => [a, b],
    absoluteFill: {}, absoluteFillObject: {}, hairlineWidth: 1 },
  Platform: { OS: 'ios', Version: '18.0', isPad: false, isTV: false, select: (o) => ('ios' in o ? o.ios : 'native' in o ? o.native : o.default) },
  Dimensions: { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }), addEventListener: () => ({ remove() {} }) },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  useColorScheme: () => 'dark',
  AppState: { get currentState() { return f.appState; },
    addEventListener(_type, listener) { f.appStateListeners.add(listener); return { remove: () => f.appStateListeners.delete(listener) }; } },
  Alert: { alert: (title, message, buttons, options) => { f.alerts.push({ title, message, buttons: buttons || [], options }); f.record('Alert.alert', title); } },
  Linking: { openSettings: async () => f.record('Linking.openSettings'), openURL: async (url) => f.record('Linking.openURL', url),
    canOpenURL: async () => true, getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) },
  BackHandler: { addEventListener: (_type, listener) => { f.backHandlers.add(listener); return { remove: () => f.backHandlers.delete(listener) }; } },
  AccessibilityInfo: { isReduceMotionEnabled: async () => true, isScreenReaderEnabled: async () => false,
    addEventListener: () => ({ remove() {} }), announceForAccessibility() {} },
  Keyboard: { addListener: () => ({ remove() {} }), dismiss() {} },
  PixelRatio: { get: () => 3, getFontScale: () => 1, roundToNearestPixel: (x) => x },
  I18nManager: { isRTL: false }, NativeModules: {}, UIManager: {}, TurboModuleRegistry: { get: () => null, getEnforcing: () => ({}) },
  NativeEventEmitter: class { addListener() { return { remove() {} }; } removeAllListeners() {} },
  DeviceEventEmitter: { addListener: () => ({ remove() {} }) },
  InteractionManager: { runAfterInteractions: (fn) => { fn?.(); return { cancel() {} }; } },
  LayoutAnimation: { configureNext() {}, create() {}, Presets: {} },
  Share: { share: async () => ({ action: 'dismissedAction' }) }, Vibration: { vibrate() {}, cancel() {} },
  PanResponder: { create: () => ({ panHandlers: {} }) }, Appearance: { getColorScheme: () => 'dark', addChangeListener: () => ({ remove() {} }) },
  findNodeHandle: () => null, processColor: (c) => c, requireNativeComponent: () => View,
});`,

  'expo-haptics': `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const feedback = (name) => (...args) => { f.record('haptics.' + name, ...args); return Promise.resolve(); };
module.exports = withFallback({ impactAsync: feedback('impactAsync'), notificationAsync: feedback('notificationAsync'), selectionAsync: feedback('selectionAsync'),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy', Soft: 'soft', Rigid: 'rigid' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' } });`,

  // Persisted stores (room-view-store) read storage when they are created.
  'react-native-mmkv': `${FALLBACK}
const data = new Map();
module.exports = withFallback({ createMMKV: () => ({ getString: (k) => data.get(k), set: (k, v) => data.set(k, v), remove: (k) => data.delete(k) }) });`,
  'react-native-safe-area-context': `${FALLBACK}
const insets = { top: 0, bottom: 0, left: 0, right: 0 };
module.exports = withFallback({ useSafeAreaInsets: () => insets, useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
  initialWindowMetrics: { insets, frame: { x: 0, y: 0, width: 390, height: 844 } } });`,

  'expo-router': `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const Stack = Object.assign((p) => p.children ?? null, { Screen: () => null });
module.exports = withFallback({ useLocalSearchParams: () => f.params, useGlobalSearchParams: () => f.params,
  useRouter: () => f.router, router: f.router, Stack, usePathname: () => '/sneaky-lynk/room/' + f.params.id, useSegments: () => [],
  useFocusEffect: (effect) => React.useEffect(effect, [effect]) });`,

  '@react-navigation/native': `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const subscribe = (listener) => { f.focusSubscribers.add(listener); return () => f.focusSubscribers.delete(listener); };
module.exports = withFallback({ useIsFocused: () => React.useSyncExternalStore(subscribe, () => f.focused, () => f.focused),
  useNavigation: () => f.navigation, useFocusEffect: (effect) => React.useEffect(effect, [effect]) });`,

  'react-native-vision-camera': `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const permission = (kind) => () => ({ hasPermission: f.permissions[kind], requestPermission: () => f.requestPermission(kind) });
module.exports = withFallback({ useCameraPermission: permission('camera'), useMicrophonePermission: permission('microphone'),
  useCameraDevice: () => null, useCameraDevices: () => [] });`,

  'react-native-moq': `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
function useCamera(options = {}) {
  const enabled = !!options.enabled;
  React.useEffect(() => { if (!enabled) return; f.preview.starts += 1; f.preview.active = true;
    return () => { f.preview.active = false; }; }, [enabled]);
  return React.useMemo(() => ({ kind: 'preview-camera', position: 'front', flip() {} }), []);
}
module.exports = withFallback({ useCamera, useMicrophone: () => ({ kind: 'preview-microphone' }), useVideoPlayer: () => null,
  usePublisher: () => null, useSubscriber: () => null });`,

  // Fishjam WebRTC (WS-1 conference path, useLynkConference.native.ts). The
  // rooms these tests open carry no conference grant, so the SDK stays idle:
  // disconnected, no peers, camera and microphone off. Calls are recorded.
  '@fishjam-cloud/react-native-client': `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const record = (name) => (...args) => { (f.fishjamCalls ||= []).push(args.length ? [name, ...args] : [name]); return Promise.resolve(undefined); };
const connection = { peerStatus: 'idle', reconnectionStatus: 'idle', joinRoom: record('joinRoom'), leaveRoom: record('leaveRoom') };
const peers = { localPeer: null, remotePeers: [] };
// The prejoin preview (useLocalMedia.native.ts) starts the SDK camera directly;
// f.preview counts those starts, as it did for the react-native-moq preview.
const camera = { isCameraOn: false, cameraStream: null, currentCamera: { label: 'front' }, cameraDevices: [],
  selectCamera: record('selectCamera'), toggleCamera: record('toggleCamera'),
  startCamera: (...args) => { f.preview.starts += 1; f.preview.active = true; return record('startCamera')(...args); },
  stopCamera: (...args) => { f.preview.active = false; return record('stopCamera')(...args); } };
const microphone = { isMicrophoneOn: false, toggleMicrophone: record('toggleMicrophone'), startMicrophone: record('startMicrophone'),
  stopMicrophone: record('stopMicrophone') };
module.exports = withFallback({ useConnection: () => connection, usePeers: () => peers, useCamera: () => camera,
  useMicrophone: () => microphone, RTCView: () => null, useVAD: () => ({}),
  Variant: { VARIANT_LOW: 'l', VARIANT_MEDIUM: 'm', VARIANT_HIGH: 'h' } });`,

  'react-native-reanimated': `${FALLBACK}
const RN = require('react-native');
// Layout-animation builders (FadeIn.delay(1).springify()) return one inert
// chain; withTiming-style helpers return the value they were given.
const chain = new Proxy(function chainCall() { return chain; }, {
  get: (target, key) => key === 'then' ? undefined : key === Symbol.toPrimitive ? () => 0 : chain,
});
const passThrough = (value) => value;
const Animated = { View: RN.View, Text: RN.Text, ScrollView: RN.ScrollView, Image: RN.Image, FlatList: RN.FlatList,
  createAnimatedComponent: (component) => component };
const exportsObject = Object.assign({}, Animated, {
  default: Animated,
  useSharedValue: (value) => React.useRef({ value }).current,
  useAnimatedStyle: () => ({}), useAnimatedProps: () => ({}), useDerivedValue: (fn) => ({ value: fn() }),
  useAnimatedRef: () => React.useRef(null), useAnimatedScrollHandler: () => () => {}, useAnimatedReaction() {},
  useReducedMotion: () => true, useFrameCallback: () => ({ setActive() {} }), useEvent: () => () => {},
  runOnJS: (fn) => fn, runOnUI: (fn) => fn, cancelAnimation() {}, measure: () => null, scrollTo() {},
  interpolate: (value) => value, interpolateColor: (_value, _input, output) => output?.[0],
  Extrapolation: { CLAMP: 'clamp', EXTEND: 'extend', IDENTITY: 'identity' }, Extrapolate: { CLAMP: 'clamp' },
  ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
});
// esbuild reads named imports through the prototype chain of a CommonJS module.
Object.setPrototypeOf(exportsObject, new Proxy(Object.create(null), { get: (_, key) =>
  key === 'then' || typeof key !== 'string' ? undefined : /^with[A-Z]/.test(key) ? passThrough : chain }));
Object.defineProperty(exportsObject, '__esModule', { value: true });
module.exports = exportsObject;`,

  nativewind: `${FALLBACK}
const scheme = { colorScheme: 'dark', setColorScheme() {}, toggleColorScheme() {} };
module.exports = withFallback({ useColorScheme: () => scheme, cssInterop: () => {}, remapProps: () => {}, styled: (component) => component, vars: () => ({}) });`,

  '@gorhom/bottom-sheet': `${FALLBACK}
const h = React.createElement;
const Sheet = React.forwardRef(function Sheet(p, ref) {
  React.useImperativeHandle(ref, () => ({ snapToIndex() {}, close() {}, expand() {}, collapse() {}, present() {}, dismiss() {} }), []);
  return p.index === -1 ? null : h('div', { 'data-bottom-sheet': true }, p.children);
});
const List = (p) => h('div', null, (p.data || []).map((item, index) => h(React.Fragment, { key: p.keyExtractor ? p.keyExtractor(item, index) : index }, p.renderItem({ item, index }))),
  (p.data || []).length ? null : (p.ListEmptyComponent ?? null), p.ListFooterComponent ?? null);
module.exports = withFallback({ default: Sheet, BottomSheetModal: Sheet, BottomSheetFlatList: List, BottomSheetBackdrop: () => null,
  BottomSheetModalProvider: (p) => p.children ?? null, BottomSheetView: (p) => h('div', null, p.children), BottomSheetScrollView: (p) => h('div', null, p.children) });`,
};

// Internal app modules that talk to a device, the network or persistence.
// Matched on the absolute source path, so every import style lands here.
const APP_FAKES = [
  [/packages\/app\/lib\/supabase\/client\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ supabase: f.supabase, default: f.supabase });`],
  [/packages\/app\/lib\/supabase\/realtime\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ freshChannel: (name) => f.supabase.channel(name), makeFreshChannel: () => (name) => f.supabase.channel(name),
  bindMessageChanges: () => () => {} });`],
  [/packages\/app\/features\/video\/api\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ videoApi: f.videoApi });`],
  [/packages\/app\/features\/sneaky-lynk\/api\/supabase\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ sneakyLynkApi: f.sneakyLynkApi });`],
  [/packages\/app\/lib\/lynk\/useLynkConference\.native\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
// ConnectedRoomStage hands the stage's receive layers to the conference store.
const conferenceStore = { patch: (next) => { (f.videoLayers ||= []).push(next.videoLayers); } };
module.exports = withFallback({ useLynkConference: (options) => f.useConference(options),
  useLynkConferenceStore: { getState: () => conferenceStore } });`],
  [/packages\/app\/lib\/stores\/auth-store\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const subscribe = (listener) => { f.authSubscribers.add(listener); return () => f.authSubscribers.delete(listener); };
const useAuthStore = (selector = (state) => state) => React.useSyncExternalStore(
  (notify) => subscribe(() => notify()), () => selector(f.auth), () => selector(f.auth));
useAuthStore.getState = () => f.auth;
useAuthStore.subscribe = (listener) => subscribe(listener);
useAuthStore.setState = (patch) => f.setAuth({ ...f.auth, ...(typeof patch === 'function' ? patch(f.auth) : patch) });
module.exports = withFallback({ useAuthStore, waitForRehydration: async () => {}, flushAuthStorage: async () => {} });`],
  [/packages\/app\/lib\/stores\/ui-store\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const state = { showToast: (type, title, message) => { f.toasts.push({ type, title, message }); f.record('toast', type, title, message); } };
const useUIStore = (selector = (s) => s) => selector(state);
useUIStore.getState = () => state; useUIStore.subscribe = () => () => {};
module.exports = withFallback({ useUIStore });`],
  [/packages\/app\/features\/services\/calls\/audioSession\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ audioSession: new Proxy({}, { get: (_, key) => (...args) => f.record('audioSession.' + String(key), ...args) }) });`],
  [/packages\/app\/lib\/subscription\/use-entitlements\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ useEntitlements: () => ({ entitlements: f.entitlements, isLoading: f.entitlementsLoading }), ENTITLEMENTS_QUERY_KEY: ['entitlements'] });`],
  [/packages\/app\/lib\/hooks\/use-verified-gate\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
const guard = (action, run) => { f.record('verifiedGate', action); run(); return true; };
module.exports = withFallback({ useVerifiedGate: () => guard });`],
  [/packages\/app\/features\/sneaky-lynk\/api\/room-entry-identity\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ getRoomEntryIdentity: (id, options) => f.readIdentity(id, options) });`],
  [/packages\/app\/lib\/api\/auth-helper\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ getCurrentUserAuthId: async () => f.auth.user?.authId ?? null, getCurrentUserId: () => f.auth.user?.id ?? null });`],
  [/packages\/app\/lib\/deep-linking\/share-link\.ts$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
module.exports = withFallback({ shareUrl: async (url, options) => { f.record('shareUrl', url, options); return 'dismissed'; } });`],
  [/packages\/app\/lib\/utils\/storage\.ts$/, `${FALLBACK}
const memory = new Map();
module.exports = withFallback({ storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: (k) => { memory.delete(k); } },
  registerUserDataReset: () => () => {}, clearUserDataFromStorage() {}, clearAuthStorage() {} });`],
  [/packages\/app\/features\/sneaky-lynk\/components\/SneakySubscriptionModal\.tsx$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
function SneakySubscriptionModal(props) { f.paywall.push(!!props.visible); return props.visible ? React.createElement('div', { role: 'dialog', 'aria-label': 'Sneaky Lynk plans' }, 'Upgrade to keep going') : null; }
module.exports = withFallback({ SneakySubscriptionModal });`],
  [/packages\/app\/features\/sneaky-lynk\/ui\/ChatSheet\.tsx$/, `${FALLBACK}
const f = globalThis.__nativeRoomHarness;
function ChatSheet(props) { f.chat = { enabled: props.enabled, roomId: props.roomId }; return null; }
module.exports = withFallback({ ChatSheet });`],
  // Narrow barrels to the modules the room actually uses; the rest of each
  // barrel is UI or platform code unrelated to the room screen.
  [/packages\/app\/features\/video\/index\.ts$/, `export * from './types'; export * from './api'; export * from './stores/video-room-store'; export * from './hooks/useVideoRoom';`, 'ts'],
  [/packages\/ui\/src\/index\.ts$/, `export { RoomTimer } from './video/RoomTimer.native';`, 'ts'],
];

const BUNDLED_PACKAGES = /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|react-dom|react-dom\/client|zustand|zustand\/.*)$/;

// NATIVE_ROOM_HARNESS_SOURCE_OVERRIDES='{"<abs source>":"<abs copy>"}' bundles an
// edited copy in place of a source file, so a mutation check never touches the
// working tree.
function applySourceOverrides(build) {
  const overrides = JSON.parse(process.env.NATIVE_ROOM_HARNESS_SOURCE_OVERRIDES || '{}');
  for (const [original, replacement] of Object.entries(overrides)) {
    const escaped = original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    build.onLoad({ filter: new RegExp('^' + escaped + '$') }, () => ({
      contents: require('node:fs').readFileSync(replacement, 'utf8'), resolveDir: path.dirname(original),
      loader: original.endsWith('.tsx') ? 'tsx' : 'ts' }));
  }
}

let bundlePromise;
function buildBundle() {
  if (bundlePromise) return bundlePromise;
  const esbuild = loadDependency('esbuild');
  bundlePromise = esbuild.build({
    stdin: {
      resolveDir: repoRoot, loader: 'ts', sourcefile: 'native-room-harness-entry.ts',
      contents: `export { default as SneakyLynkRoomScreen } from ${JSON.stringify(routeFile)};
        export { useVideoRoom } from ${JSON.stringify(hookFile)};
        export { useVideoRoomStore } from './packages/app/features/video/stores/video-room-store';
        export { useRoomStore } from './packages/app/features/sneaky-lynk/stores/room-store';
        export { useLynkHistoryStore } from './packages/app/features/sneaky-lynk/stores/lynk-history-store';
        export { classifySneakyLynkError } from './packages/app/features/sneaky-lynk/errors';`,
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
    resolveExtensions: ['.native.tsx', '.native.ts', '.ios.tsx', '.ios.ts', '.tsx', '.ts', '.jsx', '.js', '.json'],
    alias: { '@dvnt/app': path.join(repoRoot, 'packages/app'), '@dvnt/ui': path.join(repoRoot, 'packages/ui/src/index.ts') },
    define: {
      setTimeout: 'globalThis.__nativeRoomClock.setTimeout', clearTimeout: 'globalThis.__nativeRoomClock.clearTimeout',
      setInterval: 'globalThis.__nativeRoomClock.setInterval', clearInterval: 'globalThis.__nativeRoomClock.clearInterval',
      Date: 'globalThis.__nativeRoomClock.Date', __DEV__: 'false',
      'process.env.EXPO_OS': '"ios"',
    },
    plugins: [{ name: 'native-room-boundaries', setup(build) {
      build.onResolve({ filter: BUNDLED_PACKAGES }, ({ path: name }) => ({ path: name, external: true }));
      build.onResolve({ filter: /^[^./]/ }, ({ path: name }) => {
        if (name.startsWith('@dvnt/')) {
          if (name === '@dvnt/app' || name === '@dvnt/ui' || name.startsWith('@dvnt/app/') || name.startsWith('@dvnt/ui/')) return undefined;
          return { path: name, namespace: 'boundary', pluginData: 'stub' };
        }
        return { path: name, namespace: 'boundary', pluginData: FAKES[name] ? name : 'stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'boundary' }, ({ pluginData }) => ({ loader: 'js', contents: FAKES[pluginData] }));
      applySourceOverrides(build);
      for (const [pattern, contents, loader = 'js'] of APP_FAKES) {
        build.onLoad({ filter: pattern }, ({ path: file }) => ({ loader, contents, resolveDir: path.dirname(file) }));
      }
    } }],
  }).then((result) => result.outputFiles[0].text);
  return bundlePromise;
}

function createClock(start) {
  const RealDate = Date;
  const clock = { now: start, timers: new Map(), nextId: 0 };
  clock.setTimeout = (fn, ms = 0, ...args) => { const id = ++clock.nextId; clock.timers.set(id, { fn, args, at: clock.now + Math.max(0, ms) }); return id; };
  clock.setInterval = (fn, ms = 0, ...args) => { const id = ++clock.nextId; clock.timers.set(id, { fn, args, at: clock.now + Math.max(1, ms), every: Math.max(1, ms) }); return id; };
  clock.clearTimeout = clock.clearInterval = (id) => { clock.timers.delete(id); };
  clock.Date = class FakeDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(clock.now); }
    static now() { return clock.now; }
  };
  return clock;
}

/** Export names a module exposes once bundled, read from esbuild's metafile
 * (resolution only; the module's code does not run). */
async function bundledExportNames(file) {
  const esbuild = loadDependency('esbuild');
  const result = await esbuild.build({
    entryPoints: [path.resolve(repoRoot, file)], bundle: true, write: false, metafile: true, format: 'esm', platform: 'neutral',
    outdir: path.join(repoRoot, '.native-room-harness-out'), logLevel: 'silent', jsx: 'automatic',
    resolveExtensions: ['.native.tsx', '.native.ts', '.ios.tsx', '.ios.ts', '.tsx', '.ts', '.jsx', '.js', '.json'],
    alias: { '@dvnt/app': path.join(repoRoot, 'packages/app'), '@dvnt/ui': path.join(repoRoot, 'packages/ui/src/index.ts') },
    plugins: [{ name: 'external-packages', setup(build) {
      applySourceOverrides(build);
      build.onResolve({ filter: /^[^./]/ }, ({ path: name }) => name.startsWith('@dvnt/app') || name.startsWith('@dvnt/ui') ? undefined : { path: name, external: true });
    } }],
  });
  const [output] = Object.values(result.metafile.outputs).filter((entry) => entry.entryPoint);
  return output.exports;
}

async function createNativeRoomHarness(options = {}) {
  const React = loadDependency('react');
  const { createRoot } = loadDependency('react-dom/client');
  const { Window } = await import(require('node:url').pathToFileURL(resolveDependency('happy-dom')).href);
  const window = new Window({ url: 'https://example.invalid/' });
  const saved = {};
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', '__nativeRoomHarness', '__nativeRoomClock', 'requestAnimationFrame', 'cancelAnimationFrame']) saved[key] = Object.getOwnPropertyDescriptor(global, key);
  Object.assign(global, { window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  if (!global.requestAnimationFrame) Object.assign(global, { requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0), cancelAnimationFrame: (id) => clearTimeout(id) });
  const clock = global.__nativeRoomClock = createClock(options.start ?? Date.parse('2026-10-29T00:00:00Z'));

  const roomId = options.roomId ?? '11111111-2222-4333-8444-555555555555';
  const f = global.__nativeRoomHarness = {
    roomId, clock, params: { id: roomId, title: 'Friday Lynk', hasVideo: '1' },
    calls: [], toasts: [], alerts: [], paywall: [], channels: [], memberSubscriptions: [], eventSubscriptions: [],
    broadcasts: [], broadcast: null, appState: 'active', appStateListeners: new Set(), backHandlers: new Set(),
    focused: true, focusSubscribers: new Set(), navListeners: { blur: new Set(), focus: new Set(), beforeRemove: new Set() },
    permissions: { camera: true, microphone: true }, permissionRequests: { camera: null, microphone: null },
    preview: { starts: 0, active: false }, entitlements: { sessionMinutes: 60 }, entitlementsLoading: false,
    authSubscribers: new Set(), lifecycleStatus: 'open', chat: null, layoutHandlers: new Map(),
    rooms: new Map(), identity: { kind: 'choice' }, lookupHandler: null,
  };
  f.record = (name, ...args) => { f.calls.push({ name, args }); };
  f.callsTo = (name) => f.calls.filter((call) => call.name === name);
  const account = (id) => id ? { id: 'profile-' + id, authId: id, username: 'user_' + id, name: 'User ' + id, avatar: '', isVerified: true } : null;
  f.auth = { user: account(options.account ?? 'account-a'), isAuthenticated: !!(options.account ?? 'account-a'), _hasHydrated: true, authStatus: 'authenticated' };
  f.setAuth = (next) => { const previous = f.auth; f.auth = next; for (const listener of [...f.authSubscribers]) listener(next, previous); };
  f.router = { replace: (to) => f.record('router.replace', to), push: (to) => f.record('router.push', to), back: () => f.record('router.back'),
    canGoBack: () => true, navigate: (to) => f.record('router.navigate', to), dismiss: () => f.record('router.dismiss') };
  f.navigation = { addListener: (name, listener) => { (f.navListeners[name] ||= new Set()).add(listener); return () => f.navListeners[name].delete(listener); },
    goBack: () => f.record('navigation.goBack'), navigate: (...args) => f.record('navigation.navigate', ...args), setOptions() {}, isFocused: () => f.focused };
  f.requestPermission = async (kind) => {
    f.record('requestPermission', kind);
    const answer = f.permissionRequests[kind] ? await f.permissionRequests[kind] : true;
    f.permissions[kind] = answer; return answer;
  };
  f.readIdentity = async (id, readOptions) => { f.record('getRoomEntryIdentity', id); void readOptions; return f.identity; };

  // ── Media transport fake (stands in for useLynkConference and the Fishjam SDK) ──
  // f.broadcast records which room media is held for and whether it publishes;
  // a room is held exactly while the hook passes a grant.
  f.conferenceToken = (room) => 'peer-token:' + room;
  f.useConference = ({ grant, canPublish }) => {
    const room = grant?.token?.startsWith('peer-token:') ? grant.token.slice('peer-token:'.length) : undefined;
    const token = grant?.token ?? null;
    React.useEffect(() => {
      if (!token) return;
      f.record('conference.join', token);
      return () => f.record('conference.leave', token);
    }, [token]);
    const media = f.useMedia(room, !!canPublish);
    return { ...media, localStream: null, isFrontCamera: true, remote: new Map(),
      flip: async () => f.record('media.flip') };
  };
  f.useMedia = (room, canPublish) => {
    const ref = React.useRef(null);
    const [, rerender] = React.useState(0);
    if (!ref.current) {
      const media = { state: 'idle', isLive: false, coPublishers: [], cameraEnabled: true, micEnabled: true,
        cameraError: null, microphoneError: null, captureError: null, error: null,
        cameraTrack: { position: 'front', flip: () => f.record('media.flip') },
        retryCapture: () => f.record('media.retryCapture') };
      media.setCameraEnabled = (enabled) => { f.record('media.setCameraEnabled', enabled); media.cameraEnabled = enabled; };
      media.setMicEnabled = (enabled) => { f.record('media.setMicEnabled', enabled); media.micEnabled = enabled; };
      media.end = () => { f.record('media.end'); media.state = 'ended'; media.isLive = false; };
      media.goLive = async () => { f.record('media.goLive', media.room); media.state = 'live'; media.isLive = true; rerender((n) => n + 1); };
      ref.current = media;
    }
    const media = ref.current;
    // An unmounted transport holds no room: record that as the latest state.
    React.useEffect(() => () => { f.broadcast = { room: undefined, canPublish: false }; f.broadcasts.push(f.broadcast); }, []);
    media.room = room; media.canPublish = canPublish;
    if (room && media.state === 'idle') media.state = 'live';
    if (!room && media.state !== 'idle') { media.state = 'idle'; media.isLive = false; }
    const last = f.broadcasts[f.broadcasts.length - 1];
    if (!last || last.room !== room || last.canPublish !== canPublish) f.broadcasts.push({ room, canPublish });
    f.broadcast = { room, canPublish };
    return { ...media };
  };

  // ── Supabase client and realtime channels ──
  const channel = (name) => {
    const entry = { name, handlers: [], subscribed: false, removed: false };
    const api = {
      on(type, filter, handler) { entry.handlers.push({ type, filter, handler }); return api; },
      subscribe(callback) { entry.subscribed = true; callback?.('SUBSCRIBED'); return api; },
      send: async (message) => { f.record('channel.send', name, message); return 'ok'; },
      track: async () => 'ok', untrack: async () => 'ok', presenceState: () => ({}), unsubscribe: async () => { entry.removed = true; return 'ok'; },
      __entry: entry,
    };
    f.channels.push(entry);
    return api;
  };
  const query = (table) => {
    const state = { table, operations: [] };
    const result = () => {
      if (table === 'video_rooms') return { data: { status: f.lifecycleStatus, ended_at: null }, error: null };
      return { data: null, error: null };
    };
    const chain = new Proxy({}, { get(_, key) {
      if (key === 'then') return (yes, no) => Promise.resolve(result()).then(yes, no);
      if (key === 'single' || key === 'maybeSingle') return async () => result();
      return (...args) => { state.operations.push([key, ...args]); if (key === 'insert' || key === 'update' || key === 'upsert' || key === 'delete') f.record('supabase.' + String(key), table, ...args); return chain; };
    } });
    return chain;
  };
  f.supabase = { from: (table) => query(table), channel: (name) => channel(name),
    removeChannel: async (api) => { if (api?.__entry) api.__entry.removed = true; return 'ok'; },
    rpc: async (name, args) => { f.record('supabase.rpc', name, args); return { data: null, error: null }; },
    auth: { getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    functions: { invoke: async (name, args) => { f.record('supabase.functions.invoke', name, args); return { data: null, error: null }; } } };

  // ── videoApi: join is scripted per test, everything else records ──
  // Every Sneaky Lynk runs on the Fishjam conference (docs/adr/005), so a join
  // answers with a fishjam-webrtc room and a peer token. The token names the
  // room so the conference fake can report which room media is held for.
  f.joinResponse = (room, anonymous, role = f.joinRole ?? 'participant') => ({ ok: true, data: {
    room: { id: room, title: 'Friday Lynk', endsAt: f.serverEndsAt === undefined ? null : f.serverEndsAt, fishjamRoomId: 'fj-' + room,
      sweetSpicyMode: 'sweet', mediaTransport: 'fishjam-webrtc', fishjamAppId: 'fixture-app' },
    token: f.conferenceToken(room),
    peer: { id: 'peer-' + f.auth.user?.authId, role },
    user: { id: f.auth.user?.id, username: f.auth.user?.username, displayName: f.auth.user?.name, avatar: '', isAnonymous: !!anonymous, anonLabel: anonymous ? 'Anon 7' : null },
  } });
  f.fullResponse = (capacity = { current: 12, max: 12, isHost: false }) => ({ ok: false, error: { code: 'conflict', message: 'Room is full',
    detail: { reason: 'room_full', current: capacity.current, max: capacity.max, isHost: capacity.isHost } } });
  f.joinHandler = (request) => f.joinResponse(request.roomId, request.anonymous);
  const knownVideoApi = {
    joinRoom: async (room, anonymous, attempt) => {
      const request = { roomId: room, anonymous, attempt, owner: f.auth.user?.authId };
      f.record('videoApi.joinRoom', request);
      return f.joinHandler(request);
    },
    subscribeToMembers: (room, onChange, subscribeOptions) => {
      const entry = { roomId: room, onChange, options: subscribeOptions, active: true };
      f.memberSubscriptions.push(entry); f.record('videoApi.subscribeToMembers', room);
      return () => { entry.active = false; };
    },
    subscribeToRoomEvents: (room, userId, onEvent) => {
      const entry = { roomId: room, userId, onEvent, active: true };
      f.eventSubscriptions.push(entry); f.record('videoApi.subscribeToRoomEvents', room, userId);
      return () => { entry.active = false; };
    },
  };
  f.videoApi = new Proxy(knownVideoApi, { get(target, key) {
    if (key in target) return target[key];
    if (typeof key !== 'string' || key === 'then') return undefined;
    return async (...args) => { f.record('videoApi.' + key, ...args); return { ok: true, data: null }; };
  } });

  // ── sneakyLynkApi: room lookup, presence leave and host end ──
  f.lookupRoom = (id) => f.rooms.get(id) ?? { id, title: 'Friday Lynk', status: 'open', isLive: true, hasVideo: true, createdAt: null,
    listeners: 0, host: { id: 'profile-host', username: 'host', displayName: 'Host', avatar: '', isVerified: true }, speakers: [] };
  f.leaveRoomHandler = null; f.endRoomHandler = null;
  const knownLynkApi = {
    getRoomById: async (id, lookupOptions) => { f.record('sneakyLynkApi.getRoomById', id, lookupOptions); return f.lookupHandler ? f.lookupHandler(id, lookupOptions) : f.lookupRoom(id); },
    leaveRoom: async (id, leaveOptions) => { f.record('sneakyLynkApi.leaveRoom', id, leaveOptions); return f.leaveRoomHandler ? f.leaveRoomHandler(id, leaveOptions) : { ok: true }; },
    endRoom: async (id) => { f.record('sneakyLynkApi.endRoom', id); return f.endRoomHandler ? f.endRoomHandler(id) : { ok: true }; },
  };
  f.sneakyLynkApi = new Proxy(knownLynkApi, { get(target, key) {
    if (key in target) return target[key];
    if (typeof key !== 'string' || key === 'then') return undefined;
    return async (...args) => { f.record('sneakyLynkApi.' + key, ...args); return { ok: true, data: null }; };
  } });

  const code = await buildBundle();
  const bundled = { exports: {} };
  const bundleRequire = (name) => {
    if (name === 'react' || name.startsWith('react/') || name.startsWith('react-dom') || name.startsWith('zustand')) return loadDependency(name);
    return require(name);
  };
  new Function('require', 'module', 'exports', code)(bundleRequire, bundled, bundled.exports);
  const modules = bundled.exports;

  // The room logs every transition; keep the output readable and keep the
  // lines so a failing test can print them.
  const realConsole = { log: console.log, info: console.info, debug: console.debug, warn: console.warn, error: console.error };
  f.console = [];
  for (const level of Object.keys(realConsole)) {
    console[level] = (...args) => { f.console.push({ level, text: args.map((arg) => arg instanceof Error ? arg.stack : typeof arg === 'string' ? arg : (() => { try { return JSON.stringify(arg); } catch { return String(arg); } })()).join(' ') });
      if (options.verbose) realConsole[level](...args); };
  }

  const container = window.document.createElement('div');
  window.document.body.append(container);
  let root = null;
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const act = (fn) => React.act(async () => { await fn?.(); await flush(); });
  const element = () => React.createElement(modules.SneakyLynkRoomScreen, { billing: options.billing ?? null });

  const harness = {
    f, React, modules, container, deferred,
    act,
    flush: () => act(() => {}),
    async render() { if (!root) root = createRoot(container); await act(() => root.render(element())); return harness; },
    rerender() { return harness.render(); },
    async unmount() { if (root) { const current = root; root = null; await act(() => current.unmount()); } },
    consoleErrors: () => f.console.filter((entry) => entry.level === 'error').map((entry) => entry.text),
    text: () => container.textContent.replace(/\s+/g, ' ').trim(),
    /** Find a control by accessibility label, else by the exact text of a
     * button. `within` limits the search to the last element matching a CSS
     * selector, e.g. '[role="dialog"]' for the open sheet. */
    query(label, { within } = {}) {
      const scopes = within ? [...container.querySelectorAll(within)] : [container];
      const scope = scopes[scopes.length - 1];
      if (!scope) return null;
      const all = [...scope.querySelectorAll('[aria-label], [role="button"], button')];
      return all.find((node) => node.getAttribute('aria-label') === label) ??
        all.find((node) => (node.getAttribute('role') === 'button' || node.tagName === 'BUTTON') && node.textContent.trim() === label) ?? null;
    },
    has: (label, scope) => !!harness.query(label, scope),
    async press(label, scope) {
      const target = harness.query(label, scope);
      if (!target) throw new Error(`No control labelled "${label}". Screen text: ${harness.text().slice(0, 600)}`);
      if (target.getAttribute('aria-disabled') === 'true') throw new Error(`Control "${label}" is disabled`);
      await act(() => target.click());
    },
    isDisabled: (label, scope) => harness.query(label, scope)?.getAttribute('aria-disabled') === 'true',
    async pressAlertButton(text) {
      const alert = f.alerts[f.alerts.length - 1];
      const button = alert?.buttons.find((candidate) => candidate.text === text);
      if (!button) throw new Error(`No alert button "${text}"`);
      await act(() => button.onPress?.());
    },
    setAccount(id) { return act(() => f.setAuth({ user: account(id), isAuthenticated: !!id, _hasHydrated: true, authStatus: id ? 'authenticated' : 'unauthenticated' })); },
    // Change identity synchronously without an act boundary, for A -> B -> A batches.
    switchAccountSync(id) { f.setAuth({ user: account(id), isAuthenticated: !!id, _hasHydrated: true, authStatus: id ? 'authenticated' : 'unauthenticated' }); },
    setAppState(state) { return act(() => { f.appState = state; for (const listener of [...f.appStateListeners]) listener(state); }); },
    blur() { return act(() => { f.focused = false; for (const listener of [...(f.navListeners.blur || [])]) listener(); for (const notify of [...f.focusSubscribers]) notify(); }); },
    focus() { return act(() => { f.focused = true; for (const listener of [...(f.navListeners.focus || [])]) listener(); for (const notify of [...f.focusSubscribers]) notify(); }); },
    async advance(ms) {
      const end = clock.now + ms;
      for (;;) {
        let next = null;
        for (const [id, timer] of clock.timers) if (timer.at <= end && (!next || timer.at < next[1].at)) next = [id, timer];
        if (!next) break;
        const [id, timer] = next;
        clock.now = Math.max(clock.now, timer.at);
        if (timer.every) timer.at += timer.every; else clock.timers.delete(id);
        await act(() => timer.fn(...timer.args));
      }
      clock.now = end;
      await act(() => {});
    },
    joinWith(handler) { f.joinHandler = handler; },
    /** Render the route and pass pre-join review with the given choices. */
    async enterRoom(choices = {}) {
      await harness.render();
      if (choices.camera) await harness.press('Turn camera on');
      if (choices.microphone) await harness.press('Join with microphone on');
      if (choices.anonymous) await harness.press('Hide my profile with an anonymous label');
      await harness.press(choices.anonymous ? 'Join Lynk anonymously' : 'Join Lynk');
      return harness;
    },
    /** Report a measured layout to mounted Views that have onLayout.
     * `match(node)` picks targets (default: all). Returns how many were called. */
    async fireLayout({ height, width = 390, x = 0, y = 0, match = () => true } = {}) {
      const targets = [...f.layoutHandlers].filter(([node]) => node.isConnected && match(node));
      await act(() => { for (const [, handler] of targets) handler({ nativeEvent: { layout: { x, y, width, height } } }); });
      return targets.length;
    },
    /** Collect the text of every node React commits from now on, including
     * frames that a later commit in the same act replaces. stop() returns it. */
    watchCommittedText() {
      const seen = [];
      const observer = new window.MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'characterData') seen.push(record.target.textContent);
          for (const node of record.addedNodes) seen.push(node.textContent);
        }
      });
      observer.observe(container, { childList: true, subtree: true, characterData: true });
      return { stop: async () => { await act(() => {}); for (const record of observer.takeRecords()) { for (const node of record.addedNodes) seen.push(node.textContent); } observer.disconnect(); return seen.join(' | '); } };
    },
    /** Names of calls recorded since `mark` (a previous f.calls.length). */
    callsSince: (mark) => f.calls.slice(mark).map((call) => call.name),
    activeChannels: (prefix) => f.channels.filter((entry) => entry.name.startsWith(prefix) && entry.subscribed && !entry.removed),
    emitPostgres(prefix, row) {
      return act(() => {
        for (const entry of harness.activeChannels(prefix)) for (const { type, handler } of entry.handlers) if (type === 'postgres_changes') handler({ new: row });
      });
    },
    activeMemberSubscriptions: () => f.memberSubscriptions.filter((entry) => entry.active),
    emitMember(member, eventType = 'INSERT') {
      return act(() => { for (const entry of harness.activeMemberSubscriptions()) entry.onChange(member, eventType); });
    },
    emitRoomEvent(event) {
      return act(() => { for (const entry of f.eventSubscriptions.filter((candidate) => candidate.active)) entry.onEvent(event); });
    },
    async renderHook(initialProps) {
      const hookContainer = window.document.createElement('div');
      window.document.body.append(hookContainer);
      const hookRoot = createRoot(hookContainer);
      let current = null, props = initialProps;
      function Probe() { current = modules.useVideoRoom(props); return null; }
      await act(() => hookRoot.render(React.createElement(Probe)));
      return {
        current: () => current,
        async rerender(next) { props = next ?? props; await act(() => hookRoot.render(React.createElement(Probe))); },
        unmount: () => act(() => hookRoot.unmount()),
      };
    },
    async dispose() {
      await harness.unmount();
      Object.assign(console, realConsole);
      await window.happyDOM.abort();
      window.close();
      for (const [key, descriptor] of Object.entries(saved)) {
        if (descriptor) Object.defineProperty(global, key, descriptor); else delete global[key];
      }
    },
  };
  return harness;
}

module.exports = { createNativeRoomHarness, bundledExportNames, resolveDependency, loadDependency, deferred, repoRoot };
