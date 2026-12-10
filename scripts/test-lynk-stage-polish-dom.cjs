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
  window.HTMLMediaElement.prototype.play = function () {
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
        export const attachments = [];
        const attachCanvas = (key, element) => attachments.push({ key, attached: !!element });
        export const stream = new window.MediaStream();
        const localTrack = {};
        stream.getVideoTracks = () => [localTrack];
        export const previews = [];
        const registerCapturePreview = (track, video) => {
          previews.push({ track, video, active: true });
          return () => previews.push({ track, video, active: false });
        };
        export const tile = (key, isLocal = false) => ({ key, name: key, isHost: isLocal, isLocal, isCoHost: false,
          isCameraOn: true, isMicOn: false, videoStream: isLocal ? stream : null,
          canvasPath: isLocal ? undefined : key, attachCanvas, registerCapturePreview });
        export function mount(node) { const root = createRoot(node); return { render: tiles => root.render(<RoomStage tiles={tiles} />), unmount: () => root.unmount() }; }
      ` },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic',
      tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
      alias: { '@dvnt/app': path.join(root, 'packages/app'), 'react': path.dirname(resolve('react/package.json')), 'react-dom': path.dirname(resolve('react-dom/package.json')) },
      nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
      outfile: path.join(dir, 'fixture.cjs'),
      // View choices persist through MMKV, which pulls react-native internals
      // esbuild cannot parse. The stage runs here with storage that keeps nothing.
      plugins: [{ name: 'no-mmkv', setup(b) {
        b.onResolve({ filter: /mmkv-zustand$/ }, () => ({ path: 'mmkv-zustand', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'js', contents: 'export const mmkvStorage = { getItem: () => null, setItem() {}, removeItem() {} };' }));
      } }],
    });
    fixture = require(path.join(dir, 'fixture.cjs'));
    const { act, tile, attachments, stream, previews } = fixture;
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
    const hostVideo = card('host').querySelector('video'), guestCanvas = card('guest-1').querySelector('canvas');
    const mounted = attachments.length;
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
    assert.equal(attachments.length, mounted, 'retrying does not touch the remote connections');
    assert.equal(guestCanvas.style.objectFit, 'cover', 'fill remains the default');
    for (const name of ['host', 'guest-1']) {
      assert.equal(card(name).children.length, 1, 'no bar shares the card with the picture');
      assert.ok(card(name).firstElementChild.hasAttribute('data-tile'), 'the video tile is the whole card');
    }
    for (const label of ['Pin guest-1', "Show guest-1's whole picture", "Rotate guest-1's video clockwise"]) {
      const classes = button(label).className.split(/\s+/);
      for (const reveal of ['opacity-0', 'group-hover/tile:opacity-100', 'group-focus-within/tile:opacity-100', 'group-data-[controls=open]/tile:opacity-100', '[@media(hover:none)]:pointer-events-none'])
        assert.ok(classes.includes(reveal), `${label} waits for hover, focus or the touch affordance (${reveal})`);
      assert.ok(classes.includes('h-11') && (classes.includes('w-11') || classes.includes('min-w-11')), `${label} is a 44px target when shown`);
    }
    const tileOf = name => card(name).querySelector('[data-tile]');
    const controls = name => button(`Video controls for ${name}`);
    assert.equal(controls('guest-1').getAttribute('aria-expanded'), 'false');
    assert.ok(controls('guest-1').className.includes('h-11') && controls('guest-1').querySelector('span').className.includes('h-8'), 'touch affordance: 44px target, 32px mark');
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
    assert.equal(card('guest-1').querySelector('canvas'), guestCanvas);
    assert.equal(attachments.length, mounted, 'hand and control state never remount media');

    for (const name of ['host', 'guest-1']) {
      const fit = button(`Show ${name}'s whole picture`);
      assert.ok(fit.className.includes('h-11') && fit.className.includes('w-11'), 'framing target is 44px');
      assert.equal(fit.getAttribute('aria-pressed'), 'false');
      await click(`Show ${name}'s whole picture`);
      assert.equal(fit.getAttribute('aria-pressed'), 'true');
      assert.equal(card(name).querySelector('[data-tile]').dataset.videoFit, 'contain');
      assert.match(fit.title, /only changes your view/);
    }
    assert.equal(guestCanvas.style.objectFit, 'contain');
    assert.ok(hostVideo.className.includes('object-contain'));
    assert.equal(card('host').querySelector('video'), hostVideo);
    assert.equal(hostVideo.srcObject, stream, 'fitting the local preview never rebinds capture');
    assert.equal(previews.length, 1, 'framing does not change the encoder presentation');
    assert.equal(card('guest-1').querySelector('canvas'), guestCanvas);
    assert.equal(attachments.length, mounted, 'fitting must never detach or replace remote audio/video');

    for (const angle of [90, 180, 270, 0]) {
      await click("Rotate guest-1's video clockwise");
      assert.equal(card('guest-1').querySelector('[data-tile]').dataset.videoRotation, String(angle));
      assert.equal(guestCanvas.style.objectFit, 'contain', 'rotation preserves the viewer framing preference');
      assert.equal(guestCanvas.style.width, angle % 180 ? '101px' : '100%');
    }
    assert.ok(button("Rotate guest-1's video clockwise").className.includes('h-11'));
    assert.equal(node.querySelectorAll('[aria-label$=" is muted"]').length, 1, 'discovery cannot invent remote mute state');
    assert.ok(card('host').querySelector('[aria-label="host is muted"]'));

    await render([host, { ...guests[0], isCameraOn: false, isSpeaking: true }, ...guests.slice(1)]);
    assert.equal(card('guest-1').querySelector('canvas'), guestCanvas);
    assert.equal(guestCanvas.style.opacity, '0', 'no stale remote frame when video becomes unavailable');
    assert.match(card('guest-1').textContent, /No video/);
    assert.ok(card('guest-1').querySelector('[aria-label="guest-1 is speaking"]'));
    assert.equal(button("Show guest-1's whole picture"), undefined);
    assert.equal(attachments.length, mounted, 'no-video and speaking state keep receiving audio');
    await render([host, ...guests]);
    assert.equal(guestCanvas.style.opacity, '1');
    assert.equal(guestCanvas.style.objectFit, 'contain');
    await click("Show guest-1's whole picture");
    assert.equal(guestCanvas.style.objectFit, 'cover');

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
    assert.equal(card('guest-1').querySelector('canvas'), guestCanvas);
    assert.equal(card('host').querySelector('video'), hostVideo);
    assert.equal(attachments.length, mounted, 'framing, rotation, paging and pin toggles preserve every player');

    await act(async () => { width = 320; height = 360; for (const observer of observers) observer.callback(); });
    assert.equal(card('guest-1').querySelector('canvas'), guestCanvas);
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
    assert.equal(attachments.length, mounted, 'camera changes never detach a remote player');
    console.log('PASS stage polish: self-view start/retry/cleanup, fit/fill + rotation preserve source/ref identity, truthful media states, full-bleed tiles, raised hands, 44px overlay controls, explicit pin/unpin, page keyboard hints and focus recovery. Device/browser pixel acceptance remains deferred.');
  } finally {
    if (renderer) await fixture.act(async () => renderer.unmount());
    await window.happyDOM.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
