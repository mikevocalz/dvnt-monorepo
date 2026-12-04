#!/usr/bin/env node
/**
 * Web Rejoin after a lost connection in a happy-dom document.
 * The production action renders directly; presses are
 * real DOM clicks. Source contracts check that the web room wires Rejoin to the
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

async function mount(element) {
  const node = document.createElement('div');
  document.body.appendChild(node);
  const root = createRoot(node);
  await act(async () => root.render(element));
  return { node, root, rerender: next => act(async () => root.render(next)), unmount: () => act(async () => root.unmount()) };
}
const byLabel = (node, label) => node.querySelector(`[aria-label="${label}"]`);
const byText = (node, text) => [...node.querySelectorAll('button')].find(button => button.textContent.trim() === text);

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
