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

// The notice keeps its retry state in a real per-instance Zustand store.
function noticeStoreModules() {
  const vanilla = require(resolve('zustand/vanilla'));
  return {
    zustand: require(resolve('zustand')), 'zustand/vanilla': vanilla,
    '../stores/room-connection-notice-store': load('packages/app/features/sneaky-lynk/stores/room-connection-notice-store.ts', { 'zustand/vanilla': vanilla }),
  };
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
    'lucide-react-native': new Proxy({}, { get: () => () => null }), ...noticeStoreModules(),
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
    'lucide-react-native': new Proxy({}, { get: () => () => null }), ...noticeStoreModules(),
  });
  let calls = 0;
  const view = await mount(React.createElement(RoomConnectionNotice, { status: 'disconnected', admitted: false, onRetry: () => { calls += 1; return new Promise(() => {}); } }));
  assert.equal(byLabel(view.node, 'Rejoin this Lynk'), null);
  const retry = byLabel(view.node, 'Retry joining this Lynk');
  await act(async () => { retry.click(); retry.click(); });
  assert.equal(calls, 1);
  await view.unmount();
});

// The native route itself, rendered by scripts/lib/native-room-harness.cjs. The
// transport drop is a store update; joins are scripted at the videoApi boundary.
async function exhaustNativeRoom() {
  const { createNativeRoomHarness } = require('./lib/native-room-harness.cjs');
  const h = await createNativeRoomHarness();
  await h.render();
  await h.press('Join Lynk');
  assert.equal(h.f.callsTo('videoApi.joinRoom').length, 1);
  assert.equal(h.has('Rejoin this Lynk'), false, 'a connected room has no Rejoin');
  h.joinWith(() => ({ ok: false, error: { code: 'unavailable', message: 'SECRET relay detail' } }));
  await h.act(() => h.modules.useVideoRoomStore.getState().setConnectionStatus('disconnected'));
  for (let i = 0; i < 12 && !h.has('Rejoin this Lynk'); i++) await h.advance(5000);
  return h;
}

test('native room offers Rejoin after automatic reconnects give up, and Rejoin reruns the reviewed join', async () => {
  const h = await exhaustNativeRoom();
  try {
    assert.ok(h.has('Rejoin this Lynk'), 'exhausted reconnects show the admitted, exhausted notice');
    assert.match(h.text(), /Connection lost/);
    assert.match(h.text(), /DISCONNECTED/);
    assert.doesNotMatch(h.text(), /SECRET/);
    const joinsBefore = h.f.callsTo('videoApi.joinRoom').length;
    assert.ok(joinsBefore > 1, 'automatic reconnects ran before giving up');
    let release;
    h.joinWith(request => new Promise(resolve => { release = () => resolve(h.f.joinResponse(request.roomId, request.anonymous)); }));
    await h.press('Rejoin this Lynk');
    await h.act(() => h.query('Rejoin this Lynk')?.click());
    assert.equal(h.f.callsTo('videoApi.joinRoom').length, joinsBefore + 1, 'Rejoin runs one join, even when pressed twice');
    assert.equal(h.f.callsTo('videoApi.joinRoom').at(-1).args[0].anonymous, false, 'the reviewed identity is reused');
    await h.act(() => release());
    await h.act(() => h.modules.useVideoRoomStore.getState().setConnectionStatus('connected'));
    assert.equal(h.has('Rejoin this Lynk'), false, 'a successful rejoin clears the notice');
  } finally { await h.dispose(); }
});

test('native exhausted notice leaves through the room leave path', async () => {
  const h = await exhaustNativeRoom();
  try {
    assert.ok(h.has('Back to Lynks'), h.text());
    await h.press('Back to Lynks');
    await h.flush();
    assert.equal(h.f.callsTo('sneakyLynkApi.leaveRoom').length, 1, 'Back to Lynks leaves the room on the server');
  } finally { await h.dispose(); }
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

// The web room itself, rendered from its public entry with server, account and
// media boundaries replaced (scripts/lib/web-room-harness.cjs).
const { openRoomWindow } = require('./lib/web-room-harness.cjs');
const rejoinButton = h => h.button('Rejoin this Lynk');
async function enterRoom(h) {
  h.f.renderScreen();
  await h.waitFor(() => h.button('Join Lynk'), 'prejoin did not appear');
  await h.click('Join Lynk');
  await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'), 'room did not admit');
  await h.waitFor(() => h.f.membersSync, 'roster was not requested');
  h.f.deliverMembers([h.f.member('fixture-user', h.f.role), h.f.member('guest-b')]);
  await h.settle();
}

test('shared event room skips prejoin for members with no ticket, while the holder keeps the entry path', async () => {
  const path = '/events/aa11bb22cc33dd44ee55ff6677889900';
  for (const needsTicket of [true,false]) {
    const h = await openRoomWindow();
    try {
      h.f.roomId = '00000000-0000-4000-8000-000000000042';
      h.f.eventDoor = { path, needsTicket };
      h.f.lookupRoom = { ...h.f.lookupRoom, id: h.f.roomId, hasVideo: false };
      h.f.privateRoomReadDenied = true;
      h.f.eventPreview = h.f.lookupRoom;
      h.f.renderScreen();
      if (needsTicket) {
        // router.replace runs in the same continuation as setEventDoor, so the
        // route is recorded before React commits the fallback page. Wait for both.
        const ticketLink = () => h.window.document.querySelector('a[href="' + path + '"]');
        await h.waitFor(() => h.f.routes.includes(path), 'open the exact public ticket page');
        await h.waitFor(ticketLink, 'the ticket page fallback link did not render');
        assert.equal(h.f.lookups.length, 0);
        assert.equal(ticketLink().textContent, 'Get a ticket');
      } else {
        await h.waitFor(() => h.button('Join Audio Lynk'), 'ticket holder gets audio prejoin');
        assert.equal(h.f.lookups.length, 1);
        assert.equal(h.f.callsOf('eventPreview').length, 1, "a ticket holder can preview a private room without table access");
        assert.deepEqual(Array.from(h.f.routes), []);
      }
      assert.equal(h.f.joins.length, 0, 'a link never starts joining on its own');
      assert.equal(h.f.broadcastArgs.canPublish, false);
    } finally { await h.close(); }
  }
});

test('sharing a linked event from its admitted room shares the ticket page, not a room credential', async () => {
  const h = await openRoomWindow();
  try {
    const path = '/events/aa11bb22cc33dd44ee55ff6677889900';
    const shares = [];
    Object.defineProperty(h.window.navigator, 'share', { configurable:true,value:async value=>{shares.push(value)} });
    h.f.roomId = '00000000-0000-4000-8000-000000000042';
    h.f.lookupRoom = { ...h.f.lookupRoom, id: h.f.roomId, hasVideo: false };
    h.f.eventDoor = { path, needsTicket: false, canShare: true };
    h.f.joinResult = h.f.admitted();
    h.f.joinResult.data.room.id = h.f.roomId;
    h.f.renderScreen();
    await h.waitFor(() => h.button('Join Audio Lynk'), 'host sees audio prejoin');
    await h.click('Join Audio Lynk');
    await h.waitFor(() => h.button('Share invite link') || h.errors.length, 'admitted event room shows Share');
    assert.deepEqual(h.errors, []);
    await h.click('Share invite link');
    assert.equal(shares[0]?.url, 'https://dvntapp.live'+path);
    assert.equal(shares.length, 1);
  } finally { await h.close(); }
});

test('web room offers Rejoin only for a failed connection of an admitted member who is staying', async () => {
  const h = await openRoomWindow();
  try {
    h.f.role = 'participant';
    await enterRoom(h);
    assert.equal(h.window.document.querySelector('main').getAttribute('data-can-publish'), 'true', 'the guest is admitted as a publisher');
    assert.equal(rejoinButton(h), undefined, 'a live connection has no Rejoin');
    assert.ok(h.button('Leave Lynk'), 'the header keeps its Leave action while connected');
    h.f.setMedia({ state: 'reconnecting', isLive: false }); await h.settle();
    assert.equal(rejoinButton(h), undefined, 'reconnecting is still trying, so no Rejoin yet');
    h.f.setMedia({ state: 'error', isLive: false }); await h.settle();
    assert.ok(rejoinButton(h), 'a failed connection offers Rejoin');
    assert.match(h.text(), /Rejoin this Lynk to restore audio and video/, 'the failed status explains what Rejoin restores');
    h.f.setMedia({ state: 'live', isLive: true }); await h.settle();
    assert.equal(rejoinButton(h), undefined, 'recovery removes Rejoin');
    assert.doesNotMatch(h.text(), /Rejoin this Lynk to restore audio and video/);

  } finally { await h.close(); }
});

test('web room hides Rejoin while a host is ending the room', async () => {
  const h = await openRoomWindow();
  try {
    h.f.role = 'host';
    await enterRoom(h);
    h.f.setMedia({ state: 'error', isLive: false }); await h.settle();
    assert.ok(rejoinButton(h));
    h.f.deferEnd = true;
    await h.click('Leave Lynk');
    await h.click('End for everyone');
    await h.waitFor(() => h.button('Leaving Lynk'), 'the host leave did not start');
    assert.equal(h.f.callsOf('endRoom').length, 1);
    assert.equal(rejoinButton(h), undefined, 'a member who is leaving is not offered Rejoin');
    h.f.finishEnd();
    await h.waitFor(() => h.f.routes.includes('/feed/messages?tab=lynk'), 'the host leave did not finish');
  } finally { await h.close(); }
});

test('web room hides Rejoin before admission and after an ejection', async () => {
  const h = await openRoomWindow();
  try {
    h.f.role = 'participant';
    h.f.setMedia({ state: 'error', isLive: false });
    h.f.deferJoin = true;
    h.f.renderScreen();
    await h.waitFor(() => h.button('Join Lynk'));
    await h.click('Join Lynk');
    await h.waitFor(() => h.f.pendingJoins.length === 1, 'join was not requested');
    assert.equal(rejoinButton(h), undefined, 'not admitted yet, so no Rejoin');
    h.f.pendingJoins[0](h.f.admitted());
    await h.waitFor(() => rejoinButton(h), 'admitted member with a failed connection gets Rejoin');
    h.f.roomEvent({ type: 'eject', targetId: 'fixture-user', payload: { action: 'kick' } });
    await h.settle();
    assert.equal(rejoinButton(h), undefined, 'an ejected member is not offered Rejoin');
  } finally { await h.close(); }
});

test('web Rejoin reruns the room lookup and prejoin, the same path as the lookup Try again', async () => {
  const h = await openRoomWindow();
  try {
    await enterRoom(h);
    const lookupsBefore = h.f.lookups.length;
    assert.deepEqual(h.plain(h.f.lookups.map(l => l.id)), ['fixture-room']);
    h.f.setMedia({ state: 'error', isLive: false }); await h.settle();
    h.f.deferLookup = true;
    await h.click('Rejoin this Lynk');
    await h.waitFor(() => h.f.lookups.length === lookupsBefore + 1, 'Rejoin did not look the room up again');
    assert.deepEqual(h.plain(h.f.lookups.at(-1)), { id: 'fixture-room', options: { throwOnError: true } });
    assert.match(h.text(), /Getting your Lynk ready/, 'Rejoin shows the lookup screen');
    assert.equal(h.window.document.querySelector('main[data-room-phase]'), null, 'the failed room is replaced');

    // The lookup fails; its own Try again runs the same lookup again.
    h.f.pendingLookups.shift().reject(new Error('SECRET lookup failure'));
    await h.waitFor(() => h.button('Try again'), 'a failed lookup offers Try again');
    assert.match(h.text(), /Couldn't load this Lynk/);
    assert.doesNotMatch(h.text(), /SECRET/);
    await h.click('Try again');
    await h.waitFor(() => h.f.lookups.length === lookupsBefore + 2, 'Try again did not look the room up again');
    assert.deepEqual(h.plain(h.f.lookups.at(-1)), h.plain(h.f.lookups.at(-2)), 'Rejoin and Try again issue the same lookup');
    assert.equal(h.button('Try again'), undefined, 'Try again clears the failed state while it retries');
    assert.match(h.text(), /Getting your Lynk ready/);
    const joins = h.f.joins.length;
    h.f.pendingLookups.shift().resolve(h.f.lookupRoom);
    await h.waitFor(() => h.button('Rejoin Lynk'), 'the retried lookup returns to prejoin review in recovery mode');
    assert.equal(h.button('Join Lynk'), undefined, 'a real disconnect does not use the first-entry label');
    assert.equal(h.f.joins.length, joins, 'the recovery lookup does not readmit before consent');
    await h.click('Rejoin Lynk');
    await h.waitFor(() => h.f.joins.length === joins + 1, 'prejoin after Rejoin admits again');
  } finally { await h.close(); }
});

test('a Rejoin from an entry that is no longer current is refused', async () => {
  const h = await openRoomWindow();
  try {
    await enterRoom(h);
    h.f.setMedia({ state: 'error', isLive: false }); await h.settle();
    assert.ok(rejoinButton(h));
    const staleRejoin = h.f.rejoinProps.at(-1).onRejoin;
    // A different account signs in and back: the old entry belongs to a past session.
    h.f.setAuth({ user: { ...h.f.localUserForSwitch, id: 'other-user', authId: 'other-auth' } });
    h.f.setAuth({ user: h.f.originalUser });
    await h.settle();
    const lookups = h.f.lookups.length;
    assert.equal(staleRejoin(), false, 'the stale Rejoin reports that it did not start');
    await h.settle();
    assert.equal(h.f.lookups.length, lookups, 'a stale Rejoin issues no lookup');
  } finally { await h.close(); }
});

// Paid hosts and guests must stop their media at the server deadline rather
// than seeing a free-plan upsell or leaving a live room behind.
test('web: the paid 30-minute deadline disconnects host and guest without an upgrade prompt', async () => {
  const lifecycleModule = path.join(ROOT, 'packages/app/features/video/useRoomLifecycle');
  for (const role of ['host', 'participant']) {
    const h = await openRoomWindow({ extraBoundaries: {
      [lifecycleModule]: "import {f} from 'fixture';export const useRoomLifecycle=({onEnded})=>({notifyEnded:()=>{f.calls.push(['notifyEnded']);onEnded();}});",
    } });
    try {
      h.f.role = role;
      const now = Date.now();
      h.f.joinResult = h.f.admitted();
      h.f.joinResult.data.room.endsAt = new Date(now + 30 * 60_000).toISOString();
      await enterRoom(h);
      assert.ok(h.window.document.querySelector('[data-room-countdown]'));
      h.window.Date.now = () => now + 30 * 60_000;
      h.window.dispatchEvent(new h.window.Event('pageshow'));
      await h.waitFor(() => h.f.callsOf('notifyEnded').length === 1 && !h.f.broadcastArgs.roomId, role + ': media disconnected');
      assert.equal(h.window.document.querySelector('[aria-label="Session time limit"]'), null, role + ': no upsell');
      assert.equal(h.f.callsOf('endRoom').length, 0, 'provider cleanup belongs to the server');
    } finally { await h.close(); }
  }
});
