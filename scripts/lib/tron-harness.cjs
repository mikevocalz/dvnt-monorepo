'use strict';
/**
 * One place for script harnesses to reach NYC-Tron UI and the DVNT modules
 * built on it (theme tokens, toast, confirm, spinner size), so a mounted test
 * runs the code that ships instead of a hand-written stand-in.
 *
 *   const tron = require('./lib/tron-harness.cjs');
 *
 *   // esbuild harnesses: put first, before the harness's own plugin.
 *   plugins: [tron.esbuildPlugin({ platform: 'web' }), fixturePlugin]
 *
 *   // CommonJS stub-map harnesses: ask before falling back to stubs.
 *   const shipped = tron.createLoader({ platform: 'web', reactNative: stubs['react-native'] });
 *   if (shipped.handles(id)) return shipped.require(id);
 *
 *   // Tailwind harnesses: compile the tokens the apps compile.
 *   `@import "tailwindcss";\n${tron.tokensCssImport()}`
 *
 *   // A call site that awaits confirm(): answer it as a member would.
 *   import { answerNextConfirm } from 'tron-harness/confirm';   // bundled
 *   tron.confirmDriver(shipped.require('@dvnt/app/lib/confirm/confirm-store'))
 *
 * Where the packages come from: the workspace install when there is one
 * (`pnpm install`), else NODE_PATH, else the tarballs packages/app/package.json
 * names, fetched once into a cache under $RUNNER_TEMP (or the OS temp
 * directory) and checked against the sha512 pnpm-lock.yaml records. CI jobs
 * that install only a small fixture therefore test the same build the apps
 * install, and need no step of their own. A package that cannot be found or
 * fetched is an error; nothing here substitutes a stub for Tron.
 *
 * NOT covered: Tron's `react-native` export condition for packages that need
 * a native runtime (`@expo/ui`, Expo Modules). `platform: 'native'` resolves
 * Tron's react-native build only where that build loads under node.
 */
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'packages', 'app');
const TOKENS_CSS = path.join(APP, 'theme', 'tron-tokens.css');
const SCOPE = '@nyc-tron/';
const APP_PREFIX = '@dvnt/app/';

/**
 * DVNT modules introduced with Tron that harnesses load for real: tokens,
 * the toast and confirm facades, and the pure helpers screens call when they
 * swap an indicator or tint a token.
 */
const APP_MODULES = [
  '@dvnt/app/lib/theme',
  '@dvnt/app/lib/toast',
  '@dvnt/app/lib/confirm',
  '@dvnt/app/components/spinner-size',
  '@dvnt/app/features/events/token-alpha',
  '@dvnt/app/features/events/ui/spinner-layout',
];

function nodePathEntries() {
  return (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
}

function searchDirs() {
  return [path.join(APP, 'node_modules'), path.join(ROOT, 'node_modules'), ...nodePathEntries()];
}

/** `{ '@nyc-tron/ui': 'https://…tgz', … }` as packages/app depends on them. */
function tronSpecifiers() {
  const manifest = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  const out = {};
  for (const [name, spec] of Object.entries(manifest.dependencies || {})) {
    if (name.startsWith(SCOPE)) out[name] = spec;
  }
  return out;
}

function lockIntegrity(name, url) {
  const lock = fs.readFileSync(path.join(ROOT, 'pnpm-lock.yaml'), 'utf8');
  const key = `'${name}@${url}':`;
  const at = lock.indexOf(`\n  ${key}\n`);
  if (at < 0) throw new Error(`pnpm-lock.yaml has no entry for ${name}@${url}`);
  const match = /integrity: (sha512-[A-Za-z0-9+/=]+)/.exec(lock.slice(at, at + key.length + 400));
  if (!match) throw new Error(`pnpm-lock.yaml entry for ${name} has no sha512 integrity`);
  return match[1];
}

function splitSpecifier(specifier) {
  const parts = specifier.split('/');
  const name = parts.slice(0, 2).join('/');
  const subpath = parts.length > 2 ? `./${parts.slice(2).join('/')}` : '.';
  return { name, subpath };
}

function cacheDir() {
  return process.env.TRON_HARNESS_CACHE || path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'tron-harness-cache');
}

function fetchTarball(url, target) {
  const local = process.env.TRON_HARNESS_TARBALL_DIR;
  if (local) {
    fs.copyFileSync(path.join(local, path.basename(new URL(url).pathname)), target);
    return;
  }
  childProcess.execFileSync('curl', ['--fail', '--silent', '--show-error', '--location', '--proto', '=https', '--retry', '2', '--max-time', '120', '--output', target, url], { stdio: ['ignore', 'ignore', 'inherit'] });
}

/**
 * Fetches the pinned tarball of `name` into the cache and returns its
 * directory. The tarball must match the sha512 pnpm-lock.yaml records, so a
 * harness cannot test a different build from the one the apps install.
 * `TRON_HARNESS_TARBALL_DIR` reads tarballs from a directory instead of the
 * network; the integrity check is the same.
 *
 * Test files run in parallel processes, so the package is unpacked beside
 * its final place and renamed into it: a reader sees all of it or none.
 */
function provision(name) {
  const url = tronSpecifiers()[name];
  if (!url) throw new Error(`${name} is not a dependency of packages/app, so there is no pinned build to load`);
  if (!/^https:\/\//.test(url)) throw new Error(`${name} is not pinned to an https tarball: ${url}`);
  const expected = lockIntegrity(name, url);
  const key = crypto.createHash('sha256').update(expected).digest('hex').slice(0, 16);
  const target = path.join(cacheDir(), key, 'node_modules', name);
  if (fs.existsSync(path.join(target, 'package.json'))) return target;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const work = fs.mkdtempSync(path.join(path.dirname(target), '.unpack-'));
  try {
    const tarball = path.join(work, 'package.tgz');
    fetchTarball(url, tarball);
    const actual = `sha512-${crypto.createHash('sha512').update(fs.readFileSync(tarball)).digest('base64')}`;
    if (actual !== expected) throw new Error(`${name}: tarball integrity ${actual} does not match pnpm-lock.yaml ${expected}`);
    const unpacked = path.join(work, 'package');
    fs.mkdirSync(unpacked);
    childProcess.execFileSync('tar', ['-xzf', tarball, '-C', unpacked, '--strip-components=1'], { stdio: ['ignore', 'ignore', 'inherit'] });
    try {
      fs.renameSync(unpacked, target);
    } catch (error) {
      // Another process finished first; its copy passed the same check.
      if (!fs.existsSync(path.join(target, 'package.json'))) throw error;
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return target;
}

/** Directory of `@nyc-tron/<name>`: the installed copy, else the pinned build from the cache. */
function tronPackageRoot(name) {
  for (const dir of searchDirs()) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate);
  }
  return provision(name);
}

function conditionsFor(platform) {
  return platform === 'native' ? ['react-native', 'default'] : ['browser', 'default'];
}

/**
 * File behind a Tron specifier, following the package's own export map.
 * `platform: 'web'` takes the `browser` build, `'native'` the `react-native`
 * one; export-map key order decides, as in Node and the bundlers.
 */
function resolveTron(specifier, platform = 'web') {
  const { name, subpath } = splitSpecifier(specifier);
  const root = tronPackageRoot(name);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const entry = manifest.exports ? manifest.exports[subpath] : subpath === '.' ? manifest.main : subpath;
  if (entry === undefined) throw new Error(`${name} does not export "${subpath}"`);
  if (typeof entry === 'string') return path.join(root, entry);
  const wanted = conditionsFor(platform);
  for (const [condition, target] of Object.entries(entry)) {
    if (wanted.includes(condition) && typeof target === 'string') return path.join(root, target);
  }
  throw new Error(`${specifier} has no ${wanted.join('/')} export`);
}

function probe(base, platform) {
  const platformExts = platform === 'native' ? ['.native.ts', '.native.tsx'] : ['.web.ts', '.web.tsx'];
  const exts = [...platformExts, '.ts', '.tsx', '.js', '.cjs', '.mjs'];
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
  for (const ext of exts) if (fs.existsSync(base + ext)) return base + ext;
  for (const ext of exts) {
    const index = path.join(base, `index${ext}`);
    if (fs.existsSync(index)) return index;
  }
  return null;
}

/**
 * Source file behind an `@dvnt/app/...` specifier, the way the app's bundlers
 * read it: platform file first, then the plain file, then a directory index.
 * `null` when nothing is there.
 */
function resolveApp(specifier, platform = 'web') {
  if (!specifier.startsWith(APP_PREFIX)) return null;
  return probe(path.join(APP, specifier.slice(APP_PREFIX.length)), platform);
}

function isAppModule(specifier) {
  return APP_MODULES.some((base) => specifier === base || specifier.startsWith(`${base}/`));
}

function handles(specifier) {
  return specifier.startsWith(SCOPE) || isAppModule(specifier);
}

/**
 * React Native's surface, drawn with DOM elements, for harnesses that render
 * web screens and have no react-native of their own. Only Tron's web build
 * needs it. Roles, labels, busy/disabled state and presses are real; layout
 * and animation are not.
 */
function makeReactNativeDom(React) {
  const h = React.createElement;
  const flatten = (style) => {
    if (!style) return undefined;
    if (!Array.isArray(style)) return style;
    return style.reduce((all, part) => Object.assign(all, flatten(part) || {}), {});
  };
  const ROLE = { button: 'button', progressbar: 'progressbar', header: 'heading', link: 'link', alert: 'alert', image: 'img', switch: 'switch', checkbox: 'checkbox', tab: 'tab', tablist: 'tablist', text: undefined, none: 'presentation' };
  const domProps = (props) => {
    const out = {};
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined) continue;
      if (key === 'testID') out['data-testid'] = value;
      else if (key === 'nativeID') out.id = value;
      else if (key === 'accessibilityLabel') out['aria-label'] = value;
      else if (key === 'accessibilityRole') { if (ROLE[value] ?? value) out.role = ROLE[value] ?? value; }
      else if (key === 'accessibilityLiveRegion') { if (value !== 'none') out['aria-live'] = value; }
      else if (key === 'accessibilityState') {
        if (value.busy !== undefined) out['aria-busy'] = value.busy;
        if (value.disabled !== undefined) out['aria-disabled'] = value.disabled;
        if (value.selected !== undefined) out['aria-selected'] = value.selected;
        if (value.checked !== undefined) out['aria-checked'] = value.checked;
        if (value.expanded !== undefined) out['aria-expanded'] = value.expanded;
      } else if (key === 'style') out.style = flatten(value);
      else if (key === 'className' || key === 'id' || key === 'role' || key === 'title' || key === 'tabIndex' || key === 'children' || key === 'ref' || key === 'href' || key === 'target' || key === 'rel' || key === 'lang' || key === 'dir' || key === 'hidden' || key.startsWith('aria-') || key.startsWith('data-')) out[key] = value;
      else if (key === 'onClick' || key === 'onKeyDown' || key === 'onKeyUp' || key === 'onFocus' || key === 'onBlur' || key === 'onPointerDown' || key === 'onPointerUp' || key === 'onPointerEnter' || key === 'onPointerLeave') out[key] = value;
    }
    return out;
  };
  const element = (tag) => (props) => h(tag, domProps(props));
  const View = element('div');
  const Text = element('span');
  const ScrollView = ({ contentContainerStyle: _content, ...props }) => h('div', domProps(props));
  const Pressable = ({ onPress, disabled, children, style, ...props }) => {
    const state = { pressed: false, hovered: false, focused: false };
    const rest = domProps({ ...props, style: typeof style === 'function' ? style(state) : style });
    const role = rest.role;
    const press = disabled ? undefined : (event) => onPress && onPress(event);
    const content = typeof children === 'function' ? children(state) : children;
    if (role === undefined || role === 'button') return h('button', { type: 'button', ...rest, role: undefined, disabled: !!disabled, onClick: press }, content);
    return h('div', { tabIndex: disabled ? -1 : 0, ...rest, 'aria-disabled': disabled ? true : rest['aria-disabled'], onClick: press }, content);
  };
  const ActivityIndicator = ({ size: _size, color: _color, colorClassName: _colorClassName, ...props }) => h('div', domProps({ accessibilityRole: 'progressbar', ...props }));
  const TextInput = ({ onChangeText, editable, value, defaultValue, placeholder, multiline, secureTextEntry, ...props }) =>
    h(multiline ? 'textarea' : 'input', { ...domProps(props), value, defaultValue, placeholder, readOnly: editable === false, type: multiline ? undefined : secureTextEntry ? 'password' : 'text', onChange: (event) => onChangeText && onChangeText(event.target.value) });
  const Image = ({ source, alt, ...props }) => h('img', { ...domProps(props), alt: alt ?? props.accessibilityLabel ?? '', src: typeof source === 'object' && source ? source.uri : undefined });
  const Modal = ({ visible = true, children }) => (visible ? h('div', { role: 'dialog', 'aria-modal': true }, children) : null);
  const FlatList = ({ data = [], renderItem, keyExtractor, ...props }) => h('div', domProps(props), data.map((item, index) => h(React.Fragment, { key: keyExtractor ? keyExtractor(item, index) : index }, renderItem({ item, index }))));
  const Switch = ({ value, onValueChange, disabled, ...props }) => h('input', { ...domProps(props), type: 'checkbox', role: 'switch', checked: !!value, disabled: !!disabled, onChange: (event) => onValueChange && onValueChange(event.target.checked) });
  class AnimatedValue { constructor(value) { this.value = value; } setValue(value) { this.value = value; } interpolate() { return this; } stopAnimation() {} addListener() { return ''; } removeListener() {} }
  const settle = (value, config) => ({ start: (done) => { value.setValue(config.toValue); if (done) done({ finished: true }); }, stop() {} });
  const group = (animations) => ({ start: (done) => { animations.forEach((animation) => animation.start()); if (done) done({ finished: true }); }, stop() {} });
  const Animated = { Value: AnimatedValue, View, Text, ScrollView, timing: settle, spring: settle, parallel: group, sequence: group, createAnimatedComponent: (component) => component };
  const identity = (value) => value;
  return {
    View, Text, ScrollView, Pressable, ActivityIndicator, TextInput, Image, Modal, FlatList, Switch, Animated,
    StyleSheet: { create: identity, flatten, absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }, absoluteFillObject: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }, hairlineWidth: 1, compose: (a, b) => [a, b] },
    Platform: { OS: 'web', Version: undefined, select: (choices) => ('web' in choices ? choices.web : choices.default) },
    I18nManager: { isRTL: false, getConstants: () => ({ isRTL: false }) },
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove() {} }), announceForAccessibility() {} },
    Easing: new Proxy({}, { get: () => (value) => (typeof value === 'function' ? value : identity) }),
    PanResponder: { create: () => ({ panHandlers: {} }) },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Linking: { openURL: async () => true, canOpenURL: async () => true },
    Dimensions: { get: () => ({ width: 1024, height: 768, scale: 1, fontScale: 1 }), addEventListener: () => ({ remove() {} }) },
    PixelRatio: { get: () => 1, getFontScale: () => 1, roundToNearestPixel: identity },
    useWindowDimensions: () => ({ width: 1024, height: 768, scale: 1, fontScale: 1 }),
    useColorScheme: () => 'dark',
    findNodeHandle: () => null,
    // React Native Web's escape hatch for a named DOM element; Tron's semantic elements are built on it.
    unstable_createElement: (tag, props) => h(tag, domProps(props || {})),
  };
}

const REACT_NATIVE_DOM_EXPORTS = ['View', 'Text', 'ScrollView', 'Pressable', 'ActivityIndicator', 'TextInput', 'Image', 'Modal', 'FlatList', 'Switch', 'Animated', 'StyleSheet', 'Platform', 'I18nManager', 'AccessibilityInfo', 'Easing', 'PanResponder', 'BackHandler', 'Linking', 'Dimensions', 'PixelRatio', 'useWindowDimensions', 'useColorScheme', 'findNodeHandle', 'unstable_createElement'];

/** ES module source of the DOM-backed react-native, for bundling. */
function reactNativeDomSource() {
  return [
    "import * as React from 'react';",
    `const make = ${makeReactNativeDom.toString()};`,
    'const rn = make(React);',
    ...REACT_NATIVE_DOM_EXPORTS.map((name) => `export const ${name} = rn.${name};`),
    'export default rn;',
  ].join('\n');
}

const FROM_ROOT = Symbol('tron-harness-from-root');
const HTML_ELEMENTS = path.join(APP, 'components', 'ui', 'html.tsx');

/**
 * What packages/app/components/ui/html.tsx imports beside Tron: wrappers
 * that only exist on a device. A DOM harness that reaches the semantic
 * elements gets these.
 */
const HTML_ELEMENT_BOUNDARIES = {
  'react-native-css': "import * as React from 'react';export const useCssElement=(Component,props)=>React.createElement(Component,props);",
  'react-native-safe-area-context': "import * as React from 'react';export const SafeAreaView=({children})=>React.createElement('div',null,children);export const useSafeAreaInsets=()=>({top:0,right:0,bottom:0,left:0});",
  '@gorhom/bottom-sheet': "import * as React from 'react';export const BottomSheetView=({children})=>React.createElement('div',null,children);",
  'expo-linear-gradient': "import * as React from 'react';export const LinearGradient=({children})=>React.createElement('div',null,children);",
  // On web the anchor element never routes through expo-router; the import only has to exist.
  'expo-router': 'export const router={push(){},replace(){},back(){}};',
};

/**
 * `tron-harness/confirm`, importable from a bundled harness entry: answers
 * the question the real confirm store has open, the way a member tapping the
 * dialog does. Call sites that used `Alert.alert` now `await confirm(...)`;
 * with no host mounted nothing answers, so the harness does.
 *
 * After an answer the store waits out the dialog's dismissal
 * (PRESENT_NEXT_DELAY_MS) before it presents a second question;
 * `answerNextConfirm` waits for that.
 *
 * One function serves both forms of the driver: it is serialised into the
 * bundled module and called directly for CommonJS harnesses.
 */
function makeConfirmDriver({ answerConfirm, confirmStore }) {
  const openConfirm = () => confirmStore.getState().current;
  function answerOpenConfirm(confirmed) {
    const asked = openConfirm();
    if (!asked) throw new Error('No confirmation is open');
    answerConfirm(asked.id, confirmed);
    return asked;
  }
  // Waits for the store to present a question (one asked during the previous
  // dialog's dismissal is queued first), then answers it.
  function answerNextConfirm(confirmed, timeoutMs = 2000) {
    return new Promise((resolve, reject) => {
      if (openConfirm()) return resolve(answerOpenConfirm(confirmed));
      let unsubscribe = () => {};
      const timer = setTimeout(() => { unsubscribe(); reject(new Error('No confirmation was asked')); }, timeoutMs);
      unsubscribe = confirmStore.subscribe(() => {
        if (!openConfirm()) return;
        clearTimeout(timer);
        unsubscribe();
        resolve(answerOpenConfirm(confirmed));
      });
      return undefined;
    });
  }
  return { openConfirm, answerOpenConfirm, answerNextConfirm };
}

const CONFIRM_DRIVER_SOURCE = [
  "import * as store from '@dvnt/app/lib/confirm/confirm-store';",
  `const driver = (${makeConfirmDriver.toString()})(store);`,
  'export const openConfirm = driver.openConfirm;',
  'export const answerOpenConfirm = driver.answerOpenConfirm;',
  'export const answerNextConfirm = driver.answerNextConfirm;',
].join('\n');

/** The same driver for CommonJS harnesses, over a loaded `@dvnt/app/lib/confirm/confirm-store`. */
function confirmDriver(confirmStoreModule) {
  return makeConfirmDriver(confirmStoreModule);
}

function isTronFile(file) {
  return file.split(path.sep).join('/').includes('/node_modules/@nyc-tron/');
}

/** The file Next aliases `react-native` to for Tron's modules, read from the rule next.config.ts installs. */
function nextTronReactNative() {
  const webApp = path.join(ROOT, 'apps', 'web');
  const { tronReactNativeRule } = require(path.join(webApp, 'src', 'platform', 'tron-webpack-rule.js'));
  return tronReactNativeRule(webApp).resolve.alias['react-native$'];
}

/**
 * esbuild plugin. Resolves `@nyc-tron/*` through the installed package's
 * export map and the DVNT modules in APP_MODULES to their source, whatever
 * the harness's own `@dvnt/app/*` rule would have done with them.
 *
 * `reactNative`:
 * - 'dom' (default): Tron's `react-native` import gets the DOM-backed one
 *   above. Harness react-native stubs carry only what the screen under test
 *   uses, which is rarely what Tron's components import.
 * - 'harness': Tron's `react-native` import goes wherever the harness sends
 *   react-native.
 * - 'next': Tron's `react-native` import gets the class-forwarding React
 *   Native Web build the Next app gives it (the alias is read from
 *   apps/web's own webpack rule). For bundles that run the web screens on
 *   react-native-web and assert on what a browser lays out.
 */
function esbuildPlugin({ platform = 'web', reactNative = 'dom' } = {}) {
  return {
    name: 'tron-harness',
    setup(build) {
      build.onResolve({ filter: /^@nyc-tron\// }, (args) => ({ path: resolveTron(args.path, platform) }));
      build.onResolve({ filter: /^@dvnt\/app\// }, (args) => {
        if (!isAppModule(args.path)) return undefined;
        const file = resolveApp(args.path, platform);
        if (!file) throw new Error(`${args.path} has no source file under packages/app`);
        return { path: file };
      });
      // A Tron file may live outside any node_modules tree the harness can
      // see, so its own bare imports (react, zustand) resolve the way the
      // app's do: from the repository root, through the harness's plugins.
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        if (!isTronFile(args.importer) || args.pluginData === FROM_ROOT) return undefined;
        if (args.path === 'react-native' && reactNative !== 'harness') return undefined;
        return build.resolve(args.path, { kind: args.kind, resolveDir: ROOT, pluginData: FROM_ROOT });
      });
      // The semantic elements (components/ui/html.tsx) sit between the app and
      // Tron. Their device-only imports get the stand-ins above whatever the
      // harness stubs under the same names: a harness stub carries what its
      // screen imports, not what this file does.
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        if (args.importer !== HTML_ELEMENTS) return undefined;
        if (args.path === 'react-native' && reactNative === 'dom') return { path: 'react-native', namespace: 'tron-harness-rn' };
        if (!Object.hasOwn(HTML_ELEMENT_BOUNDARIES, args.path)) return undefined;
        return { path: args.path, namespace: 'tron-harness-html' };
      });
      build.onResolve({ filter: /^tron-harness\/confirm$/ }, (args) => ({ path: args.path, namespace: 'tron-harness-confirm' }));
      build.onLoad({ filter: /.*/, namespace: 'tron-harness-confirm' }, () => ({ contents: CONFIRM_DRIVER_SOURCE, loader: 'js', resolveDir: ROOT }));
      build.onLoad({ filter: /.*/, namespace: 'tron-harness-html' }, (args) => ({ contents: HTML_ELEMENT_BOUNDARIES[args.path], loader: 'js', resolveDir: ROOT }));
      build.onLoad({ filter: /.*/, namespace: 'tron-harness-rn' }, () => ({ contents: reactNativeDomSource(), loader: 'js', resolveDir: ROOT }));
      if (reactNative === 'next') {
        const bridge = nextTronReactNative();
        build.onResolve({ filter: /^react-native$/ }, (args) => (isTronFile(args.importer) ? { path: bridge } : undefined));
        // The bridge re-exports react-native-web under its own name; the harness decides where that lives.
        build.onResolve({ filter: /^react-native-web$/ }, (args) => (args.importer === bridge && args.pluginData !== FROM_ROOT ? build.resolve(args.path, { kind: args.kind, resolveDir: ROOT, pluginData: FROM_ROOT }) : undefined));
      }
      if (reactNative === 'dom') {
        build.onResolve({ filter: /^react-native$/ }, (args) => (isTronFile(args.importer) ? { path: 'react-native', namespace: 'tron-harness-rn' } : undefined));
      }
    },
  };
}

function transpiler() {
  try {
    const ts = require('typescript');
    return (source, file) => ts.transpileModule(source, { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  const esbuild = require('esbuild');
  return (source, file) => esbuild.transformSync(source, { sourcefile: file, loader: /\.[cm]?js$/.test(file) ? 'js' : 'tsx', format: 'cjs', target: 'es2022', jsx: 'automatic' }).code;
}

/**
 * CommonJS loader for stub-map harnesses. `require(specifier)` returns the
 * real module for anything `handles()` accepts; that module's own imports
 * resolve the same way, with everything else (react, zustand, …) going to
 * `fallback`. `reactNative` is the harness's react-native stub, if it has
 * one; Tron sees it with the DOM-backed surface filling what it leaves out.
 *
 * Tron's toast queue runs its real timers, unreferenced so a script that has
 * finished is not held open by a toast still on screen.
 */
function createLoader({ platform = 'web', reactNative, fallback = require } = {}) {
  const cache = new Map();
  let transpile;
  let rn;
  const passiveTimeout = (run, ms, ...args) => {
    const handle = setTimeout(run, ms, ...args);
    if (handle && typeof handle.unref === 'function') handle.unref();
    return handle;
  };

  function loadFile(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    transpile = transpile || transpiler();
    const code = transpile(fs.readFileSync(file, 'utf8'), file);
    const wrapper = vm.runInThisContext(`(function (exports, require, module, __filename, __dirname, setTimeout) {${code}\n})`, { filename: file });
    wrapper(module.exports, (specifier) => requireFrom(specifier, file), module, file, path.dirname(file), isTronFile(file) ? passiveTimeout : setTimeout);
    return module.exports;
  }

  function requireFrom(specifier, importer) {
    if (specifier === 'react-native') {
      // A harness stub carries what its screen uses; Tron's components import
      // more, so the DOM-backed surface fills what the stub leaves out.
      if (!rn) rn = { ...makeReactNativeDom(fallback('react')), ...reactNative };
      return rn;
    }
    if (specifier.startsWith('.')) {
      if (!importer) throw new Error(`Relative import ${specifier} needs an importer`);
      const base = path.resolve(path.dirname(importer), specifier);
      const file = probe(base, platform) || probe(base.replace(/\.(js|ts|tsx)$/, ''), platform);
      if (!file) throw new Error(`Cannot resolve ${specifier} from ${importer}`);
      return loadFile(file);
    }
    if (specifier.startsWith(SCOPE)) return loadFile(resolveTron(specifier, platform));
    if (isAppModule(specifier)) {
      const file = resolveApp(specifier, platform);
      if (!file) throw new Error(`${specifier} has no source file under packages/app`);
      return loadFile(file);
    }
    return fallback(specifier);
  }

  return { handles, require: (specifier) => requireFrom(specifier, null) };
}

/**
 * Records what the real toast facade shows. `toastModule` is the loaded
 * `@dvnt/app/lib/toast`. Returns the live list of `{ tone, title, description }`
 * in the order they were raised, and `clear()`.
 */
function recordToasts(toastModule) {
  const shown = [];
  const seen = new Set();
  const store = toastModule.toastStore;
  const read = () => {
    for (const item of store.getSnapshot().visible) {
      const key = `${item.id}#${item.revision}`;
      if (seen.has(key)) continue;
      seen.add(key);
      shown.push({ tone: item.tone, title: item.title, description: item.description });
    }
  };
  store.subscribe(read);
  read();
  return { shown, clear() { shown.length = 0; store.dismiss(); } };
}

/** `@import` line for the token stylesheet both apps compile, for Tailwind harness entries. */
function tokensCssImport() {
  return `@import ${JSON.stringify(TOKENS_CSS)};`;
}

/** The token stylesheet's text, for harnesses that hand Tailwind's compiler one string. */
function tokensCss() {
  return fs.readFileSync(TOKENS_CSS, 'utf8');
}

module.exports = {
  ROOT,
  TOKENS_CSS,
  APP_MODULES,
  tronSpecifiers,
  tronPackageRoot,
  provision,
  resolveTron,
  resolveApp,
  handles,
  isAppModule,
  makeReactNativeDom,
  reactNativeDomSource,
  esbuildPlugin,
  createLoader,
  recordToasts,
  confirmDriver,
  tokensCssImport,
  tokensCss,
};
