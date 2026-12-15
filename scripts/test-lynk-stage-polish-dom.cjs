#!/usr/bin/env node
// Production tiles/gallery with real React refs and synthetic media. This is
// an interaction/ownership check, not real-device or pixel acceptance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dependencyPaths = [root, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
const resolve = name => require.resolve(name, { paths: dependencyPaths });

(async () => {
  const { Window } = await import(resolve('happy-dom'));
  const { build } = require(resolve('esbuild'));
  const window = new Window();
  const observers = new Set();
  const playback = [];
  let rejectNextPlay = true;
  // Remote tiles are <video> elements too; only self-view playback is tracked.
  window.HTMLMediaElement.prototype.play = function () {
    if (!this.srcObject?.isLocalPreview) return Promise.resolve();
    playback.push({ video: this, muted: this.muted, inline: this.playsInline, source: this.srcObject });
    if (rejectNextPlay) {
      rejectNextPlay = false;
      return Promise.reject(new window.DOMException('User activation needed', 'NotAllowedError'));
    }
    return Promise.resolve();
  };
  let width = 390, height = 650;
  class ResizeObserver {
    constructor(callback) { this.callback = callback; observers.add(this); }
    observe() {}
    disconnect() { observers.delete(this); }
  }
  Object.assign(global, { window, document: window.document, Node: window.Node, HTMLElement: window.HTMLElement, ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true });
  const originalRect = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.hasAttribute('data-room-stage')) return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height };
    if (this.hasAttribute('data-tile')) return { x: 0, y: 0, left: 0, top: 0, width: 191, height: 101, right: 191, bottom: 101 };
    return originalRect.call(this);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lynk-stage-polish-'));
  let fixture, renderer;
  try {
    await build({
      stdin: { loader: 'tsx', resolveDir: root, contents: `
        import React, { act } from 'react'; import { createRoot } from 'react-dom/client';
        import { RoomStage } from './packages/app/features/sneaky-lynk/ui/web/RoomStage';
        export { act };
        export const stream = new window.MediaStream();
        stream.isLocalPreview = true;
        const localTrack = {};
        stream.getVideoTracks = () => [localTrack];
        // One conference stream per guest, stable across renders like the SDK's.
        const guestStreams = new Map();
        const guestStream = key => {
          if (!guestStreams.has(key)) { const remote = new window.MediaStream(); remote.getVideoTracks = () => [{}]; guestStreams.set(key, remote); }
          return guestStreams.get(key);
        };
        export const previews = [];
        const registerCapturePreview = (track, video) => {
          previews.push({ track, video, active: true });
          return () => previews.push({ track, video, active: false });
        };
        export const tile = (key, isLocal = false) => ({ key, name: key, isHost: isLocal, isLocal, isCoHost: false,
          isCameraOn: true, isMicOn: false, videoStream: isLocal ? stream : guestStream(key), registerCapturePreview });
        export function mount(node) { const root = createRoot(node); return { render: tiles => root.render(<RoomStage tiles={tiles} />), unmount: () => root.unmount() }; }
      ` },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic',
      tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
      alias: { '@dvnt/app': path.join(root, 'packages/app'), 'react': path.dirname(resolve('react/package.json')), 'react-dom': path.dirname(resolve('react-dom/package.json')) },
      nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
      outfile: path.join(dir, 'fixture.cjs'),
    });
    fixture = require(path.join(dir, 'fixture.cjs'));
    const { act, tile, stream, previews } = fixture;
    const node = document.createElement('div'); document.body.append(node);
    renderer = fixture.mount(node);
    const host = tile('host', true), guests = Array.from({ length: 9 }, (_, index) => tile(`guest-${index + 1}`));
    const card = key => node.querySelector(`[data-stage-card="${key}"]`);
    const scroller = () => node.querySelector('[data-stage-view]');
    const button = label => [...node.querySelectorAll('button')].find(element => element.getAttribute('aria-label') === label);
    const click = label => act(async () => { assert.ok(button(label), label); button(label).click(); });
    const key = value => act(async () => scroller().dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true })));
    const render = tiles => act(async () => renderer.render(tiles));
    await render([host, ...guests]);
    const hostVideo = card('host').querySelector('video');
    let guestVideo = card('guest-1').querySelector('video');
    const remoteSource = guestVideo.srcObject;
    assert.ok(remoteSource && remoteSource !== stream, 'a remote tile binds that guest\'s conference stream');
    assert.equal(hostVideo.srcObject, stream);
    assert.deepEqual(previews.map(p => [p.video, p.active]), [[hostVideo, true]], 'only the local presentation is registered');
    assert.equal(playback.length, 1, 'start self-view explicitly after attaching the camera');
    assert.equal(playback[0].video === hostVideo && playback[0].source === stream, true, 'play the existing preview with the active stream');
    assert.equal(playback[0].muted && playback[0].inline, true, 'start with muted inline playback');
    assert.ok(button('Show my video'), 'a blocked playback attempt offers a self-view control');
    await click('Show my video');
    assert.equal(playback.length, 2, 'the gesture retries playback on the same element');
    assert.equal(playback[1].video === hostVideo, true);
    assert.equal(button('Show my video'), undefined);
    assert.equal(previews.length, 1, 'retrying does not replace the capture presentation');
    assert.equal(card('guest-1').querySelector('video'), guestVideo, 'retrying does not touch remote video');
    assert.ok(guestVideo.className.includes('object-cover'), 'fill remains the default');
    for (const name of ['host', 'guest-1']) {
      assert.equal(card(name).children.length, 1, 'no bar shares the card with the picture');
      assert.ok(card(name).firstElementChild.hasAttribute('data-tile'), 'the video tile is the whole card');
    }
    assert.equal(node.querySelector('canvas'), null, 'no canvas tiles: every video is a <video> element');
    assert.equal(button("Rotate guest-1's video clockwise"), undefined, 'conference video carries its orientation; no manual rotate');
    for (const label of ['Pin guest-1', "Show guest-1's whole picture"]) {
      const classes = button(label).className.split(/\s+/);
      for (const reveal of ['opacity-0', 'group-hover/tile:opacity-100', 'group-focus-within/tile:opacity-100', 'group-data-[controls=open]/tile:opacity-100', '[@media(hover:none)]:pointer-events-none'])
        assert.ok(classes.includes(reveal), `${label} waits for hover, focus or the touch affordance (${reveal})`);
      assert.ok(classes.includes('h-11') && (classes.includes('w-11') || classes.includes('min-w-11')), `${label} is a 44px target when shown`);
    }
    const tileOf = name => card(name).querySelector('[data-tile]');
    const controls = name => button(`Video controls for ${name}`);
    const assertTouchAffordance = (name, markSize) => {
      const trigger = controls(name);
      assert.ok(trigger.classList.contains('h-11') && trigger.classList.contains('w-11'), `${name}: 44px touch target`);
      const mark = trigger.querySelector('span');
      assert.ok(mark.classList.contains(markSize), `${name}: expected visual mark ${markSize}`);
      assert.ok(!mark.classList.contains(markSize === 'size-6' ? 'size-8' : 'size-6'), `${name}: only one visual mark size`);
    };
    assert.equal(controls('guest-1').getAttribute('aria-expanded'), 'false');
    assert.notEqual(scroller().dataset.stageView, 'stage');
    assertTouchAffordance('guest-1', 'size-8');
    await click('Video controls for guest-1');
    assert.equal(controls('guest-1').getAttribute('aria-expanded'), 'true');
    assert.equal(tileOf('guest-1').dataset.controls, 'open');
    await click('Video controls for guest-2');
    assert.equal(tileOf('guest-1').dataset.controls, 'closed', 'one tile shows its controls at a time');
    await click('Video controls for guest-2');
    assert.equal(tileOf('guest-2').dataset.controls, 'closed');

    assert.equal(node.querySelectorAll('[aria-label$=" raised their hand"]').length, 0, 'no hand shows until the roster reports one');
    await render([{ ...host, isHandRaised: true }, guests[0], { ...guests[1], isHandRaised: true }, ...guests.slice(2)]);
    assert.equal(node.querySelectorAll('[aria-label$=" raised their hand"]').length, 1, 'only the remote member whose hand is up is marked');
    const hand = card('guest-2').querySelector('[aria-label="guest-2 raised their hand"]');
    assert.equal(hand.getAttribute('role'), 'img');
    assert.ok(hand.querySelector('svg'), 'the raised hand is an icon, not a colour');
    await render([host, ...guests]);
    assert.equal(node.querySelectorAll('[aria-label$=" raised their hand"]').length, 0);
    assert.equal(card('guest-1').querySelector('video'), guestVideo, 'hand and control state never remount media');

    for (const name of ['host', 'guest-1']) {
      const fit = button(`Show ${name}'s whole picture`);
      assert.ok(fit.className.includes('h-11') && fit.className.includes('w-11'), 'framing target is 44px');
      assert.equal(fit.getAttribute('aria-pressed'), 'false');
      await click(`Show ${name}'s whole picture`);
      assert.equal(fit.getAttribute('aria-pressed'), 'true');
      assert.equal(card(name).querySelector('[data-tile]').dataset.videoFit, 'contain');
      assert.match(fit.title, /only changes your view/);
    }
    assert.ok(guestVideo.className.includes('object-contain'));
    assert.ok(hostVideo.className.includes('object-contain'));
    assert.equal(card('host').querySelector('video'), hostVideo);
    assert.equal(hostVideo.srcObject, stream, 'fitting the local preview never rebinds capture');
    assert.equal(previews.length, 1, 'framing does not change the encoder presentation');
    assert.equal(card('guest-1').querySelector('video'), guestVideo, 'fitting must never detach or replace remote video');
    assert.equal(guestVideo.srcObject, remoteSource);
    assert.equal(node.querySelectorAll('[aria-label$=" is muted"]').length, 1, 'discovery cannot invent remote mute state');
    assert.ok(card('host').querySelector('[aria-label="host is muted"]'));

    await render([host, { ...guests[0], isCameraOn: false, isSpeaking: true }, ...guests.slice(1)]);
    assert.equal(card('guest-1').querySelector('video'), null, 'no stale remote frame when video becomes unavailable');
    assert.match(card('guest-1').textContent, /No video/);
    assert.ok(card('guest-1').querySelector('[aria-label="guest-1 is speaking"]'));
    assert.equal(button("Show guest-1's whole picture"), undefined);
    await render([host, ...guests]);
    guestVideo = card('guest-1').querySelector('video');
    assert.equal(guestVideo.srcObject, remoteSource, 'the same conference stream comes back');
    assert.ok(guestVideo.className.includes('object-contain'), 'the viewer framing preference survives');
    await click("Show guest-1's whole picture");
    assert.ok(guestVideo.className.includes('object-cover'));

    // Grid pages ten people on a 390 x 650 stage.
    await act(async () => [...node.querySelectorAll('button')].find(b => b.getAttribute('aria-haspopup') === 'menu').click());
    await act(async () => [...node.querySelectorAll('[role="menuitemradio"]')].find(b => b.textContent.trim() === 'Grid').click());
    assert.equal(scroller().dataset.stageView, 'grid');
    assert.ok(Number(scroller().dataset.stagePages) > 1, `grid pages: ${scroller().dataset.stagePages}`);
    assert.match(document.getElementById(scroller().getAttribute('aria-describedby')).textContent, /Audio continues/);
    assert.match(scroller().getAttribute('aria-keyshortcuts'), /Home End/);
    const lastPage = String(Number(scroller().dataset.stagePages) - 1);
    await key('End'); assert.equal(scroller().dataset.stagePage, lastPage);
    await key('Home'); assert.equal(scroller().dataset.stagePage, '0');
    await act(async () => card('guest-1').focus());
    await click('Next page');
    assert.equal(document.activeElement, scroller(), 'paging never strands keyboard focus in an inert card');
    assert.equal(card('guest-1').getAttribute('aria-hidden'), 'true');
    await key('Home');
    await click('Pin guest-1');
    assert.equal(button('Unpin guest-1').getAttribute('aria-pressed'), 'true');
    assert.match(button('Unpin guest-1').textContent, /Pinned for you/);
    assert.ok(!button('Unpin guest-1').className.split(/\s+/).includes('opacity-0'), 'a pin stays labelled without hover');
    await click('Unpin guest-1');
    assert.equal(button('Pin guest-1').getAttribute('aria-pressed'), 'false');
    assert.equal(button('Pin host'), undefined, 'you cannot pin yourself');
    // Off the page a remote tile leaves the decode list and drops its <video>;
    // back on the page it binds the same conference stream again.
    guestVideo = card('guest-1').querySelector('video');
    assert.equal(guestVideo.srcObject, remoteSource, 'back on the page, the same conference stream plays');
    assert.equal(card('host').querySelector('video'), hostVideo, 'framing, paging and pin toggles keep your own preview');

    await act(async () => { width = 320; height = 360; for (const observer of observers) observer.callback(); });
    assert.equal(card('guest-1').querySelector('video'), guestVideo);
    await render([{ ...host, isCameraOn: false }, ...guests]);
    assert.match(card('host').textContent, /Camera off/);
    assert.equal(hostVideo.srcObject, null, 'camera off detaches the old local presentation');
    const offAttempts = playback.length;
    await act(async () => { hostVideo.dispatchEvent(new window.Event('loadeddata')); document.dispatchEvent(new window.Event('visibilitychange')); });
    assert.equal(playback.length, offAttempts, 'late lifecycle events cannot restart a turned-off camera');
    assert.equal(button('Show my video'), undefined);
    await render([host, ...guests]);
    const restarted = card('host').querySelector('video');
    assert.ok(restarted && restarted !== hostVideo);
    assert.equal(restarted.srcObject, stream);
    assert.equal(playback.at(-1).video === restarted, true);
    assert.equal(card('guest-1').querySelector('video'), guestVideo, 'camera changes never detach a remote player');
    // Switch the same mounted stage to Hosts: only guests get the smaller
    // mark. Keep the host's original mark and the actual tap target unchanged.
    await act(async () => { width = 390; height = 650; for (const observer of observers) observer.callback(); });
    await render([host, ...guests.slice(0, 3)]);
    await act(async () => [...node.querySelectorAll('button')].find(b => b.getAttribute('aria-haspopup') === 'menu').click());
    await act(async () => [...node.querySelectorAll('[role="menuitemradio"]')].find(b => b.textContent.trim() === 'Hosts').click());
    assert.equal(scroller().dataset.stageMode, 'stage');
    // Rail controls colour from lib/theme/tokens.ts (color.cyan, color.ink).
    assert.equal(scroller().style.getPropertyValue('--lynk-accent'), '#379ED8');
    assert.equal(scroller().style.getPropertyValue('--lynk-ink'), '#06070D');
    assertTouchAffordance('guest-1', 'size-6');
    assertTouchAffordance('host', 'size-8');
    await click('Video controls for guest-1');
    assert.equal(controls('guest-1').getAttribute('aria-expanded'), 'true');
    console.log('PASS stage polish: self-view start/retry/cleanup, fit/fill preserves source/ref identity, conference video in <video> tiles with no canvas or rotate, truthful media states, full-bleed tiles, raised hands, 44px overlay controls with a smaller Hosts guest mark, explicit pin/unpin, page keyboard hints and focus recovery. Device/browser pixel acceptance remains deferred.');
  } finally {
    if (renderer) await fixture.act(async () => renderer.unmount());
    await window.happyDOM.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
