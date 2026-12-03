#!/usr/bin/env node
/**
 * Rejoin after a lost connection, native and web, in a happy-dom document.
 * The production components render through thin host adapters; presses are
 * real DOM clicks. Source contracts check that both rooms wire Rejoin to the
 * room's existing entry path rather than a new one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const resolve = name => require.resolve(name, { paths: [ROOT, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)] });
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let React, createRoot, act, window;
test.before(async () => {
  const { Window } = await import(resolve('happy-dom'));
  window = new Window({ url: 'https://fixture.invalid/' });
  Object.assign(global, { window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  React = require(resolve('react'));
  ({ createRoot } = require(resolve('react-dom/client')));
  ({ act } = React);
});

function load(rel, modules) {
  const module = { exports: {} };
  const js = ts.transpileModule(read(rel), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Function('require', 'module', 'exports', js)(name => {
    if (name in modules) return modules[name];
    throw Error(`Unexpected import ${name} in ${rel}`);
  }, module, module.exports);
  return module.exports;
}

function nativeHosts() {
  const h = React.createElement;
  const style = value => (typeof value === 'function' ? value({ pressed: false }) : value);
  return {
    View: ({ children, accessibilityLiveRegion }) => h('div', { 'aria-live': accessibilityLiveRegion }, children),
    Text: ({ children }) => h('span', null, children),
    ActivityIndicator: () => h('i', { 'data-spinner': '' }),
    // Pressable in RN ignores presses while disabled; a DOM button does the same.
    Pressable: ({ children, onPress, disabled, accessibilityLabel, accessibilityState, style: s }) => {
      style(s);
      return h('button', { type: 'button', onClick: onPress, disabled: !!disabled, 'aria-label': accessibilityLabel, 'aria-busy': accessibilityState?.busy ? 'true' : undefined }, children);
    },
  };
}

async function mount(element) {
  const node = document.createElement('div');
  document.body.appendChild(node);
  const root = createRoot(node);
  await act(async () => root.render(element));
  return { node, root, rerender: next => act(async () => root.render(next)), unmount: () => act(async () => root.unmount()) };
}
const byLabel = (node, label) => node.querySelector(`[aria-label="${label}"]`);
const byText = (node, text) => [...node.querySelectorAll('button')].find(button => button.textContent.trim() === text);

test('native: an exhausted connection offers Rejoin that runs the retry path once per press', async () => {
  const { RoomConnectionNotice } = load('packages/app/features/sneaky-lynk/ui/RoomConnectionNotice.tsx', {
    react: React, 'react/jsx-runtime': require(resolve('react/jsx-runtime')), 'react-native': nativeHosts(),
    'lucide-react-native': new Proxy({}, { get: () => () => null }),
  });
  let calls = 0, finish, leaves = 0;
  const onRetry = () => { calls += 1; return new Promise(done => { finish = done; }); };
  const view = await mount(React.createElement(RoomConnectionNotice, { status: 'disconnected', admitted: true, exhausted: true, onRetry, onLeave: () => { leaves += 1; } }));
  assert.match(view.node.textContent, /Connection lost/);
  assert.doesNotMatch(view.node.textContent, /!/, 'plain copy, no exclamation marks');
  assert.equal(byText(view.node, 'Try again'), undefined, 'the exhausted state has one primary action');
  const rejoin = byLabel(view.node, 'Rejoin this Lynk');
  assert.ok(rejoin, 'Rejoin has the accessible name "Rejoin this Lynk"');
  assert.equal(rejoin.textContent.trim(), 'Rejoin');
  await act(async () => { rejoin.click(); rejoin.click(); });
  assert.equal(calls, 1, 'two quick presses start one rejoin');
  const busy = byLabel(view.node, 'Rejoin this Lynk');
  assert.equal(busy.disabled, true);
  assert.equal(busy.getAttribute('aria-busy'), 'true');
  assert.match(busy.textContent, /Rejoining…/);
  await act(async () => busy.click());
  assert.equal(calls, 1, 'a busy Rejoin cannot submit again');
  await act(async () => { finish(false); });
  const again = byLabel(view.node, 'Rejoin this Lynk');
  assert.equal(again.disabled, false, 'a failed rejoin can be tried again');
  await act(async () => again.click());
  assert.equal(calls, 2);
  await act(async () => { finish(true); });
  await act(async () => byText(view.node, 'Back to Lynks').click());
  assert.equal(leaves, 1, 'Back to Lynks uses the room leave path');
  await view.rerender(React.createElement(RoomConnectionNotice, { status: 'connected', admitted: true, exhausted: true, onRetry }));
  assert.equal(view.node.textContent, '', 'the notice goes away once the room is connected again');
  await view.unmount();
});

test('native: the pre-admission Try again still shares the same single-flight retry', async () => {
  const { RoomConnectionNotice } = load('packages/app/features/sneaky-lynk/ui/RoomConnectionNotice.tsx', {
    react: React, 'react/jsx-runtime': require(resolve('react/jsx-runtime')), 'react-native': nativeHosts(),
    'lucide-react-native': new Proxy({}, { get: () => () => null }),
  });
  let calls = 0;
  const view = await mount(React.createElement(RoomConnectionNotice, { status: 'disconnected', admitted: false, onRetry: () => { calls += 1; return new Promise(() => {}); } }));
  assert.equal(byLabel(view.node, 'Rejoin this Lynk'), null);
  const retry = byLabel(view.node, 'Retry joining this Lynk');
  await act(async () => { retry.click(); retry.click(); });
  assert.equal(calls, 1);
  await view.unmount();
});

test('native room wires Rejoin to its existing join retry and leave', () => {
  const route = read('packages/app/features/routes/screens/(protected)/sneaky-lynk/room/[id].tsx');
  assert.match(route, /<RoomConnectionNotice status=\{connectionState\} admitted=\{admitted\} exhausted=\{recoveryExhausted\} onRetry=\{onRetryJoin\} onLeave=\{onLeave\} \/>/);
  assert.match(route, /onRetryJoin=\{handleRetryJoin\}/);
  assert.match(route, /const handleRetryJoin = useCallback\(async \(\) => \{[\s\S]*?return runReviewedRetry\(\);/);
});

test('web: Rejoin starts the room entry once and locks while it runs', async () => {
  const { RoomRejoinAction } = load('packages/app/features/sneaky-lynk/ui/web/RoomRejoinAction.tsx', {
    react: React, 'react/jsx-runtime': require(resolve('react/jsx-runtime')), 'lucide-react': { RotateCcw: () => null },
  });
  let calls = 0, accept = true, leaves = 0;
  const onRejoin = () => { calls += 1; return accept; };
  const view = await mount(React.createElement(RoomRejoinAction, { busy: false, onRejoin, onLeave: () => { leaves += 1; } }));
  const rejoin = byLabel(view.node, 'Rejoin this Lynk');
  assert.equal(rejoin.textContent.trim(), 'Rejoin');
  await act(async () => { rejoin.click(); rejoin.click(); });
  assert.equal(calls, 1, 'two quick clicks start one rejoin');
  await view.rerender(React.createElement(RoomRejoinAction, { busy: true, onRejoin }));
  const busy = byLabel(view.node, 'Rejoin this Lynk');
  assert.equal(busy.disabled, true);
  assert.equal(busy.getAttribute('aria-busy'), 'true');
  assert.match(busy.textContent, /Rejoining…/);
  await view.unmount();

  accept = false; calls = 0;
  const refused = await mount(React.createElement(RoomRejoinAction, { busy: false, onRejoin, onLeave: () => { leaves += 1; } }));
  const button = byLabel(refused.node, 'Rejoin this Lynk');
  await act(async () => button.click());
  await act(async () => button.click());
  assert.equal(calls, 2, 'a rejoin that could not start leaves the button usable');
  await act(async () => byText(refused.node, 'Back to Lynks').click());
  assert.equal(leaves, 1);
  await refused.unmount();
});

test('web room shows Rejoin only for a lost connection and reuses the entry lookup', () => {
  const room = read('packages/app/features/sneaky-lynk/screens/room.web.tsx');
  assert.match(room, /action=\{connectionPhase === "disconnected" && admitted && !isLeaving && !eject \? <RoomRejoinAction busy=\{phase === "looking-up"\} onRejoin=\{onRejoin\} onLeave=\{requestLeave\} \/> : undefined\}/);
  const rejoin = room.match(/const handleRejoin = useCallback\(\(\) => \{([\s\S]*?)\}, \[/);
  assert.ok(rejoin, 'the screen defines handleRejoin');
  assert.match(rejoin[1], /if \(!isCurrentEntry\(\)\) return false;/);
  assert.match(rejoin[1], /setLookupAttempt\(value => value \+ 1\)/, 'Rejoin reruns the same lookup as the lookup Try again');
  assert.match(room, /setLookupFailed\(false\); setLookupAttempt\(value => value \+ 1\);/, 'the existing lookup retry is unchanged');
  assert.match(room, /<RoomInner[\s\S]*?onRejoin=\{handleRejoin\}/);
  const status = read('packages/app/features/sneaky-lynk/ui/web/room-status.ts');
  assert.match(status, /case "error":[^\n]*Rejoin to try again/);
  assert.match(status, /case "ended":[^\n]*Rejoin to reconnect/);
});
