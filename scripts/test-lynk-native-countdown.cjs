// Actual native badge + shared countdown hook. RN primitives/AppState/clock
// adapted deterministically; no native hardware or live rooms touched.
const assert = require('node:assert/strict');
const path = require('node:path');
const deps = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
const resolve = name => require.resolve(name, { paths: deps });
(async () => {
  const React = require(resolve('react')), { createRoot } = require(resolve('react-dom/client'));
  const { pathToFileURL } = require('node:url');
  const { Window } = await import(pathToFileURL(resolve('happy-dom')).href);
  const window = new Window(); window.document.body.innerHTML = '<div id="root"></div>';
  const saved = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const f = global.__nativeCountdown = { listeners: new Set(), motion: new Set(), reduceMotion: false, animations: 0, stopped: 0 };
  const bundle = await require(resolve('esbuild')).build({ entryPoints: [path.join(__dirname, '../packages/ui/src/video/RoomTimer.native.tsx')], bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', plugins: [{ name: 'native-boundary', setup(build) {
    build.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, ({ path: name }) => ({ path: resolve(name), external: true }));
    build.onResolve({ filter: /^zustand$/ }, ({ path: name }) => ({ path: resolve(name), external: true }));
    build.onResolve({ filter: /^(react-native|lucide-react-native)$/ }, ({ path: name }) => ({ path: name, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({ loader: 'jsx', contents: name === 'lucide-react-native' ? `export const Clock=()=>null;` : `
      import React from 'react';const f=globalThis.__nativeCountdown;
      export const View=({children,accessibilityLabel,accessibilityLiveRegion})=><div aria-label={accessibilityLabel} aria-live={accessibilityLiveRegion}>{children}</div>;
      export const Text=({children,accessibilityLabel,accessibilityLiveRegion})=><span aria-label={accessibilityLabel} aria-live={accessibilityLiveRegion}>{children}</span>;
      export const AppState={addEventListener:(_,fn)=>{f.listeners.add(fn);return {remove:()=>f.listeners.delete(fn)}}};
      export const AccessibilityInfo={isReduceMotionEnabled:async()=>f.reduceMotion,addEventListener:(_,fn)=>{f.motion.add(fn);return {remove:()=>f.motion.delete(fn)}}};
      export const Easing={ease:0,in:x=>x,out:x=>x};
      export const Animated={View,Value:class{setValue(){}},timing:()=>({}),sequence:()=>({}),loop:()=>({start:()=>f.animations++,stop:()=>f.stopped++})};
    ` }));
  } }] });
  const mod = { exports: {} }; new Function('require','module','exports',bundle.outputFiles[0].text)(require,mod,mod.exports);
  const root = createRoot(document.getElementById('root')), oldNow = Date.now;
  const start = Date.parse('2026-10-29T00:00:00Z'); let now = start; Date.now = () => now;
  let expired = 0;
  const deadline = new Date(start + 300000).toISOString();
  const act = fn => React.act(async () => { await fn(); await Promise.resolve(); });
  const render = props => act(() => root.render(React.createElement(mod.exports.RoomTimer, { compact: true, onTimeUp: () => expired++, ...props })));
  const resume = () => act(() => { for (const fn of f.listeners) fn('active'); });
  try {
    // All roles render the same badge from the authoritative deadline, even
    // when the room's createdAt metadata has not loaded.
    await render({ endsAt: deadline });
    assert.match(document.body.textContent, /Time left 5:00/); assert.equal(f.animations, 0);
    now = start + 269000; await resume(); assert.match(document.body.textContent, /Time left 0:31/);
    assert.doesNotMatch(document.body.textContent, /30 seconds or less/);
    now += 1000; await resume(); assert.match(document.body.textContent, /0:30.*30 seconds or less/);
    assert.equal(f.animations, 0, 'compact header never scales beyond narrow safe width');
    await render({ endsAt: deadline, compact: false });
    assert.equal(f.animations, 1);
    await act(() => { for (const fn of f.motion) fn(true); });
    assert.equal(f.stopped, 1); assert.match(document.body.textContent, /0:30/);
    now = start + 301000; await resume(); assert.match(document.body.textContent, /Session ended/); assert.equal(expired, 1);
    await resume(); await resume(); assert.equal(expired, 1, 'returning never restarts deadline or expiry callback');
    await render({ endsAt: null, startedAt: start }); assert.equal(document.body.textContent, '', 'explicit unlimited wins over legacy metadata');
    await render({ endsAt: 'invalid', startedAt: start }); assert.equal(document.body.textContent, '');
    // React Native exposes a bare window object, not browser DOM event APIs.
    // Keep the renderer's ownerDocument private while the production component
    // mounts, resumes, expires and cleans up against native-shaped globals.
    global.window = {};
    delete global.document;
    now = start;
    await render({ key: 'bare-native', endsAt: deadline });
    assert.match(window.document.body.textContent, /Time left 5:00/);
    now = start + 275000; await resume();
    assert.match(window.document.body.textContent, /0:25.*30 seconds or less/);
    now = start + 301000; await resume();
    assert.match(window.document.body.textContent, /Session ended/);
    assert.equal(expired, 2, 'native-shaped globals retain once-only expiry');
    await resume(); assert.equal(expired, 2);
    await act(() => root.unmount()); assert.equal(f.listeners.size, 0); assert.equal(f.motion.size, 0);
    console.log('PASS native countdown: absolute deadline without createdAt, always-visible header wiring, exact 30-second warning, AppState immediate resume including bare window/no document, reduced motion, once-only expiry, unlimited/invalid deadline and listener cleanup. Native primitives mocked.');
  } finally { Date.now = oldNow; window.happyDOM.abort(); window.close(); delete global.__nativeCountdown; for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete global[key]; else global[key] = value; } }
})().then(roomExpiryBehaviour).then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });

// The real native room screen (scripts/lib/native-room-harness.cjs): where the
// header timer comes from, when it shows, and what expiry does. Media, network
// and platform modules are recording fakes; the clock is the harness clock.
async function roomExpiryBehaviour() {
  const { createNativeRoomHarness } = require('./lib/native-room-harness.cjs');
  const withRoom = async (setup, run) => {
    const h = await createNativeRoomHarness();
    try { setup(h); await run(h); } finally { await h.dispose(); }
  };
  const inFive = (h) => new Date(h.f.clock.now + 300000).toISOString();
  const roomWith = (h, createdAt) => (id) => ({ id, title: 'Friday Lynk', status: 'open', isLive: true, hasVideo: true, createdAt, listeners: 0, speakers: [] });

  // The server deadline from the join response drives the badge for guests and hosts alike.
  for (const role of ['participant', 'host']) {
    await withRoom((h) => { h.f.joinRole = role; h.f.entitlements = { planKey: 'dvnt_vip', sessionMinutes: 30 }; h.f.serverEndsAt = inFive(h); }, async (h) => {
      await h.enterRoom();
      assert.match(h.text(), /Time left 5:00/, `${role} sees the server deadline`);
    });
  }
  // An explicit unlimited answer hides the badge even when the room's start time is known.
  await withRoom((h) => { h.f.serverEndsAt = null; h.f.lookupRoom = roomWith(h, new Date(h.f.clock.now).toISOString()); }, async (h) => {
    await h.enterRoom();
    assert.doesNotMatch(h.text(), /Time left/);
  });
  // Before the server answers, a known start time is enough to count down; with neither there is no badge.
  await withRoom((h) => { h.f.lookupRoom = roomWith(h, new Date(h.f.clock.now).toISOString()); }, async (h) => {
    h.joinWith(() => new Promise(() => {}));
    await h.enterRoom();
    assert.match(h.text(), /Time left 5:00/);
  });
  await withRoom(() => {}, async (h) => {
    h.joinWith(() => new Promise(() => {}));
    await h.enterRoom();
    assert.doesNotMatch(h.text(), /Time left/);
  });

  // Expiry is terminal for every role and plan: media stops first, the room
  // closes, presence leaves for this account, and nothing asks or upsells.
  for (const [role, sessionMinutes] of [['host', null], ['host', 60], ['participant', 60]]) {
    await withRoom((h) => { h.f.joinRole = role; h.f.entitlements = { planKey: 'dvnt_vip', sessionMinutes }; h.f.serverEndsAt = new Date(h.f.clock.now + 60000).toISOString(); }, async (h) => {
      const departure = h.deferred();
      h.f.leaveRoomHandler = () => departure.promise;
      await h.enterRoom({ camera: true, microphone: true });
      const mark = h.f.calls.length;
      await h.advance(61000);
      const after = h.callsSince(mark);
      const label = `${role} with sessionMinutes=${sessionMinutes}`;
      assert.match(h.text(), /This Lynk reached its session time limit and has ended\./, label);
      assert.ok(after.includes('media.end'), label + ': media stops');
      assert.ok(after.indexOf('media.end') < after.indexOf('sneakyLynkApi.leaveRoom'), label + ': devices stop before the network call');
      const [leave] = h.f.callsTo('sneakyLynkApi.leaveRoom');
      assert.equal(leave.args[0], h.f.roomId);
      assert.equal(leave.args[1].isCurrent(), true, label + ': presence leave belongs to the signed-in account');
      assert.equal(h.f.callsTo('sneakyLynkApi.endRoom').length, 0, label + ': expiry never calls the host end');
      assert.equal(h.f.alerts.length, 0, label + ': expiry never asks for confirmation');
      assert.ok(!h.f.paywall.includes(true), label + ': expiry never shows the paywall');
      assert.equal(h.f.broadcast.room, undefined, label + ': admission is released');
      // A late departure answer cannot restart capture or reopen the room.
      const beforeLate = h.f.calls.length;
      await h.act(() => departure.resolve({ ok: true }));
      await h.setAppState('background'); await h.setAppState('active');
      assert.ok(!h.f.calls.slice(beforeLate).some((call) => /media\.set(Camera|Mic)Enabled/.test(call.name) && call.args[0] === true), label + ': capture stays off');
      assert.match(h.text(), /session time limit/);
    });
  }
  // Switching account while the expiry departure waits makes it stale.
  await withRoom((h) => { h.f.serverEndsAt = new Date(h.f.clock.now + 60000).toISOString(); }, async (h) => {
    h.f.leaveRoomHandler = () => new Promise(() => {});
    await h.enterRoom();
    await h.advance(61000);
    const [leave] = h.f.callsTo('sneakyLynkApi.leaveRoom');
    await h.setAccount('account-b');
    assert.equal(leave.args[1].isCurrent(), false);
  });
  console.log('PASS native room expiry: the header badge follows the server deadline for guests and hosts, hides for unlimited rooms, falls back to the room start time before admission, and expiry stops media, closes the room and leaves presence for the signed-in account without confirmation, paywall or host end. Real route on happy-dom; media, network and platform faked.');
}
