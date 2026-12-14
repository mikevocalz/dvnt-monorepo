#!/usr/bin/env node
/**
 * Render the production SiteChrome -> AppShell / WebAppShell composition.
 * Only routing, auth/services, marketing imports and visual leaves are fixtures.
 * No media, live room, account, network, build or device permission is used.
 * Run: NODE_PATH=/path/to/tools/node_modules node scripts/test-lynk-shell-chrome.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { build } = require('esbuild');
const ROOT = path.resolve(__dirname, '..');
const ROOMS = ['/feed/sneaky-lynk/room/fixture-room', '/feed/lynk/fixture-room'];
const NORMAL = ['/feed/messages', '/feed/sneaky-lynk/create', '/feed/sneaky-lynk/billing'];

const fixtures = new Map([
  ['fixture', `
    import {useSyncExternalStore} from 'react';
    const listeners=new Set();
    let state={pathname:'/',feedLayout:true,auth:{isAuthenticated:false,_hasHydrated:false,authStatus:'loading',user:null}};
    export const f={mounts:0,unmounts:0,routes:[],pendingSessions:[],sessionReads:0,
      set(patch){state={...state,...patch};listeners.forEach(fn=>fn())},
      auth(patch){this.set({auth:{...state.auth,...patch}})},
      state:()=>state,
      router:{push(url){f.routes.push(['push',url]);f.set({pathname:url})},replace(url){f.routes.push(['replace',url])}}};
    export const useFixture=()=>useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>state,()=>state);
    export function useAuthStore(select){return select(useFixture().auth)}
    useAuthStore.getState=()=>({...state.auth,setUser(user){f.auth({user,isAuthenticated:!!user,authStatus:user?'authenticated':'anonymous'})}});
  `],
  ['expo-haptics', `export const impactAsync=()=>{throw Error('Haptics must not run')};export const ImpactFeedbackStyle={};export const notificationAsync=impactAsync;export const NotificationFeedbackType={};`],
  ['solito/navigation', `import {f,useFixture} from 'fixture';export const usePathname=()=>useFixture().pathname;export const useRouter=()=>f.router;`],
  ['@dvnt/app/lib/stores/auth-store', `export {useAuthStore} from 'fixture';`],
  ['@dvnt/app/lib/stores/guest-checkout-store', `export const useGuestCheckoutStore=select=>select({open:false,eventId:null});`],
  ['@dvnt/app/lib/hooks/use-notifications-query', `export const useBadges=()=>({data:{unread:0}});`],
  ['@dvnt/app/lib/hooks/use-messages', `export const useUnreadMessageCount=()=>({data:0});`],
  ['@dvnt/app/lib/auth/supabase-jwt', `export const ensureSupabaseJwt=async()=>{};`],
  ['@dvnt/app/lib/auth/review-return', `export const clearReviewReturnOutsideSetup=()=>{};`],
  ['@dvnt/app/lib/auth-client', `import {f} from 'fixture';export const getSession=()=>{f.sessionReads++;return new Promise(resolve=>f.pendingSessions.push(resolve))};export const resumeAuthSession=async()=>{throw Error('Unexpected session resume')};`],
  ['@dvnt/app/lib/api/events', `export const eventsApi={getLynkEventDoor:async()=>null};`],
  ['@dvnt/app/lib/api/privileged', `export const syncAuthUser=async()=>{throw Error('Unexpected profile request')};`],
  ['@dvnt/app/lib/auth/hydrate-auth-profile', `export const hydrateAuthProfile=user=>user;`],
  ['@dvnt/app/lib/auth/continuation-guard', `export const captureAuthContinuation=()=>({isCurrent:()=>true,release(){}});`],
  ['@dvnt/app/lib/auth/session-lifecycle', `export const getSessionLifecycle=()=>({epoch:1,authId:'fixture-auth'});`],
  ['@dvnt/app/features/screens/landing/sections/GlassHeader', `export const GlassHeader=()=>null;`],
  ['@dvnt/app/features/screens/landing/sections/Footer', `export const Footer=()=>null;`],
  ['next/dynamic', `import React from 'react';export default function dynamic(loader){return function MarketingLeaf(){return React.createElement('div',{'data-marketing-chrome':String(loader).includes('GlassHeader')?'header':'footer'})}}`],
  ['@dvnt/app/components/logo', `import React from 'react';export default function Logo(){return <span data-brand-logo>DVNT</span>}`],
  ['@dvnt/app/components/ui/html', `
    import React from 'react';import {StyleSheet} from 'react-native';
    export const Main=({children,style,...props})=><main {...props} style={StyleSheet.flatten(style)}>{children}</main>;
    export const Header=({children,style,...props})=><header {...props} style={StyleSheet.flatten(style)}>{children}</header>;
  `],
]);

async function loadComposition() {
  const bundle = await build({
    stdin: { resolveDir: ROOT, loader: 'tsx', contents: `
      import React,{useEffect} from 'react';
      import {SiteChrome} from './apps/web/src/components/site-chrome';
      import {WebAppShell} from './packages/app/components/web-app-shell.web';
      import {f,useFixture} from 'fixture';
      export {f};
      export {roomReturnPath} from './packages/app/lib/auth/room-return';
      export {lynkRoomShareUrl} from './packages/app/features/sneaky-lynk/room-links';
      export {shareUrls} from './packages/app/lib/deep-linking/share-link';
      // A media-lifetime sentinel, not a copied room/header implementation.
      function Page(){useEffect(()=>{f.mounts++;return()=>{f.unmounts++}},[]);
        return <section data-page-probe><input aria-label="Preserved room state" defaultValue="unchanged"/>
          <button aria-label="Leave fixture room" onClick={()=>f.router.push('/feed/messages')}>Leave</button></section>}
      export function Tree(){const state=useFixture();const page=<Page key={state.pathname}/>;
        return <SiteChrome>{state.feedLayout?<WebAppShell>{page}</WebAppShell>:page}</SiteChrome>}
    ` },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx', jsxImportSource: 'react' } },
    nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
    plugins: [{ name: 'synthetic-service-boundaries', setup(b) {
      b.onResolve({filter: /.*/}, args => {
        if (fixtures.has(args.path)) return {path:args.path,namespace:'fixture'};
        if (args.path === 'react-native') return {path:require.resolve('react-native-web'),external:true};
        if (args.path.startsWith('@dvnt/app/')) {
          const base=path.join(ROOT,'packages/app',args.path.slice('@dvnt/app/'.length));
          const resolved=['.web.tsx','.web.ts','.tsx','.ts','/index.ts'].map(ext=>base+ext).find(fs.existsSync);
          assert.ok(resolved,'Unresolved app import: '+args.path);return {path:resolved};
        }
        if (args.path.startsWith('@/')) return {path:path.join(ROOT,'apps/web/src',args.path.slice(2)+'.tsx')};
      });
      b.onLoad({filter:/.*/,namespace:'fixture'}, args=>({contents:fixtures.get(args.path),loader:'tsx',resolveDir:ROOT}));
    }}],
  });
  const module={exports:{}};
  new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(__filename),module,module.exports);
  return module.exports;
}

// TransitionStack must be expo-router's own Stack, not a second navigator
// (a separate native stack desyncs from the router's navigation context).
// Bundle the real module with expo-router replaced by a sentinel and compare
// identities; the header contracts below read that Stack's props.
async function checkTransitionStackIsRouterStack() {
  const bundle = await build({
    entryPoints: [path.join(ROOT, 'packages/app/lib/navigation/transition-stack.tsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
    plugins: [{ name: 'expo-router-boundary', setup(b) {
      b.onResolve({ filter: /^expo-router$/ }, () => ({ path: 'expo-router', namespace: 'boundary' }));
      b.onLoad({ filter: /.*/, namespace: 'boundary' }, () => ({ loader: 'js', contents: 'module.exports=globalThis.__expoRouterBoundary;' }));
    } }],
  });
  const routerStack = Object.assign(function Stack() { return null; }, { Screen: function StackScreen() { return null; } });
  const otherStack = Object.assign(function Stack() { return null; }, { Screen: function StackScreen() { return null; } });
  const load = (Stack) => {
    globalThis.__expoRouterBoundary = { Stack };
    const loaded = { exports: {} };
    new Function('require', 'module', 'exports', bundle.outputFiles[0].text)((name) => { throw Error('Unexpected runtime import ' + name); }, loaded, loaded.exports);
    delete globalThis.__expoRouterBoundary;
    return loaded.exports.TransitionStack;
  };
  const TransitionStack = load(routerStack);
  assert.equal(TransitionStack, routerStack, 'TransitionStack is the Stack exported by expo-router');
  assert.equal(TransitionStack.Screen, routerStack.Screen, 'its screens are the router Stack.Screen');
  assert.equal(load(otherStack), otherStack, 'the export follows the boundary, it is not a copy');
  console.log('PASS TransitionStack is expo-router Stack itself (bundled module, boundary identity).');
}

// The Expo Router files under apps/mobile must hand the router the shared
// layouts checked above. Bundle each route file with its shared layout swapped
// for a sentinel and compare the default export the router would mount.
async function checkMobileRoutesUseSharedLayouts() {
  for (const suffix of ['_layout', 'sneaky-lynk/_layout']) {
    const shared = '@dvnt/app/features/routes/screens/(protected)/' + suffix;
    const bundle = await build({
      entryPoints: [path.join(ROOT, 'apps/mobile/app/(protected)', suffix + '.tsx')],
      bundle: true, write: false, platform: 'node', format: 'cjs',
      plugins: [{ name: 'shared-layout-sentinel', setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => args.path === shared ? { path: shared, namespace: 'sentinel' } : args.kind === 'entry-point' ? undefined : { errors: [{ text: 'Unexpected import ' + args.path }] });
        b.onLoad({ filter: /.*/, namespace: 'sentinel' }, () => ({ loader: 'js', contents: 'module.exports=globalThis.__sharedLayout;' }));
      } }],
    });
    const layout = function SharedLayout() { return null; };
    globalThis.__sharedLayout = { __esModule: true, default: layout, unstable_settings: { initialRouteName: suffix } };
    const loaded = { exports: {} };
    new Function('require', 'module', 'exports', bundle.outputFiles[0].text)((name) => { throw Error('Unexpected runtime import ' + name); }, loaded, loaded.exports);
    delete globalThis.__sharedLayout;
    assert.equal(loaded.exports.default, layout, suffix + ': the mobile route mounts the shared layout');
    assert.deepEqual(loaded.exports.unstable_settings, { initialRouteName: suffix }, suffix + ': route settings come from the shared layout');
  }
  console.log('PASS apps/mobile (protected) and sneaky-lynk routes export the shared layouts (bundled, sentinel identity).');
}

// Native navigator contracts: render the shared Expo Router layouts with a
// Stack sentinel that records the options each screen receives, then check the
// recorded options. Services, icons and leaf components are inert stubs; this
// does not run UIKit or Expo Router itself. Platform.select runs at module
// load, so each layout is evaluated once per platform.
const stackStubNames = new Map();
const STACK_FAKES = {
  'stack-sentinel': `
    const f = globalThis.__stackProbe;
    export function Stack({ screenOptions, children }) { f.stacks.push({ screenOptions }); return children ?? null; }
    Stack.Screen = function StackScreen({ name, options }) { f.screens.push({ name, options, hasOptions: options !== undefined }); return null; };
    export const usePathname = () => '/', useRouter = () => ({ push() {}, replace() {}, back() {} });`,
  // The real transition-stack module runs, so the app stack gets the router
  // Stack only through TransitionStack (its identity is checked separately).
  'expo-router': `export * from 'stack-sentinel';`,
  'react-native': `
    const f = globalThis.__stackProbe;
    export const Platform = { get OS() { return f.os; }, select: (o) => (f.os in o ? o[f.os] : o.default) };
    export const View = ({ children }) => children ?? null, Text = View, Pressable = View;`,
  // Signed out, so the layout's account effects and selectors have nothing to do.
  '@dvnt/app/lib/stores/auth-store': `
    const state = { user: null, isAuthenticated: false, _hasHydrated: true, authStatus: 'unauthenticated' };
    export const useAuthStore = (select) => select(state); useAuthStore.getState = () => state; useAuthStore.subscribe = () => () => {};`,
};
const stackStub = (name) => `
  // Wrappers such as AppDrawerHost must still render the Stack they wrap.
  const component = ({ children }) => (typeof children === 'function' ? null : children ?? null);
  const inert = () => new Proxy(function () {}, { get: (_t, key) => key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : inert(), apply: () => inert() });
  ${[...(stackStubNames.get(name) || [])].map((n) => `export const ${n} = ${/^[A-Z]/.test(n) ? 'component' : 'inert()'};`).join('\n')}
  export default component;
`;
async function renderLayout(file) {
  const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
  const make = () => build({
    entryPoints: [path.join(ROOT, file)], bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
    plugins: [{ name: 'stack-sentinel', setup(b) {
      b.onResolve({ filter: /^(react|react\/jsx-runtime)$/ }, (args) => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point' || (args.path.startsWith('.') && args.namespace !== 'fake')) return undefined;
        if (args.path === '@dvnt/app/lib/navigation/transition-stack') return { path: path.join(ROOT, 'packages/app/lib/navigation/transition-stack.tsx') };
        if (Object.hasOwn(STACK_FAKES, args.path)) return { path: args.path, namespace: 'fake' };
        return { path: args.path, namespace: 'stub' };
      });
      b.onLoad({ filter: /.*/, namespace: 'fake' }, (args) => ({ loader: 'jsx', contents: STACK_FAKES[args.path] }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'jsx', contents: stackStub(args.path) }));
    } }],
  });
  let output;
  for (let attempt = 0; !output; attempt++) {
    try { output = (await make()).outputFiles[0].text; } catch (error) {
      const missing = (error.errors || []).map((e) => /No matching export in "stub:(.+)" for import "(.+)"/.exec(e.text)).filter(Boolean);
      if (!missing.length || attempt > 5) throw error;
      for (const [, mod, name] of missing) stackStubNames.set(mod, new Set([...(stackStubNames.get(mod) || []), name]));
    }
  }
  const results = {};
  for (const os of ['ios', 'android', 'web']) {
    const probe = globalThis.__stackProbe = { os, stacks: [], screens: [] };
    const loaded = { exports: {} };
    new Function('require', 'module', 'exports', output)(require, loaded, loaded.exports);
    renderToStaticMarkup(React.createElement(loaded.exports.default));
    results[os] = probe;
  }
  delete globalThis.__stackProbe;
  return results;
}
async function checkNativeStack() {
  const React = require('react');
  const shared = 'packages/app/features/routes/screens/(protected)/';
  const outer = await renderLayout(shared + '_layout.tsx');
  for (const [os, { stacks, screens }] of Object.entries(outer)) {
    assert.equal(stacks.length, 1, os + ': one app stack');
    // headerShown:false precedes the platform transition spread, so a spread
    // that set headerShown would change this value.
    assert.equal(stacks[0].screenOptions.headerShown, false, os + ': the app stack hides the global header, transition config included');
    assert.ok(Object.keys(stacks[0].screenOptions).length > 2, os + ': the transition config is applied');
    const tabs = screens.find((s) => s.name === '(tabs)');
    assert.ok(tabs, os + ': the tabs screen is registered');
    assert.equal(tabs.options.headerShown, true, os + ': only the tabs screen restores a header');
    assert.equal(typeof tabs.options.header, 'function', os + ': the tabs header is a render function');
    const header = tabs.options.header();
    assert.ok(React.isValidElement(header) && /^TabsHeader\d*$/.test(header.type.name), os + ': the tabs header renders TabsHeader');
    for (const screen of screens.filter((s) => /^sneaky-lynk(?:\/|$)|^lynk(?:\/|$)/.test(s.name))) {
      if (screen.hasOptions) assert.equal(screen.options.headerShown, false, os + ': ' + screen.name + ' hides the header');
    }
  }
  const nested = await renderLayout(shared + 'sneaky-lynk/_layout.tsx');
  for (const [os, { stacks, screens }] of Object.entries(nested)) {
    assert.equal(stacks.length, 1, os + ': one Lynk stack');
    assert.equal(stacks[0].screenOptions.headerShown, false, os + ': the Lynk stack hides headers');
    const room = screens.find((s) => s.name === 'room/[id]');
    assert.ok(room, os + ': the room screen is registered');
    assert.equal(room.options.gestureEnabled, false, os + ': the room screen disables the back gesture');
    assert.equal(room.options.headerShown ?? stacks[0].screenOptions.headerShown, false, os + ': the room screen shows no header');
  }
  console.log('PASS native stacks (rendered with a Stack sentinel on ios, android and web): app and room stacks hide global headers; only tabs restore TabsHeader; room gestures stay guarded.');
}

(async()=>{
  const {Window}=await import(require.resolve('happy-dom'));
  const window=new Window({url:'https://fixture.invalid/feed/messages',width:390,height:844});
  const originals=new Map();
  for(const name of ['window','document','navigator','HTMLElement','Element','Node','ShadowRoot','Event','MutationObserver','ResizeObserver','fetch','requestAnimationFrame','cancelAnimationFrame','getComputedStyle','IS_REACT_ACT_ENVIRONMENT']){
    originals.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{configurable:true,writable:true,value:name==='IS_REACT_ACT_ENVIRONMENT'?true:name==='window'?window:typeof window[name]==='function'&&['requestAnimationFrame','cancelAnimationFrame','getComputedStyle'].includes(name)?window[name].bind(window):window[name]});
  }
  let networkRequests=0;
  window.fetch=globalThis.fetch=()=>{networkRequests++;throw Error('Network is forbidden in shell regression')};
  const React=require('react'),{createRoot,hydrateRoot}=require('react-dom/client'),{renderToString}=require('react-dom/server');
  Object.defineProperty(document.documentElement,'clientWidth',{configurable:true,get:()=>window.innerWidth});
  Object.defineProperty(document.documentElement,'clientHeight',{configurable:true,get:()=>window.innerHeight});
  const {Tree,f,roomReturnPath,lynkRoomShareUrl,shareUrls}=await loadComposition();
  const errors=[];const originalError=console.error;console.error=(...args)=>{errors.push(args.map(String).join(' '));originalError(...args)};
  let root=null,container;
  const act=fn=>React.act(async()=>{await fn();await Promise.resolve()});
  const auth={isAuthenticated:true,_hasHydrated:true,authStatus:'authenticated',user:{id:'fixture-user',authId:'fixture-auth',username:'fixture'}};
  const resize=width=>act(()=>{window.happyDOM.setWindowSize({width,height:844});window.dispatchEvent(new window.Event('resize'))});
  const chromeAbsent=label=>{assert.equal(document.querySelectorAll('[aria-label="App header"]').length,0,label+' app header');assert.equal(document.querySelectorAll('nav[aria-label="Primary"]').length,0,label+' rail/tab bar');assert.equal(document.querySelectorAll('[data-marketing-chrome]').length,0,label+' marketing chrome');assert.equal(document.querySelectorAll('[data-brand-logo]').length,0,label+' site logo')};
  const normalChrome=(width,feedLayout=true)=>{assert.equal(document.querySelectorAll('nav[aria-label="Primary"]').length,1,'one primary nav');assert.equal(!!document.querySelector('[aria-label="App header"]'),width<768,'mobile app header');assert.equal(!!document.querySelector('[data-dvnt-tab-bar]'),width<768,'mobile portalled tabs');assert.equal(document.querySelectorAll('[data-marketing-chrome]').length,0,'no marketing for authenticated app');if(feedLayout)assert.match(document.querySelector('main main')?.className||'',/pb-\[calc\(env\(safe-area-inset-bottom\)\+88px\)\]/,'normal routes restore bottom clearance')};
  const reset=async(pathname,initialAuth,hydrate=false,feedLayout=true)=>{
    if(root)await act(()=>root.unmount());
    document.body.innerHTML='<div id="root"></div>';container=document.getElementById('root');
    f.routes.length=0;f.pendingSessions.length=0;f.mounts=0;f.unmounts=0;f.set({pathname,auth:initialAuth,feedLayout});
    if(hydrate){container.innerHTML=renderToString(React.createElement(Tree));chromeAbsent('server render');await act(()=>{root=hydrateRoot(container,React.createElement(Tree),{onRecoverableError:error=>errors.push(String(error))})})}
    else await act(()=>{root=createRoot(container);root.render(React.createElement(Tree))});
  };
  try {
    for(const route of ROOMS){
      await resize(390);
      await reset(route,{isAuthenticated:false,_hasHydrated:false,authStatus:'loading',user:null},true);
      chromeAbsent(route+' hydration');assert.equal(f.mounts,0,'no protected content before hydration');
      await act(()=>f.auth({_hasHydrated:true,authStatus:'anonymous'}));
      chromeAbsent(route+' guest');assert.equal(f.mounts,0,'guest never mounts protected room');assert.ok(f.routes.some(([kind])=>kind==='replace'),'guest receives auth redirect');
      await act(()=>f.auth(auth));
      chromeAbsent(route+' authenticated');assert.equal(f.mounts,1,'authenticated room mounts once');
      const sentinel=document.querySelector('[data-page-probe]');const input=sentinel.querySelector('input');input.value='room remains mounted';
      assert.equal(sentinel.closest('main').className,'','immersive room has no app-header/tab clearance');
      for(const width of [767,768,1024,1440,390]){
        await resize(width);chromeAbsent(route+' width '+width);
        assert.ok(document.querySelector('[data-page-probe]')===sentinel,'breakpoints preserve the room node');assert.equal(input.value,'room remains mounted');assert.equal(f.mounts,1);assert.equal(f.unmounts,0);
      }
      // Use a page exit action, then route changes representing Back/Forward.
      await act(()=>document.querySelector('[aria-label="Leave fixture room"]').click());normalChrome(390);
      for(const pathname of NORMAL){
        await act(()=>f.set({pathname}));normalChrome(390);
        const page=document.querySelector('[data-page-probe]');const mounts=f.mounts;
        for(const width of [768,1440,767,390]){await resize(width);normalChrome(width);assert.ok(document.querySelector('[data-page-probe]')===page,'real AppShell preserves its child across breakpoints');assert.equal(f.mounts,mounts)}
        await act(()=>f.set({pathname:route}));chromeAbsent('back into room');
        await act(()=>f.set({pathname}));normalChrome(390);
      }
      await reset(route,auth,true);chromeAbsent('cached authenticated SSR/hydration');assert.equal(f.mounts,1);
      console.log('PASS '+route+': SSR/hydration, guest gating, immersive shell, stable room across breakpoints, exit and Back/Forward chrome restoration.');
    }
    // /video/room is a real legacy frontend route, NOT a child of the /feed
    // layout. Exercise SiteChrome directly, preserving its existing auth policy.
    await resize(390);
    await reset('/video/room/fixture-room',{isAuthenticated:false,_hasHydrated:false,authStatus:'loading',user:null},true,false);
    chromeAbsent('legacy frontend hydration');assert.equal(f.mounts,1);
    const legacyPage=document.querySelector('[data-page-probe]');
    await act(()=>f.auth({_hasHydrated:true,authStatus:'anonymous'}));chromeAbsent('legacy signed-out room');
    await act(()=>f.auth(auth));chromeAbsent('legacy authenticated room');
    for(const width of [767,768,1440,390]){
      await resize(width);chromeAbsent('legacy width '+width);
      assert.ok(document.querySelector('[data-page-probe]')===legacyPage,'legacy room survives auth and breakpoint changes');assert.equal(f.mounts,1);assert.equal(f.unmounts,0);
    }
    await act(()=>f.set({pathname:'/video/rooms'}));normalChrome(390,false);
    const listingPage=document.querySelector('[data-page-probe]');const listingMounts=f.mounts;
    for(const width of [768,1440,390]){await resize(width);normalChrome(width,false);assert.ok(document.querySelector('[data-page-probe]')===listingPage);assert.equal(f.mounts,listingMounts)}
    await act(()=>f.set({pathname:'/video/room/fixture-room'}));chromeAbsent('return to legacy room');
    await act(()=>f.set({pathname:'/video/rooms'}));normalChrome(390,false);
    console.log('PASS legacy /video/room frontend-only shell: no site logo/header before or after auth, stable content on resize, listing navigation restored on exit.');
    // Generated HTTPS links and legacy aliases normalize through the same
    // real helper used by middleware; config redirects are independently run
    // by test-lynk-web-routes.cjs. Render the resulting canonical destination.
    const generated=[lynkRoomShareUrl('fixture-room'),shareUrls.sneakyLynk('fixture-room')];
    const aliases=[...generated.map(url=>new URL(url).pathname),'/sneaky/fixture-room','/sneaky-lynk/fixture-room','/feed/sneaky-lynk/fixture-room','/feed/sneaky-lynk/room/fixture-room/'];
    await reset('/feed/messages',auth);
    for(const alias of aliases){
      const target=roomReturnPath(alias+'?title=Ignored&returnTo=%2Ffeed');assert.equal(target,ROOMS[0],alias+' canonical target');
      await act(()=>f.set({pathname:target}));chromeAbsent(alias);
      await act(()=>f.set({pathname:'/feed/messages'}));normalChrome(390);
    }
    console.log('PASS generated invite URLs and legacy aliases: middleware normalization enters the chrome-free shell and exit restores navigation.');
    // A persisted profile is insufficient for the canonical room: execute the
    // real WebAppShell bootstrap and release only the synthetic session read.
    await reset(ROOMS[0],{...auth,_hasHydrated:false,authStatus:'loading'},true);
    await act(()=>f.auth({_hasHydrated:true}));chromeAbsent('pending session');assert.equal(f.mounts,0);assert.equal(f.pendingSessions.length,1);
    await act(()=>f.pendingSessions.shift()({data:{session:{id:'fixture-session'},user:{id:'fixture-auth'}},error:null}));
    chromeAbsent('confirmed session');assert.equal(f.mounts,1);assert.equal(f.state().auth.authStatus,'authenticated');
    await act(()=>f.auth({isAuthenticated:false,authStatus:'anonymous',user:null}));chromeAbsent('logout in room');assert.equal(document.querySelectorAll('[data-page-probe]').length,0);
    console.log('PASS canonical session bootstrap: no room before verified fixture session; logout unmounts protected content without showing global chrome.');
    await checkNativeStack();await checkTransitionStackIsRouterStack();await checkMobileRoutesUseSharedLayouts();assert.equal(networkRequests,0,'no fixture attempted network IO');assert.deepEqual(errors,[],'no render, hydration or runtime errors');
  } finally {
    if(root)await act(()=>root.unmount());console.error=originalError;await window.happyDOM.close();
    for(const [name,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name]}
  }
})().catch(error=>{console.error(error);process.exitCode=1});
