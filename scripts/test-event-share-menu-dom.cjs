#!/usr/bin/env node
// Renders the web overflow row and the native action sheet with the shared
// share decision, then taps Share. A hidden or not-yet-public event must show
// why the link won't open (visible hint + screen-reader hint) and must not
// pretend to share; a public event must share with no hint.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {createRoot} = require('react-dom/client');

const ROOT = path.resolve(__dirname, '..');
const noop = () => {};
const passProps = tag => function Component({children, onPress, accessibilityLabel, accessibilityHint, accessibilityRole, style, ...props}) {
  const attrs = {};
  if (onPress) attrs.onClick = onPress;
  if (accessibilityLabel) attrs['aria-label'] = accessibilityLabel;
  if (accessibilityHint) attrs['data-a11y-hint'] = accessibilityHint;
  if (accessibilityRole) attrs.role = accessibilityRole;
  for (const name of ['id', 'type', 'className', 'aria-label', 'aria-describedby', 'aria-hidden', 'onClick']) if (props[name] !== undefined) attrs[name] = props[name];
  return React.createElement(tag, attrs, children);
};
const Icon = () => React.createElement('svg');
const icons = new Proxy({__esModule: true}, {get: (target, key) => key in target ? target[key] : Icon});
const fixture = {
  'react': React,
  'react/jsx-runtime': require('react/jsx-runtime'),
  'react-native': {View: passProps('div'), Text: passProps('span'), Pressable: passProps('button'), StyleSheet: {create: o => o}},
  '@gorhom/bottom-sheet': {
    __esModule: true,
    default: React.forwardRef(({children}, ref) => {
      React.useImperativeHandle(ref, () => ({snapToIndex: noop, close: noop}));
      return React.createElement('div', null, children);
    }),
    BottomSheetView: passProps('div'),
    BottomSheetBackdrop: () => null,
  },
  'lucide-react-native': icons,
  'lucide-react': icons,
};

const cache = new Map();
function load(relative) {
  const file = path.resolve(ROOT, relative);
  if (cache.has(file)) return cache.get(file).exports;
  const module = {exports: {}};
  cache.set(file, module);
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true},
  }).outputText;
  const localRequire = name => {
    if (fixture[name]) return fixture[name];
    if (name === '@dvnt/app/lib/theme') return load('packages/app/lib/theme/tokens.ts');
    if (name.startsWith('.')) {
      const stem = path.resolve(path.dirname(file), name);
      for (const suffix of ['', '.ts', '.tsx']) if (fs.existsSync(stem + suffix) && fs.statSync(stem + suffix).isFile()) return load(stem + suffix);
    }
    throw new Error(`unexpected import ${name} from ${relative}`);
  };
  vm.runInNewContext(code, {module, exports: module.exports, require: localRequire, console, Intl, Date, setTimeout, clearTimeout, requestAnimationFrame: fn => fn()}, {filename: file});
  return module.exports;
}

(async () => {
  const {Window} = await import(require.resolve('happy-dom'));
  const window = new Window();
  Object.assign(global, {window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true});
  const flush = async fn => React.act(async () => { await fn?.(); await new Promise(r => setTimeout(r, 0)); });

  const {eventShareDecision} = load('packages/app/lib/events/event-share-action.ts');
  const {MenuItem} = load('packages/app/features/events/ui/event-menu-item.web.tsx');
  const {EventActionSheet} = load('packages/app/features/events/ui/event-action-sheet.tsx');
  const now = Date.parse('2026-10-03T12:00:00Z');
  const host = {isHost: true, canEdit: true};
  const cases = [
    {name: 'public', event: {visibility: 'public'}, hint: null, label: 'Share event'},
    {name: 'hidden', event: {visibility: 'link_only', isHidden: true}, hint: 'Link off while hidden', label: 'Share event'},
    {name: 'scheduled', event: {visibility: 'public', publishAt: '2026-10-05T03:00:00Z', eventTz: 'America/Los_Angeles'}, hint: 'Link works once public', label: 'Share event'},
    {name: 'private', event: {visibility: 'private'}, hint: null, label: 'Invite guests'},
  ];

  for (const c of cases) {
    const decision = eventShareDecision(c.event, host, now);
    assert.equal(decision.menuLabel, c.label, `${c.name} label`);
    assert.equal(decision.menuHint, c.hint, `${c.name} hint`);

    // Web row: label is the accessible name, the hint describes it.
    {
      const node = document.createElement('div');
      document.body.append(node);
      const root = createRoot(node);
      let taps = 0;
      await flush(() => root.render(React.createElement(MenuItem, {Icon, label: decision.menuLabel, hint: decision.menuHint, onClick: () => { taps++; }})));
      const button = node.querySelector('button');
      assert.equal(button.getAttribute('type'), 'button');
      const describedBy = button.getAttribute('aria-describedby');
      if (c.hint) {
        assert.ok(describedBy, `${c.name} web row is described`);
        assert.equal(node.querySelector(`[id="${describedBy}"]`)?.textContent, c.hint);
        assert.match(button.textContent, new RegExp(`^${decision.menuLabel}${c.hint}$`));
        assert.equal(button.getAttribute('aria-label'), decision.menuLabel, `${c.name} web name excludes the hint`);
      } else {
        assert.equal(describedBy, null, `${c.name} web row has no description`);
        assert.equal(button.textContent, decision.menuLabel);
      }
      await flush(() => button.click());
      assert.equal(taps, 1);
      await flush(() => root.unmount());
      node.remove();
    }

    // Native sheet: the share row carries the same hint, as text and as
    // accessibilityHint, and tapping it still runs the share handler (which
    // shows the notice instead of a share sheet).
    {
      const node = document.createElement('div');
      document.body.append(node);
      const root = createRoot(node);
      let shares = 0;
      const props = {
        visible: true, onClose: noop, isHost: true, isLiked: false,
        shareLabel: decision.kind === 'invite' ? decision.menuLabel : undefined,
        shareHint: decision.menuHint,
        onShare: () => { shares++; }, onToggleLike: noop, onAddToCalendar: noop, onEdit: noop, onDelete: noop,
      };
      await flush(() => root.render(React.createElement(EventActionSheet, props)));
      const expectedName = decision.kind === 'invite' ? 'Invite guests' : 'Share Event';
      const row = node.querySelector(`button[aria-label="${expectedName}"]`);
      assert.ok(row, `${c.name} native share row is a labelled button`);
      assert.equal(row.getAttribute('role'), 'button');
      assert.equal(row.getAttribute('data-a11y-hint'), c.hint);
      if (c.hint) assert.ok(row.textContent.includes(c.hint), `${c.name} native hint is visible`);
      await flush(() => row.click());
      await flush();
      assert.equal(shares, 1, `${c.name} native share row runs onShare`);
      await flush(() => root.unmount());
      node.remove();
    }
  }
  console.log(`event share menu DOM: ${cases.length} cases on web and native`);
  await window.happyDOM.close();
})().catch(error => { console.error(error); process.exit(1); });
