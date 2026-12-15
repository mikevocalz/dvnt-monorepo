// Execute the real native parser, intent handler, store, replay and verification
// callback. Router/browser/auth-service boundaries are synthetic, not device QA.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { create } = require('zustand');
const root = path.resolve(__dirname, '..');
const timers = new Set();
const schedule = fn => { timers.add(fn); return fn; };
const cancel = fn => timers.delete(fn);
async function flush() {
  const batch = [...timers]; timers.clear();
  for (const timer of batch) await timer();
}
function load(file, mocks = {}, dev = false) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', '__DEV__', compiled.outputText)(name => {
    if (name in mocks) return mocks[name];
    throw Error('Unexpected import ' + name + ' in ' + file);
  }, mod, mod.exports, schedule, cancel, dev);
  return mod.exports;
}
const roomHelpers = load('packages/app/features/sneaky-lynk/room-links.ts');
const registry = load('packages/app/lib/deep-linking/route-registry.ts', {
  '@dvnt/app/features/sneaky-lynk/room-links': roomHelpers, zod: require('zod'), '@dvnt/app/lib/branding/lynk-branding': { getLynkDisplayName: () => 'Lynk' },
});
const { useDeepLinkStore: links } = load('packages/app/lib/stores/deep-link-store.ts', { zustand: { create } });
const auth = create(() => ({ user: null, isAuthenticated: false, authStatus: 'unauthenticated', _hasHydrated: true }));
const navigations = [];
const router = { push: target => navigations.push(['push', target]), replace: target => navigations.push(['replace', target]) };
const mocks = { '@dvnt/app/features/sneaky-lynk/room-links': roomHelpers, 'expo-router': { router }, '@dvnt/app/lib/stores/auth-store': { useAuthStore: auth },
  '@dvnt/app/lib/stores/deep-link-store': { useDeepLinkStore: links }, './route-registry': registry };
const engine = load('packages/app/lib/deep-linking/link-engine.ts', mocks);
const { redirectSystemPath: intent } = load('packages/app/features/routes/screens/+native-intent.tsx', {
  '@dvnt/app/lib/deep-linking/link-engine': engine, '@dvnt/app/lib/stores/deep-link-store': { useDeepLinkStore: links },
});
const roomPath = id => '/(protected)/sneaky-lynk/room/' + id;
const url = id => 'https://dvntapp.live/sneaky-lynk/room/' + id;
function account(id, status = 'authenticated') {
  auth.setState({ user: id ? { id, authId: 'auth-' + id } : null, isAuthenticated: !!id, authStatus: status });
}
function reset() {
  timers.clear(); navigations.length = 0;
  links.setState({ pendingLink: null, pendingAccountKey: null, pendingOnboarding: false, lastHandledUrl: null, lastHandledAt: 0 });
}

// The root layout, protected layout and login screen rendered for real in
// happy-dom with the real link engine and deep-link store. Router, auth,
// app boot state and the new-member progress read are fakes the test drives.
const { bundle, createDom, reactNativeFake, installNativeState } = require('./lib/lynk-boundary-render.cjs');
const layoutFakes = {
  'react-native': reactNativeFake,
  'expo-router': `
    const f=()=>globalThis.__lynkLinks;
    const router={push:(to)=>f().navigations.push(['push',to]),replace:(to)=>f().navigations.push(['replace',to]),back:()=>f().navigations.push(['back'])};
    module.exports=globalThis.__lynkInert.module('expo-router',{router,useRouter:()=>router,usePathname:()=>f().pathname,useSegments:()=>f().segments});`,
  'expo-font': `export const useFonts=()=>[true,null];`,
  'packages/app/lib/sentry-boot': `export const wrapRoot=(component)=>component;export const bootSentry=()=>{};`,
  'packages/app/lib/stores/auth-store': `
    import {create} from 'zustand';
    export const useAuthStore=create((set)=>({user:null,isAuthenticated:false,authStatus:'unauthenticated',_hasHydrated:true,hasSeenOnboarding:true,
      loadAuthState:()=>{},setUser:(user)=>set({user,isAuthenticated:true,authStatus:'authenticated'})}));`,
  'packages/app/lib/stores/app-store': `
    import {create} from 'zustand';
    export const useAppStore=create((set)=>({appReady:true,splashAnimationFinished:true,pendingShareIntentRoute:null,shareIntentReady:false,
      setAppReady:()=>{},onAnimationFinish:()=>{},setSplashAnimationFinished:()=>{},setShareIntentReady:()=>{},
      consumePendingNotificationRoute:()=>null,consumePendingShareIntentRoute:()=>null,setPendingNotificationRoute:()=>{}}));`,
  'packages/app/lib/profile/new-member-progress': `export const fetchNewMemberProgress=()=>globalThis.__lynkLinks.progress();`,
  '@tanstack/react-form': `export const useForm=({onSubmit})=>({handleSubmit:()=>onSubmit({value:{email:'alice@example.test',password:'secret'}}),getFieldValue:()=>'',Field:()=>null});`,
  'packages/app/components/ui/button': `import React from 'react';export const Button=({onPress,children})=><button onClick={onPress}>{children}</button>;`,
  'packages/app/features/auth': `import React from 'react';export const AppleButton=({onSuccess})=><button onClick={()=>onSuccess({id:'alice',authId:'auth-alice'})}>Sign in with Apple</button>;`,
  'packages/app/lib/auth-client': `export const signIn={email:async()=>({data:{user:{id:'auth-alice',email:'alice@example.test'}},error:null})};export const setQueryClient=()=>{};`,
  'packages/app/lib/api/privileged': `export const syncAuthUser=async()=>({id:'alice',authId:'auth-alice'});`,
  'packages/app/lib/auth/hydrate-auth-profile': `export const hydrateAuthProfile=(profile)=>profile;`,
  'packages/app/lib/stores/onboarding-v2-store': `export const useOnboardingV2Store={getState:()=>({steps:{welcome:'done'}})};`,
};
const layoutReal = (key) => key.startsWith('packages/app/lib/deep-linking/') || key.startsWith('packages/app/features/routes/stores/') || [
  'packages/app/lib/stores/deep-link-store', 'packages/app/lib/stores/scoped-store', 'packages/app/features/sneaky-lynk/room-links', 'packages/app/lib/branding/lynk-branding',
  'packages/app/features/routes/screens/_layout', 'packages/app/features/routes/screens/(protected)/_layout', 'packages/app/features/routes/screens/(auth)/login',
].includes(key);

async function renderedLayoutReplay() {
  const { exports: app } = await bundle({ real: layoutReal, fakes: layoutFakes, entry: `
    export {default as RootLayout} from './packages/app/features/routes/screens/_layout';
    export {default as ProtectedLayout} from './packages/app/features/routes/screens/(protected)/_layout';
    export {default as LoginScreen} from './packages/app/features/routes/screens/(auth)/login';
    export {useDeepLinkStore} from './packages/app/lib/stores/deep-link-store';
    export {parseIncomingUrl} from './packages/app/lib/deep-linking/link-engine';
    export {useAuthStore} from './packages/app/lib/stores/auth-store';` });
  const f = globalThis.__lynkLinks = { navigations: [], pathname: '/edit-profile', segments: ['(protected)', 'edit-profile'], progressReads: 0, progress: async () => { f.progressReads++; return { step: 'complete' }; } };
  installNativeState();
  const quiet = { log: console.log, warn: console.warn, fetch: globalThis.fetch };
  console.log = console.warn = () => {};
  globalThis.fetch = async () => ({ status: 200 });
  const dom = await createDom();
  const { React, act } = dom;
  const store = app.useDeepLinkStore, authStore = app.useAuthStore;
  const signedIn = { user: { id: 'alice', authId: 'auth-alice' }, isAuthenticated: true, authStatus: 'authenticated', _hasHydrated: true };
  const signedOut = { user: null, isAuthenticated: false, authStatus: 'unauthenticated', _hasHydrated: true };
  const pending = (id, onboarding = false) => {
    const link = app.parseIncomingUrl('https://dvntapp.live/sneaky-lynk/room/' + id);
    store.getState().setPendingLink(link, authStore.getState().user?.authId ?? null, onboarding);
    return link;
  };
  const wait = (ms = 220) => act(() => new Promise((done) => setTimeout(done, ms)));
  const show = (Component) => act(() => dom.root.render(React.createElement(Component)));
  const at = (pathname, segments) => { f.pathname = pathname; f.segments = segments; };
  const reset = async (auth) => {
    await act(() => dom.root.render(null));
    f.navigations.length = 0; f.progressReads = 0; at('/edit-profile', ['(protected)', 'edit-profile']);
    store.setState({ pendingLink: null, pendingAccountKey: null, pendingOnboarding: false });
    authStore.setState(auth);
  };
  const roomPushes = () => f.navigations.filter(([kind, target]) => kind === 'push' && /sneaky-lynk\/room/.test(JSON.stringify(target)));
  try {
    // Root replay runs once, only after auth settles, and never re-runs when
    // the destination arrives.
    await reset(signedOut);
    pending('after-auth');
    await show(app.RootLayout); await wait();
    assert.equal(roomPushes().length, 0, 'signed-out root does not replay');
    await act(() => authStore.setState(signedIn));
    await show(app.RootLayout); await wait();
    assert.deepEqual(roomPushes().map(([, target]) => target.pathname), [roomPath('after-auth')], 'replay happens once after sign-in');
    assert.equal(store.getState().pendingLink, null);
    assert.equal(f.progressReads, 0, 'ordinary sign-in return lands without a progress read');
    at('/sneaky-lynk/room/after-auth', ['(protected)', 'sneaky-lynk', 'room', '[id]']);
    await show(app.RootLayout); await wait();
    assert.equal(roomPushes().length, 1, 'arriving at the room does not replay again');

    // Mandatory profile steps hold an onboarding continuation; other steps release it.
    for (const [step, released] of [['photo', false], ['first_post', false], ['not_required', true], ['complete', true], ['pending_verification', true]]) {
      await reset(signedIn);
      f.progress = async () => { f.progressReads++; return { step }; };
      pending('onboarding-' + step, true);
      await show(app.RootLayout); await wait();
      assert.equal(f.progressReads, 1, `${step}: an onboarding continuation reads progress`);
      assert.equal(roomPushes().length, released ? 1 : 0, `${step}: room replay ${released ? 'proceeds' : 'waits'}`);
      assert.equal(!!store.getState().pendingLink, !released, `${step}: the room intent is ${released ? 'consumed' : 'kept'}`);
    }

    // Auth and verification screens are never interrupted, and nothing replays
    // before auth settles or while signed out.
    for (const [auth, pathname, segments, label] of [
      [signedIn, '/signup', ['(auth)', 'signup'], 'signup'], [signedIn, '/verify-email', ['(auth)', 'verify-email'], 'verify email'],
      [signedIn, '/reset-password', ['(auth)', 'reset-password'], 'reset password'],
      [{ ...signedIn, authStatus: 'loading' }, '/edit-profile', ['(protected)', 'edit-profile'], 'auth loading'],
      [{ ...signedIn, _hasHydrated: false }, '/edit-profile', ['(protected)', 'edit-profile'], 'auth not hydrated'],
      [signedOut, '/login', ['(auth)', 'login'], 'signed out'],
    ]) {
      await reset(auth);
      at(pathname, segments);
      pending('held-' + label.replace(/ /g, '-'));
      await show(app.RootLayout); await wait();
      assert.equal(roomPushes().length, 0, `${label}: no replay`);
      assert.ok(store.getState().pendingLink, `${label}: the room intent is kept`);
    }

    // Back to Lynks during a pending replay cancels it.
    await reset(signedIn);
    f.progress = () => new Promise(() => {});
    pending('slow-progress', true);
    await show(app.RootLayout);
    at('/messages', ['(protected)', 'messages']);
    await show(app.RootLayout); await wait();
    assert.equal(store.getState().pendingLink, null, 'Back to Lynks cancels a pending slow room replay');
    assert.equal(roomPushes().length, 0, 'the manual destination wins');

    // Login never replays the room itself; the root owns replay.
    for (const signInLabel of ['Sign in', 'Sign in with Apple']) {
      await reset(signedOut);
      at('/login', ['(auth)', 'login']);
      pending('login-' + signInLabel.length);
      await show(app.LoginScreen);
      const control = [...dom.node.querySelectorAll('button')].find((b) => b.textContent === signInLabel);
      await dom.click(control);
      await wait();
      assert.equal(authStore.getState().isAuthenticated, true, `${signInLabel}: sign-in completed`);
      assert.deepEqual(f.navigations, [], `${signInLabel}: login leaves the pending room to the root`);
      assert.ok(store.getState().pendingLink, `${signInLabel}: the room intent survives login`);
      store.setState({ pendingLink: null, pendingAccountKey: null });
      await reset(signedOut);
      await show(app.LoginScreen);
      await dom.click([...dom.node.querySelectorAll('button')].find((b) => b.textContent === signInLabel));
      assert.deepEqual(f.navigations.at(-1), ['replace', '/(protected)/(tabs)'], `${signInLabel}: without a pending room, login goes home`);
    }

    // Protected layout: required setup detours keep the exact room; account
    // changes and Back during the progress read discard it.
    let resolveProgress;
    f.progress = () => new Promise((done) => { resolveProgress = done; });
    await reset(signedIn);
    at('/sneaky-lynk/room/gated-room', ['(protected)', 'sneaky-lynk', 'room', '[id]']);
    await show(app.ProtectedLayout);
    await act(() => resolveProgress({ step: 'photo' }));
    assert.equal(store.getState().pendingLink?.params.id, 'gated-room');
    assert.equal(store.getState().pendingOnboarding, true);
    assert.deepEqual(f.navigations, [['replace', '/(protected)/edit-profile']]);
    await reset(signedIn);
    at('/sneaky-lynk/room/gated-room', ['(protected)', 'sneaky-lynk', 'room', '[id]']);
    await show(app.ProtectedLayout);
    await act(() => { authStore.setState({ user: { id: 'bob', authId: 'auth-bob' } }); authStore.setState(signedIn); });
    await act(() => resolveProgress({ step: 'first_post' }));
    assert.equal(store.getState().pendingLink, null, 'old account progress cannot recreate room intent');
    assert.deepEqual(f.navigations, []);
    await reset(signedIn);
    at('/sneaky-lynk/room/gated-room', ['(protected)', 'sneaky-lynk', 'room', '[id]']);
    await show(app.ProtectedLayout);
    await act(() => dom.root.render(null));
    await act(() => resolveProgress({ step: 'photo' }));
    assert.equal(store.getState().pendingLink, null, 'Back during a progress read cannot recreate room continuation');
    assert.deepEqual(f.navigations, []);
    console.log = quiet.log;
    console.log('PASS rendered root, protected and login layouts: one replay after auth, onboarding steps hold or release the room, auth screens and unsettled auth never replay, Back cancels, login never replays, protected detours keep the exact room and drop stale account/Back reads');
  } finally {
    await dom.close();
    Object.assign(console, { log: quiet.log, warn: quiet.warn });
    globalThis.fetch = quiet.fetch;
    delete globalThis.__lynkLinks;
  }
}

(async () => {
  for (const prefix of ['/sneaky-lynk/room/', '/sneaky-lynk/', '/feed/sneaky-lynk/room/', '/feed/sneaky-lynk/', '/sl/', '/sneaky/', '/lynk/', '/feed/lynk/']) {
    for (const origin of ['https://dvntapp.live', 'https://www.dvntapp.live', 'dvnt:/', '']) {
      const parsed = engine.parseIncomingUrl(origin + prefix + 'room_123-A?id=other&camera=on&anonymous=1&hasVideo=0&title=Fake&dataUrl=ignored&url=expo-development-client/?url=ignored#part');
      assert.equal(parsed.routerPath, roomPath('room_123-A'));
      assert.equal(parsed.requiresAuth, true);
      assert.deepEqual(parsed.params, { id: 'room_123-A' }, 'only path identity survives shared links');
    }
  }
  assert.equal(engine.parseIncomingUrl(url('%72oom-A')).params.id, 'room-A', 'decode one ID segment');
  for (const target of ['https://dvntapp.live/sneaky-lynk//room/actual?i=evil', 'https://dvntapp.live/sl//actual?i=evil']) {
    assert.equal(engine.parseIncomingUrl(target), null, 'repeated separators cannot smuggle query interpolation');
  }
  assert.equal(registry.buildRouterPath('/room/:id', { i: 'evil', id: 'actual' }), '/room/actual', 'whole placeholder substitution');
  for (const id of ['%252f', 'abc%2fdef', 'abc%5cdef', 'abc%3fdef', 'abc%23def', '%00', 'room%0a', 'room%0d', '%', '..', '%2e%2e', 'x/../y', 'my-room', 'space-fixture', 'a'.repeat(129)]) {
    assert.equal(engine.parseIncomingUrl(url(id)), null, 'reject unsafe/local ID ' + id);
  }
  for (const target of ['https://expo.evil.test/sl/a', 'https://evil-localhost.test/sl/a', 'https://dvntapp.live.evil.test/sl/a', 'http://dvntapp.live/sl/a', 'https://user@dvntapp.live/sl/a', 'https://dvntapp.live:444/sl/a', 'javascript:/sl/a', '//evil.test/sl/a', 'https://localhost/sl/a', 'exp://127.0.0.1:8081/--/sl/a']) {
    assert.equal(engine.parseIncomingUrl(target), null, target);
  }
  const dev = load('packages/app/lib/deep-linking/link-engine.ts', mocks, true);
  for (const target of ['http://localhost:8081/sl/a', 'http://127.0.0.1:8081/sl/a', 'https://fixture.exp.direct/sl/a', 'https://fixture.expo.dev/sl/a', 'exp://192.168.1.5:8081/--/sl/a']) {
    assert.equal(dev.parseIncomingUrl(target).routerPath, roomPath('a'), 'explicit dev transport survives');
  }
  assert.equal(dev.parseIncomingUrl('dvnt://expo-development-client/?url=http://localhost'), null);
  const diagnostics = []; const originalLog = console.log; const originalError = console.error;
  console.log = (...args) => diagnostics.push(args); console.error = (...args) => diagnostics.push(args);
  try {
    reset(); account(null); intent({ path: url('callback-room'), initial: true });
    for (const [alias, screen] of [['/auth/verify', 'verify-email'], ['/auth/verify-email', 'verify-email'], ['/verify-email', 'verify-email'], ['/auth/reset', 'reset-password'], ['/auth/reset-password', 'reset-password'], ['/reset-password', 'reset-password']]) {
      assert.equal(intent({ path: 'dvnt:/' + alias, initial: false }), '/(auth)/' + screen);
      const callback = 'dvnt:/' + alias + '?token=secret%3Dvalue%2Bencoded&callbackURL=https%3A%2F%2Fevil.example&error=expired';
      const parsed = engine.parseIncomingUrl(callback);
      assert.equal(parsed.requiresAuth, false);
      assert.deepEqual(parsed.params, { token: 'secret=value+encoded', error: 'expired' });
      assert.equal(intent({ path: callback, initial: false }), '/(auth)/' + screen + '?token=secret%3Dvalue%2Bencoded&error=expired');
      assert.equal(links.getState().pendingLink.params.id, 'callback-room', 'verification and recovery retain room');
      links.setState({ lastHandledUrl: null, lastHandledAt: 0 });
      engine.handleDeepLink(callback);
      const replacement = navigations.at(-1);
      assert.equal(replacement[0], 'replace');
      assert.equal(replacement[1].pathname, '/(auth)/' + screen);
      assert.equal(replacement[1].params.token, 'secret=value+encoded');
    }
    for (const token of ['newer-first', 'newer-second']) {
      engine.handleDeepLink('dvnt://auth/reset?token=' + token);
      assert.equal(navigations.at(-1)[1].params.token, token, 'distinct newer auth token is not a duplicate pathname');
    }
  } finally { console.log = originalLog; console.error = originalError; }
  assert.doesNotMatch(JSON.stringify(diagnostics), /secret|encoded|evil\.example/, 'routing diagnostics never expose auth query values');
  console.log('PASS native exact-room aliases, decoded IDs, dropped untrusted query, local-room exclusion, strict hosts and supported development links');

  reset(); account(null);
  assert.equal(intent({ path: 'dvnt://dataUrl=dvntShareKey#text', initial: true }), '/');
  assert.equal(links.getState().openedFromShareIntent, true);
  assert.equal(intent({ path: url('query-room') + '?dataUrl=ignored', initial: true }), '/(auth)/login');
  assert.equal(links.getState().pendingLink.params.id, 'query-room', 'query cannot masquerade as a native share extension');
  reset();
  assert.equal(intent({ path: url('cold'), initial: true }), '/(auth)/login');
  assert.equal(links.getState().pendingLink.params.id, 'cold');
  assert.equal(intent({ path: url('cold'), initial: false }), '/(auth)/login', 'duplicate must not send guest to feed');
  account('alice');
  assert.equal(links.getState().pendingAccountKey, 'auth-alice');
  engine.replayPendingLink(); engine.replayPendingLink();
  await flush();
  assert.deepEqual(navigations, [['push', { pathname: roomPath('cold'), params: { id: 'cold' } }]], 'one owner consumes only at successful dispatch');
  assert.equal(links.getState().pendingLink, null);
  assert.equal(intent({ path: url('cold'), initial: false }), roomPath('cold'), 'duplicate must retain the room, never /');

  reset(); account('alice'); auth.setState({ _hasHydrated: false });
  assert.equal(intent({ path: url('unhydrated'), initial: true }), '/(auth)/login', 'persisted auth cannot mount a room before hydration');
  engine.replayPendingLink(); await flush(); assert.equal(navigations.length, 0);
  auth.setState({ _hasHydrated: true }); engine.replayPendingLink(); await flush();
  assert.equal(navigations[0][1].pathname, roomPath('unhydrated'));

  reset(); account('alice', 'loading');
  assert.equal(intent({ path: url('bootstrap'), initial: true }), '/(auth)/login');
  engine.replayPendingLink(); await flush(); assert.equal(navigations.length, 0);
  account('alice'); engine.replayPendingLink(); await flush();
  assert.equal(navigations[0][1].pathname, roomPath('bootstrap'));

  reset(); account(null); intent({ path: url('old'), initial: true }); account('alice');
  engine.replayPendingLink();
  assert.equal(intent({ path: url('new'), initial: false }), roomPath('new'));
  await flush(); assert.equal(navigations.length, 0, 'older scheduled callback cannot displace a newer warm link');
  engine.replayPendingLink({ currentPath: '/sneaky-lynk/room/new' }); await flush();
  assert.equal(navigations.length, 0, 'already-open destination consumes without another push');
  assert.equal(links.getState().pendingLink, null);

  reset(); intent({ path: url('async-old'), initial: false });
  let resolveProgress;
  engine.replayPendingLink({ canReplay: () => new Promise(resolve => { resolveProgress = resolve; }) });
  const readingProgress = flush();
  intent({ path: url('async-new'), initial: false });
  resolveProgress(true); await readingProgress;
  assert.equal(navigations.length, 0, 'a newer room during the gate request invalidates its old completion');
  assert.equal(links.getState().pendingLink.params.id, 'async-new');

  reset(); intent({ path: url('arrived'), initial: false });
  let gateRead = false;
  engine.replayPendingLink({ currentPath: '/sneaky-lynk/room/arrived', canReplay: async () => { gateRead = true; return true; } });
  assert.equal(links.getState().pendingLink, null, 'exact room arrival finishes pending navigation immediately');
  assert.equal(gateRead, false, 'arrival cannot leave a slow progress callback that hijacks Back to feed');
  engine.replayPendingLink({ currentPath: '/' }); await flush();
  assert.equal(navigations.length, 0);
  const detour = engine.parseIncomingUrl(url('setup-detour'));
  links.getState().setPendingLink(detour, 'auth-alice', true);
  engine.replayPendingLink({ currentPath: '/sneaky-lynk/room/setup-detour', canReplay: async () => false }); await flush();
  assert.equal(links.getState().pendingLink, detour, 'an actual onboarding redirect retains continuation until completed');
  engine.replayPendingLink({ currentPath: '/', canReplay: async () => true }); await flush();
  assert.equal(navigations.at(-1)[1].pathname, roomPath('setup-detour'));

  reset(); intent({ path: url('onboarding'), initial: false });
  engine.replayPendingLink({ canReplay: async () => false }); await flush();
  assert.equal(links.getState().pendingLink.params.id, 'onboarding', 'mandatory onboarding retains the exact destination');
  engine.replayPendingLink({ canReplay: async () => { throw Error('offline'); } }); await flush();
  assert.ok(links.getState().pendingLink, 'unknown gate read never silently loses the room');
  engine.replayPendingLink({ canReplay: async () => true }); await flush();
  assert.equal(navigations.at(-1)[1].pathname, roomPath('onboarding'));

  reset(); intent({ path: url('account'), initial: false }); engine.replayPendingLink();
  account('bob'); account('alice'); await flush();
  assert.equal(navigations.length, 0); assert.equal(links.getState().pendingLink, null, 'A-B-A cannot revive old intent');
  intent({ path: url('logout'), initial: false }); engine.replayPendingLink(); account(null); await flush();
  assert.equal(navigations.length, 0); assert.equal(links.getState().pendingLink, null);
  account('alice'); intent({ path: url('cancelled'), initial: false }); const cleanup = engine.replayPendingLink(); cleanup(); await flush();
  assert.equal(navigations.length, 0, 'effect cleanup cancels delayed navigation');
  reset(); intent({ path: url('superseded'), initial: false }); engine.replayPendingLink();
  intent({ path: 'dvnt://events/42', initial: false }); await flush();
  assert.equal(navigations.length, 0); assert.equal(links.getState().pendingLink, null, 'newer non-room destination also supersedes');
  for (const publicUrl of ['dvnt://u/MixedCase', 'dvnt://e/42', 'dvnt://search']) {
    for (const dispatch of [target => intent({ path: target, initial: false }), engine.handleDeepLink]) {
      reset(); account(null); intent({ path: url('guest-pending'), initial: false });
      const publicDestination = dispatch(publicUrl);
      if (publicDestination) assert.equal(intent({ path: publicUrl, initial: false }), publicDestination, 'duplicate public URL never becomes login');
      assert.equal(links.getState().pendingLink, null, 'newer guest public content clears old room: ' + publicUrl);
      account('alice'); engine.replayPendingLink(); await flush();
      assert.ok(!navigations.some(([, target]) => JSON.stringify(target).includes('guest-pending')));
    }
  }
  reset(); account(null); intent({ path: url('auth-resume'), initial: false });
  intent({ path: 'dvnt://login', initial: false });
  assert.equal(links.getState().pendingLink.params.id, 'auth-resume', 'auth transition retains room');
  account('alice');

  console.log('PASS actual native cold/warm intents, bootstrap, one-shot deferred login replay, duplicate events, newer destination, onboarding hold/retry and logout/account/cleanup races');

  await renderedLayoutReplay();

  const aasa = load('apps/web/src/app/.well-known/apple-app-site-association/route.ts', { 'next/server': { NextResponse: { json: data => data } } }).GET();
  const components = aasa.applinks.details.flatMap(detail => detail.components);
  const claimed = pathname => { const first=components.find(component=>new RegExp('^'+component['/'].replaceAll('*','.*')+'$').test(pathname));return !!first&&!first.exclude; };
  for (const p of ['/sneaky-lynk/room/room-id', '/sneaky-lynk/room-id', '/sl/room-id', '/sneaky/room-id', '/feed/sneaky-lynk/room/room-id', '/feed/sneaky-lynk/room-id']) assert.ok(claimed(p), p);
  assert.ok(!claimed('/public/events/42/reviews'), 'keep browser-only review email landing');
  for(const p of ['/sneaky-lynk/create','/sneaky-lynk/billing','/sneaky-lynk/room','/sneaky/success','/sneaky/cancel']){assert.equal(claimed(p),false,'room aliases do not intercept unrelated web flow');assert.equal(claimed(p+'/'),false);}
  console.log('PASS repository AASA claims all supported Lynk URL spellings; physical OS association remains untested');

  let callbackResolve; const requests = [], browser = [], refreshes = [], effectCleanup = [];
  const fakeReact = { useMemo: factory => factory(), useRef: value => ({ current: value }), useEffect: callback => effectCleanup.push(callback()) };
  const hook = load('packages/app/lib/hooks/use-begin-verification.ts', {
    react: fakeReact, zustand: { createStore: require('zustand/vanilla').createStore, useStore: (store, select) => select(store.getState()) },
    'expo-router': { usePathname: () => '/sneaky-lynk/room/verified-room' },
    'expo-web-browser': { openBrowserAsync: async target => browser.push(target) },
    '@dvnt/app/lib/stores/auth-store': { useAuthStore: auth }, '@dvnt/app/lib/deep-linking/link-engine': engine,
    '@dvnt/app/features/sneaky-lynk/room-links': roomHelpers,
    '@dvnt/app/lib/hooks/use-age-verification': { useStartVerification: () => ({ mutateAsync: args => { requests.push(args); return new Promise(resolve => { callbackResolve = resolve; }); } }), useRefreshVerificationStatus: () => () => refreshes.push(true) },
    '@dvnt/observability/flows': { onboardingCheckpoint() {} },
  }).useBeginVerification();
  let operation = hook.begin();
  assert.deepEqual(requests[0], { returnUrl: 'dvnt://sneaky-lynk/room/verified-room' });
  callbackResolve({ url: 'https://provider.example/verification' }); await operation;
  assert.equal(browser.length, 1); assert.equal(refreshes.length, 1);
  operation = hook.begin(); account('bob'); account('alice'); callbackResolve({ url: 'https://provider.example/stale' }); await operation;
  assert.equal(browser.length, 1, 'stale verification startup cannot open for a changed account');
  operation = hook.begin(); effectCleanup.forEach(cleanup => cleanup()); callbackResolve({ url: 'https://provider.example/stale' }); await operation;
  assert.equal(browser.length, 1, 'unmounted verification startup cannot launch');
  console.log('PASS native verification uses exact room callback and ignores delayed account/unmount results; no synthetic provider approval or auto-admission');
})().catch(error => { console.error(error); process.exitCode = 1; });
