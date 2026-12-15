#!/usr/bin/env node
// Production link field, composer draft store and post-detail anchor in a real
// React DOM. Only storage and react-native's Platform are replaced.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const paths = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
const { build } = require(require.resolve('esbuild', { paths: paths.length ? paths : undefined }));

(async () => {
  const { Window } = await import(require.resolve('happy-dom', { paths: paths.length ? paths : undefined }));
  const window = new Window({ url: 'https://dvnt.test/' });
  Object.assign(global, { window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const root = path.resolve(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'post-link-dom-'));
  const file = path.join(dir, 'fixture.cjs');
  // One React for the whole fixture, even when a workspace install also exists.
  const pinned = paths.length ? Object.fromEntries(['react', 'react-dom', 'zustand'].map(name =>
    [name, path.dirname(require.resolve(name + '/package.json', { paths }))])) : {};
  try {
    await build({
      stdin: { contents: `
        import React, { act } from 'react';
        import { createRoot } from 'react-dom/client';
        import { PostLinkField, postLinkErrorId } from './packages/app/components/post/post-link-field.web';
        import { PostLink } from './packages/app/components/post/post-link.web';
        import { useCreatePostStore } from './packages/app/lib/stores/create-post-store';
        import { color } from './packages/app/lib/theme/tokens';
        import { POST_LINK_ERROR } from './packages/app/lib/posts/post-link';
        export { act, useCreatePostStore, color, POST_LINK_ERROR };
        export { storage } from '@dvnt/app/lib/utils/storage';
        function Composer() {
          const { linkUrl, setLinkUrl, linkUrlChecked, setLinkUrlChecked } = useCreatePostStore();
          return <PostLinkField value={linkUrl} onChange={setLinkUrl} checked={linkUrlChecked} onCheck={() => setLinkUrlChecked(true)} />;
        }
        export function mount(node, element) { const r = createRoot(node); act(() => r.render(element)); return r; }
        export const composer = () => <Composer />;
        export const link = (value) => <PostLink value={value} />;
        export const namedField = (id) => <PostLinkField id={id} value="example.com" onChange={() => {}} checked onCheck={() => {}} />;
        export { postLinkErrorId };
      `, loader: 'tsx', resolveDir: root },
      bundle: true, platform: 'node', format: 'cjs', outfile: file, jsx: 'automatic',
      tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } }, nodePaths: paths,
      define: { 'process.env.NODE_ENV': '"test"' },
      alias: { '@dvnt/app': path.join(root, 'packages/app'), ...pinned },
      plugins: [{ name: 'fixtures', setup(b) {
        b.onResolve({ filter: /^(?:react-native|@dvnt\/app\/lib\/utils\/storage)$/ }, a => ({ path: a.path, namespace: 'fixture' }));
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ loader: 'js', contents:
          a.path === 'react-native' ? 'export const Platform={OS:"web"};' :
          'const values=new Map();export const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};export const registerUserDataReset=()=>{};'
        }));
      } }],
    });
    const f = require(file);
    const { act } = f;
    const store = f.useCreatePostStore;
    const node = document.createElement('div');
    document.body.appendChild(node);

    // Post detail anchor: one normalized http(s) link, new tab, no opener or referrer.
    let view = f.mount(node, f.link(' HTTPS://Example.com/news?id=1 '));
    let anchor = node.querySelector('a');
    assert.equal(anchor.getAttribute('href'), 'https://example.com/news?id=1');
    assert.equal(anchor.getAttribute('target'), '_blank');
    assert.deepEqual(anchor.getAttribute('rel').split(' ').sort(), ['noopener', 'noreferrer', 'ugc']);
    assert.equal(anchor.getAttribute('aria-label'), 'https://example.com/news?id=1 (opens in a new tab)');
    assert.equal(anchor.textContent, 'https://example.com/news?id=1');
    assert.ok([f.color.cyan.toLowerCase(), hexToRgb(f.color.cyan)].includes(anchor.style.color.toLowerCase().replace(/\s/g, '')), 'link uses the DVNT cyan token');
    for (const unsafe of ['javascript:alert(1)', 'data:text/html,x', 'https://user:pw@example.com', '//example.com', undefined, '']) {
      act(() => view.render(f.link(unsafe)));
      assert.equal(node.querySelector('a'), null, `no anchor for ${String(unsafe)}`);
    }
    act(() => view.unmount());

    // Composer field bound to the production draft store.
    store.getState().reset();
    view = f.mount(node, f.composer());
    const input = node.querySelector('input');
    const label = node.querySelector('label');
    assert.equal(label.getAttribute('for'), input.id);
    assert.match(label.textContent, /^Link\s*\(optional\)$/);
    assert.equal(input.getAttribute('type'), 'url');
    const type = value => act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    const leave = () => act(() => input.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true })));
    const alert = () => node.querySelector('[role="alert"]');

    type('example.com');
    assert.equal(store.getState().linkUrl, 'example.com');
    assert.equal(alert(), null, 'no error while the link is still being typed');
    assert.equal(input.getAttribute('aria-invalid'), null);

    leave();
    assert.equal(store.getState().linkUrlChecked, true);
    assert.equal(alert().textContent, f.POST_LINK_ERROR);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(input.getAttribute('aria-describedby'), alert().id);

    type('https://example.com/a');
    assert.equal(alert(), null, 'the error clears as soon as the link is valid');
    assert.equal(input.getAttribute('aria-describedby'), null);
    type('https://login:secret@example.com');
    assert.equal(alert().textContent, f.POST_LINK_ERROR, 'after leaving once, new mistakes show live');

    type('');
    leave();
    assert.equal(alert(), null, 'an empty link is allowed');

    act(() => store.getState().reset());
    assert.equal(store.getState().linkUrlChecked, false);
    assert.equal(store.getState().linkUrl, '');

    // The checked flag is never saved; a restored bad link shows its error at once.
    type('example.com');
    const saved = JSON.parse(f.storage.getItem('create-post-storage'));
    assert.equal(saved.state.linkUrl, 'example.com');
    assert.equal('linkUrlChecked' in saved.state, false);
    act(() => store.setState({ linkUrl: '', linkUrlChecked: false }));
    f.storage.setItem('create-post-storage', JSON.stringify(saved));
    await act(async () => { await store.persist.rehydrate(); });
    assert.equal(store.getState().linkUrl, 'example.com');
    assert.equal(alert().textContent, f.POST_LINK_ERROR);
    act(() => view.unmount());

    // The composer passes its own id so Share can focus the field and cite its error.
    view = f.mount(node, f.namedField('composer-link'));
    assert.equal(node.querySelector('input').id, 'composer-link');
    assert.equal(node.querySelector('label').getAttribute('for'), 'composer-link');
    assert.equal(alert().id, f.postLinkErrorId('composer-link'));
    assert.equal(node.querySelector('input').getAttribute('aria-describedby'), f.postLinkErrorId('composer-link'));
    act(() => view.unmount());

    console.log('PASS post link: safe new-tab anchor, unsafe values render nothing, field errors after leaving it, clears when valid, draft restore shows the error');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    await window.happyDOM.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => process.exit());

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16},${(n >> 8) & 255},${n & 255})`;
}
