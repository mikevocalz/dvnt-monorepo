#!/usr/bin/env node
// Production web RoomStage + StageTile, with real React canvas refs. Measured
// sizes and scroll events are supplied by happy-dom; not a browser pixel test.
// Run: node scripts/test-lynk-guest-gallery-dom.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dependencyPaths = [...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean), path.resolve(__dirname, '..')];
const resolveDependency = name => require.resolve(name, { paths: dependencyPaths });
const { build } = require(resolveDependency('esbuild'));

(async () => {
  const { Window } = await import(resolveDependency('happy-dom'));
  const window = new Window();
  const observers = new Set();
  let width = 390, height = 650;
  class ResizeObserver {
    constructor(callback) { this.callback = callback; observers.add(this); }
    observe() {}
    disconnect() { observers.delete(this); }
  }
  Object.assign(global, { window, document: window.document, Node: window.Node, HTMLElement: window.HTMLElement, ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true });
  const originalRect = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.hasAttribute('data-room-stage')) return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON() {} };
    return originalRect.call(this);
  };
  const root = path.resolve(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lynk-guest-gallery-'));
  let fixture, renderer;
  try {
    await build({
      stdin: { loader: 'tsx', resolveDir: root, contents: `
        import React, { act } from 'react'; import { createRoot } from 'react-dom/client';
        import { RoomStage } from './packages/app/features/sneaky-lynk/ui/web/RoomStage';
        export { act };
        export const attachments = [];
        const attachCanvas = (key, element) => attachments.push({ key, attached: !!element });
        export const tile = (key, host = false) => ({ key, name: key, isHost: host, isLocal: host, isCoHost: key === 'guest-1', isCameraOn: true, isMicOn: true, videoStream: null, canvasPath: host ? undefined : key, attachCanvas });
        export function mount(node) { const root = createRoot(node); return { render: tiles => root.render(<RoomStage tiles={tiles} />), unmount: () => root.unmount() }; }
      ` },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic',
      tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
      alias: { '@dvnt/app': path.join(root, 'packages/app'), 'react': path.dirname(resolveDependency('react/package.json')), 'react-dom': path.dirname(resolveDependency('react-dom/package.json')) },
      outfile: path.join(dir, 'fixture.cjs'),
      nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
      // View choices persist through MMKV, which pulls react-native internals
      // esbuild cannot parse. The stage runs here with storage that keeps nothing.
      plugins: [{ name: 'no-mmkv', setup(b) {
        b.onResolve({ filter: /mmkv-zustand$/ }, () => ({ path: 'mmkv-zustand', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'js', contents: 'export const mmkvStorage = { getItem: () => null, setItem() {}, removeItem() {} };' }));
      } }],
    });
    fixture = require(path.join(dir, 'fixture.cjs'));
    const { act, tile, attachments } = fixture;
    const node = document.createElement('div'); document.body.append(node);
    renderer = fixture.mount(node);
    const host = tile('host', true), guest = tile('guest-1');
    const card = key => node.querySelector(`[data-stage-card="${key}"]`);
    const video = key => card(key).querySelector('canvas');
    const stage = () => node.querySelector('[data-stage-view]');
    const buttons = () => [...node.querySelectorAll('button')];
    const button = label => buttons().find(b => b.getAttribute('aria-label') === label || b.textContent.trim() === label);
    const render = tiles => act(async () => renderer.render(tiles));
    const resize = (w, h) => act(async () => { width = w; height = h; for (const observer of observers) observer.callback(); });
    const click = label => act(async () => { const target = button(label); assert.ok(target, label); target.click(); });
    const onPage = key => card(key).dataset.onPage === 'true';
    const chooseView = async (name) => {
      const toggle = buttons().find(b => b.getAttribute('aria-haspopup') === 'menu');
      assert.ok(toggle, 'the stage has a view menu button');
      assert.match(toggle.textContent, /^View: (Hosts|Speaker|Grid)/);
      await act(async () => toggle.click());
      assert.equal(toggle.getAttribute('aria-expanded'), 'true');
      const item = [...node.querySelectorAll('[role="menuitemradio"]')].find(el => el.textContent.trim() === name);
      assert.ok(item, `menu offers ${name}`);
      await act(async () => item.click());
      assert.equal(toggle.getAttribute('aria-expanded'), 'false');
      assert.equal(toggle.textContent.trim(), `View: ${name}`);
    };

    // Duo: both people on the stage, no view control.
    await render([guest, host]);
    const guestCanvas = video('guest-1');
    assert.ok(onPage('host') && onPage('guest-1'), 'a duo shows both people');
    assert.equal(buttons().some(b => b.getAttribute('aria-haspopup') === 'menu'), false, 'no view control for two people');
    await click("Rotate guest-1's video clockwise");
    assert.equal(card('guest-1').querySelector('[data-tile]').dataset.videoRotation, '90');
    for (const [w, h] of [[320, 360], [740, 180], [768, 700], [1440, 650], [390, 650]]) {
      await resize(w, h);
      assert.equal(video('guest-1'), guestCanvas, 'resizing must not detach media');
    }
    assert.deepEqual(attachments, [{ key: 'guest-1', attached: true }]);

    // Grid on a phone-sized stage pages; cards never remount across pages.
    const guests = Array.from({ length: 13 }, (_, index) => index === 0 ? guest : tile(`guest-${index + 1}`));
    await render([host, ...guests]);
    await chooseView('Grid');
    assert.equal(stage().dataset.stageView, 'grid');
    const pages = Number(stage().dataset.stagePages);
    assert.ok(pages > 1, 'fourteen people page on a 390 x 650 stage');
    const band = node.querySelector('[data-stage-page-band] [aria-live="polite"]');
    assert.equal(band.getAttribute('aria-atomic'), 'true');
    assert.match(band.textContent, /^People 1 to \d+ of 14$/);
    assert.equal(button('Previous page').disabled, true, 'previous is disabled on page 1, not hidden');
    assert.equal(button('Next page').disabled, false);
    const canvasByKey = new Map(guests.map(g => [g.key, video(g.key)]));
    const mounted = attachments.length;
    const offPage = guests.find(g => !onPage(g.key));
    assert.ok(offPage, 'someone is on a later page');
    assert.equal(card(offPage.key).hasAttribute('inert'), true, 'cards on other pages cannot take focus');
    assert.equal(card(offPage.key).getAttribute('aria-hidden'), 'true');
    assert.equal(card(offPage.key).dataset.video, 'avatar', 'cards off the page are outside the decode list');
    assert.equal(card('guest-1').dataset.video, 'decoded');
    await click('Next page');
    assert.equal(stage().dataset.stagePage, '1');
    assert.match(band.textContent, /^People \d+ to \d+ of 14$/);
    await act(async () => stage().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
    assert.equal(stage().dataset.stagePage, '0', 'Home goes to the first page');
    await act(async () => stage().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    assert.equal(stage().dataset.stagePage, String(pages - 1), 'End goes to the last page');
    assert.equal(button('Next page').disabled, true);
    await act(async () => stage().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    assert.equal(stage().dataset.stagePage, String(pages - 2), 'arrow keys page');
    for (const g of guests) assert.equal(video(g.key), canvasByKey.get(g.key), 'paging keeps every canvas');
    assert.equal(attachments.length, mounted, 'paging never unmounts offscreen audio/video');

    // Pinning is yours only and keeps media mounted.
    await act(async () => stage().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    const late = guests.find(g => onPage(g.key) && g.key !== 'guest-1');
    await click(`Pin ${late.key}`);
    assert.equal(button(`Unpin ${late.key}`).getAttribute('aria-pressed'), 'true');
    await act(async () => stage().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
    assert.ok(onPage(late.key), 'a pinned person comes to the first page');
    await click(`Unpin ${late.key}`);
    assert.equal(attachments.length, mounted);

    // Speaker view on a desktop stage: main tile plus a filmstrip.
    await resize(1280, 720);
    await chooseView('Speaker');
    assert.equal(stage().dataset.stageView, 'speaker');
    assert.equal(node.querySelector('[data-stage-page-band]'), null, 'Speaker view has no page controls');
    assert.ok(guests.filter(g => onPage(g.key)).length >= 2, 'the main tile and filmstrip tiles are on screen');
    for (const g of guests) assert.equal(video(g.key), canvasByKey.get(g.key), 'changing view keeps every canvas');

    // Hosts view with two hosts shows both in the host row.
    const cohost = guests[0];
    await chooseView('Hosts');
    assert.equal(stage().dataset.stageView, 'stage');
    assert.ok(onPage('host') && onPage(cohost.key), 'host and co-host are both on stage');
    assert.equal(card('host').style.top, card(cohost.key).style.top, 'the two hosts share one row');

    // Leaving people never strands you on an empty page.
    await chooseView('Grid');
    await act(async () => stage().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    await render([host, ...guests.slice(0, 2)]);
    assert.equal(stage().dataset.stagePages, '1');
    assert.ok(onPage('guest-1') && onPage('guest-2'));
    assert.equal(video('guest-1'), guestCanvas);
    assert.deepEqual(attachments.filter(entry => !entry.attached).map(entry => entry.key).sort(), guests.slice(2).map(g => g.key).sort());
    await render([host]);
    assert.equal(node.querySelectorAll('[data-stage-card]').length, 1);
    assert.ok(onPage('host'), 'alone, you still see yourself');
    console.log('PASS web room stage: layout module placement, view menu (Hosts/Speaker/Grid), page band text and disabled ends, Home/End/arrow paging, pins, decode list, stable canvas mounts across pages, views and resizes, join/leave recovery.');
  } finally {
    if (renderer) await fixture.act(async () => renderer.unmount());
    await window.happyDOM.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
