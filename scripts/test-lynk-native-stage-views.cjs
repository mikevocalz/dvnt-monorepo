/**
 * The app stage on the layout module, through React adapters: Grid pages with
 * "People 1 to 8 of 50", page buttons, the View choice, the phone decode cap
 * (video only for decode claims, everyone else audio only) and that paging
 * never remounts a tile. Not a device test: no native renderer or media.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const dependencyPaths = [process.env.LYNK_PROBE_DEPS || process.cwd()];
const resolve = (name) => require.resolve(name, { paths: dependencyPaths });
const dependency = (name) => require(resolve(name));

(async () => {
  const { Window } = await import(pathToFileURL(resolve('happy-dom')).href);
  const window = new Window();
  global.window = window;
  global.document = window.document;
  global.HTMLElement = window.HTMLElement;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.__size = { width: 366, height: 619 };
  global.__tiles = {};
  global.__mounts = {};
  global.__announced = [];
  const React = dependency('react');
  const { createRoot } = dependency('react-dom/client');
  const bundle = await dependency('esbuild').build({
    entryPoints: [path.join(__dirname, '../packages/app/features/sneaky-lynk/ui/RoomStage.tsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    plugins: [{ name: 'native-stage-views-adapter', setup(build) {
      build.onResolve({ filter: /^(react|react\/jsx-runtime|zustand|zustand\/vanilla)$/ }, ({ path: name }) => ({ path: resolve(name), external: true }));
      build.onResolve({ filter: /^(react-native|react-native-safe-area-context|\.\/VideoGrid|\.\/RoomVideoPlayback)$/ }, ({ path: name }) => ({ path: name, namespace: 'adapter' }));
      build.onLoad({ filter: /.*/, namespace: 'adapter' }, ({ path: name }) => ({ loader: 'jsx', contents: name === 'react-native' ? `
        import React, {useLayoutEffect} from 'react';
        export function View({children, testID, onLayout, style, accessibilityRole}) {
          const {width,height}=globalThis.__size;
          useLayoutEffect(()=>{if(testID==='lynk-native-stage')onLayout?.({nativeEvent:{layout:{width,height}}})},[width,height,testID]);
          return <div data-testid={testID} role={accessibilityRole}>{children}</div>;
        }
        export const Text=({children,testID})=><span data-testid={testID}>{children}</span>;
        export const Pressable=({children,onPress,accessibilityLabel,disabled,accessibilityRole,accessibilityState})=><button aria-label={accessibilityLabel} disabled={disabled} role={accessibilityRole} aria-checked={accessibilityState?.checked} onClick={onPress}>{children}</button>;
        export const StyleSheet={create:s=>s};
        export const Platform={OS:'ios'};
        export const AccessibilityInfo={announceForAccessibility:(m)=>globalThis.__announced.push(m)};
        export const useWindowDimensions=()=>({width:390,height:844});
      ` : name === 'react-native-safe-area-context' ? `export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});`
        : name === './RoomVideoPlayback' ? `export const RoomVideoPlaybackProvider=({children})=>children;`
        : `
        import React,{useEffect} from 'react';
        export function VideoTile({participant,videoPaused,isSpeaking}) {
          const id=participant.id;
          globalThis.__tiles[id]={videoPaused:!!videoPaused,isSpeaking};
          useEffect(()=>{globalThis.__mounts[id]=(globalThis.__mounts[id]||0)+1},[]);
          return <div data-participant={id} />;
        }` }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, module, module.exports);
  const { RoomStage } = module.exports;
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  const participants = Array.from({ length: 50 }, (_, i) => ({
    id: `p${i}`, user: { id: `p${i}`, username: `Person ${i}` },
    role: i === 0 ? 'host' : 'participant', isLocal: i === 49, isCameraOn: true, isMicOn: true,
  }));
  const calls = { page: [], view: [], layers: [] };
  let page = 0;
  let prefs = { view: 'grid', density: 'default', hideNoVideo: false, hideSelf: false };
  const render = async () => {
    await React.act(async () => root.render(React.createElement(RoomStage, {
      participants, activeSpeakers: new Set(), isHost: false, hostUserId: 'p0', prefs, page,
      onPageChange: (next) => { calls.page.push(next); },
      onViewChange: (view) => { calls.view.push(view); },
      onVideoLayers: (layers) => { calls.layers.push(layers); },
    })));
  };
  const byTestId = (id) => element.querySelector(`[data-testid="${id}"]`);
  const button = (label) => element.querySelector(`button[aria-label="${label}"]`);

  await render();
  assert.equal(byTestId('lynk-native-page-text').textContent, 'People 1 to 8 of 50');
  assert.equal(button('Previous page').disabled, true, 'previous is disabled on page 1, never hidden');
  assert.equal(button('Next page').disabled, false);
  await React.act(async () => button('Next page').click());
  assert.deepEqual(calls.page, [1], 'next asks for page 2');
  assert.equal(element.querySelectorAll('[data-participant]').length, 50, 'every person keeps a mounted tile');

  page = 1;
  await render();
  assert.equal(byTestId('lynk-native-page-text').textContent, 'People 9 to 16 of 50');
  assert.equal(global.__announced.at(-1), 'People 9 to 16 of 50', 'iOS hears the new page once');
  for (let i = 0; i < 50; i++) assert.equal(global.__mounts[`p${i}`], 1, `p${i} never remounts on a page change`);

  const layers = calls.layers.at(-1);
  const drawn = Object.keys(layers);
  assert.ok(drawn.length > 0 && drawn.length <= 12, `phone decodes at most 12 videos, got ${drawn.length}`);
  for (let i = 0; i < 49; i++) {
    const id = `p${i}`;
    assert.equal(global.__tiles[id].videoPaused, !drawn.includes(id), `${id}: video only when it has a decode claim`);
  }
  assert.equal(global.__tiles.p49.videoPaused, false, 'your own preview is never paused');

  await React.act(async () => button('View: Grid').click());
  const radios = [...element.querySelectorAll('button[role="radio"]')].map((b) => [b.textContent, b.getAttribute('aria-checked')]);
  assert.deepEqual(radios, [['Hosts', 'false'], ['Speaker', 'false'], ['Grid', 'true']]);
  await React.act(async () => element.querySelectorAll('button[role="radio"]')[1].click());
  assert.deepEqual(calls.view, ['speaker']);

  prefs = { ...prefs, view: 'speaker' };
  await render();
  assert.equal(byTestId('lynk-native-page-text'), null, 'Speaker view has no page band');
  assert.ok(button('View: Speaker'));
  for (let i = 0; i < 50; i++) assert.equal(global.__mounts[`p${i}`], 1, `p${i} never remounts on a view change`);

  await React.act(async () => root.unmount());
  await window.happyDOM.close();
  console.log('PASS native stage views: Grid pages read "People 1 to 8 of 50" and "People 9 to 16 of 50", page buttons, View choice, phone decode cap of 12 with the rest paused and audio only, no remounts across pages and views. React adapters only; no device, renderer or media.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
