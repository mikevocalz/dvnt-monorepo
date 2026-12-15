/**
 * Bundle a production module with esbuild and run it in happy-dom.
 *
 * Every import resolves to one of three things:
 *   - the real source file, when `real(relativePath)` says so;
 *   - a named fake from `fakes` (keyed by package name or repo-relative path
 *     without extension), written by the test;
 *   - an inert stand-in for anything else, so unrelated providers, icons and
 *     native modules can load without a device. Inert values are callable,
 *     return stable child values, render their children when used as a
 *     component, and record every call in `calls` so a test can assert that a
 *     boundary was never used.
 *
 * Tests reach behaviour through exported components and hooks only. No source
 * text is read or sliced here.
 */
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.resolve(__dirname, "..", "..");
const APP = path.join(ROOT, "packages", "app");

function dependencyResolver() {
  const roots = [process.env.LYNK_PROBE_DEPS, ...(process.env.NODE_PATH || "").split(path.delimiter).map((p) => p && path.dirname(p)), ROOT].filter(Boolean);
  return (name) => {
    for (const root of roots) {
      try { return require.resolve(name, { paths: [root] }); } catch {}
    }
    return require.resolve(name);
  };
}
const resolveDependency = dependencyResolver();
const requireDependency = (name) => require(resolveDependency(name));

const EXTERNAL = new Set(["react", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom", "react-dom/client", "zustand", "zustand/vanilla", "zustand/middleware", "zod"]);
// Keys React and the module interop read on component types and module objects.
const NOT_INERT = new Set(["prototype", "$$typeof", "defaultProps", "contextTypes", "contextType", "childContextTypes", "getDerivedStateFromProps", "getDerivedStateFromError", "propTypes", "_context", "compare", "render", "type", "then", "displayName", "getDefaultProps", "_payload", "_init", "__esModule", "toJSON", "constructor", "length", "name", "caller", "arguments", "nodeType", "tagName", "asymmetricMatch"]);

function createInertRegistry() {
  const cache = new Map();
  const calls = [];
  function inert(id) {
    if (cache.has(id)) return cache.get(id);
    const last = id.split(".").pop();
    const componentLike = /^[A-Z]/.test(last) || last === "default";
    const proxy = new Proxy(function inertValue() {}, {
      get(_target, key) {
        if (typeof key === "symbol") return key === Symbol.toPrimitive ? () => "" : undefined;
        if (key === "toString" || key === "valueOf") return () => "";
        if (NOT_INERT.has(key)) return undefined;
        return inert(`${id}.${key}`);
      },
      apply(_target, _self, args) {
        calls.push({ id, args });
        if (componentLike) {
          const props = args[0];
          return props && typeof props === "object" && "children" in props && typeof props.children !== "function" ? props.children ?? null : null;
        }
        return inert(`${id}()`);
      },
      construct() { return inert(`${id}#new`); },
      set() { return true; },
    });
    cache.set(id, proxy);
    return proxy;
  }
  // Assigning through a prototype proxy would hit its set trap, so attach the proxy last.
  const module = (id, own = {}) => Object.setPrototypeOf({ ...own, __esModule: true }, inert(id));
  return { inert, module, calls };
}

function resolveFile(base, platform) {
  const platformExts = platform === "web" ? [".web.tsx", ".web.ts"] : [".native.tsx", ".native.ts", ".ios.tsx", ".ios.ts"];
  const exts = [...platformExts, ".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".json"];
  if (fs.existsSync(base) && fs.statSync(base).isFile()) {
    const ext = path.extname(base);
    if (platform !== "web" && (ext === ".ts" || ext === ".tsx")) {
      const stem = base.slice(0, -ext.length);
      for (const candidate of platformExts) if (fs.existsSync(stem + candidate)) return stem + candidate;
    }
    return base;
  }
  for (const ext of exts) if (fs.existsSync(base + ext)) return base + ext;
  for (const ext of exts) if (fs.existsSync(path.join(base, "index" + ext))) return path.join(base, "index" + ext);
  return null;
}

const repoKey = (file) => path.relative(ROOT, file).split(path.sep).join("/").replace(/(\.(native|ios|web))?\.(tsx|ts|jsx|js|mjs|cjs)$/, "").replace(/\/index$/, "");

/**
 * @param {object} options
 * @param {string} options.entry  ESM source of the entry module (resolved from the repo root).
 * @param {(key: string) => boolean} options.real  Repo-relative key (no extension) that loads for real.
 * @param {Record<string,string>} [options.fakes]  Module source by package name or repo-relative key.
 * @param {"native"|"web"} [options.platform]
 */
async function bundle({ entry, real, fakes = {}, platform = "native" }) {
  const esbuild = requireDependency("esbuild");
  const registry = createInertRegistry();
  const appAlias = (spec) => spec.startsWith("@dvnt/app/") ? path.join(APP, spec.slice("@dvnt/app/".length)) : spec === "@dvnt/app" ? APP : null;
  const result = await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "tsx", sourcefile: "lynk-boundary-entry.tsx" },
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", logLevel: "silent",
    define: { __DEV__: "false", "process.env.NODE_ENV": '"test"' },
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    plugins: [{
      name: "lynk-boundaries",
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          const spec = args.path;
          if (args.kind === "entry-point") return undefined;
          if (Object.prototype.hasOwnProperty.call(fakes, spec)) return { path: spec, namespace: "lynk-fake" };
          if (EXTERNAL.has(spec)) return { path: spec, external: true };
          let file = appAlias(spec);
          if (!file && (spec.startsWith(".") || path.isAbsolute(spec))) file = path.resolve(args.resolveDir || ROOT, spec);
          if (!file && spec.startsWith("@dvnt/ui")) file = null;
          if (file) {
            const resolved = resolveFile(file, platform);
            const key = resolved ? repoKey(resolved) : repoKey(file);
            if (Object.prototype.hasOwnProperty.call(fakes, key)) return { path: key, namespace: "lynk-fake" };
            if (resolved && /\.(tsx?|jsx?|mjs|cjs|json)$/.test(resolved) && real(key)) return { path: resolved };
            return { path: key, namespace: "lynk-inert" };
          }
          return { path: spec, namespace: "lynk-inert" };
        });
        build.onLoad({ filter: /.*/, namespace: "lynk-fake" }, (args) => ({ contents: fakes[args.path], loader: "tsx", resolveDir: ROOT }));
        build.onLoad({ filter: /.*/, namespace: "lynk-inert" }, (args) => ({ contents: `module.exports = globalThis.__lynkInert.module(${JSON.stringify(args.path)});`, loader: "js" }));
      },
    }],
  });
  globalThis.__lynkInert = registry;
  const mod = { exports: {} };
  const localRequire = (name) => {
    if (EXTERNAL.has(name)) return requireDependency(name);
    throw new Error(`Unexpected runtime require: ${name}`);
  };
  new Function("require", "module", "exports", "process", result.outputFiles[0].text)(localRequire, mod, mod.exports, process);
  return { exports: mod.exports, inertCalls: registry.calls };
}

/** happy-dom window plus a React root that tests drive with act(). */
async function createDom() {
  const { Window } = await import(resolveDependency("happy-dom"));
  const window = new Window({ url: "https://dvnt.test/" });
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const React = requireDependency("react");
  const { createRoot } = requireDependency("react-dom/client");
  const node = window.document.createElement("div");
  window.document.body.append(node);
  const root = createRoot(node);
  const act = (fn) => React.act(async () => { await fn?.(); });
  const query = (selector) => node.querySelector(selector);
  const byLabel = (label, scope = node) => scope.querySelector(`[aria-label="${CSS_ESCAPE(label)}"]`);
  const click = async (element) => {
    if (!element) throw new Error("Element to press is missing");
    await act(() => element.click());
  };
  const text = () => node.textContent;
  const close = async () => {
    try { await act(() => root.unmount()); } catch {}
    await window.happyDOM.close();
  };
  return { window, React, root, node, act, query, byLabel, click, text, close };
}
const CSS_ESCAPE = (value) => String(value).replace(/(["\\])/g, "\\$1");

/** React Native primitives as DOM elements, with press/long-press helpers. */
const reactNativeFake = `
  const React = require('react');
  const f = () => globalThis.__lynkNative;
  const kids = (children, state) => typeof children === 'function' ? children(state ?? { pressed: false }) : children;
  const a11y = (p) => ({ role: p.accessibilityRole ?? p.role, 'aria-label': p.accessibilityLabel ?? p['aria-label'], 'aria-busy': p.accessibilityState?.busy || undefined, 'aria-live': p.accessibilityLiveRegion, 'data-testid': p.testID, 'data-modal': p.accessibilityViewIsModal || undefined });
  const View = (p) => React.createElement('div', a11y(p), kids(p.children));
  const Text = (p) => React.createElement('span', a11y(p), kids(p.children));
  const pressEvent = () => ({ stopPropagation() {}, preventDefault() {}, nativeEvent: {} });
  const Pressable = (p) => {
    const disabled = !!(p.disabled || p.accessibilityState?.disabled);
    return React.createElement('div', { ...a11y({ accessibilityRole: 'button', ...p }), 'aria-disabled': disabled || undefined,
      ref: (el) => { if (el) el.__rn = { onLongPress: disabled || !p.onLongPress ? undefined : () => p.onLongPress(pressEvent()), onPress: disabled ? undefined : p.onPress }; },
      // React Native gives a touch to the innermost pressable only.
      onClick: (event) => { event.stopPropagation(); if (!disabled) p.onPress?.(pressEvent()); } }, kids(p.children));
  };
  const TextInput = (p) => React.createElement('input', { ...a11y(p), placeholder: p.placeholder, value: p.value ?? '', onChange: (e) => p.onChangeText?.(e.currentTarget.value) });
  const Switch = (p) => React.createElement('input', { type: 'checkbox', role: 'switch', 'aria-label': p.accessibilityLabel, checked: !!p.value, disabled: p.disabled, onChange: (e) => p.onValueChange?.(e.currentTarget.checked) });
  const ActivityIndicator = (p) => React.createElement('div', { role: 'progressbar', 'aria-label': p.accessibilityLabel });
  const Modal = (p) => p.visible === false ? null : React.createElement('div', { role: 'dialog' }, p.children);
  const Image = (p) => React.createElement('img', { alt: p.accessibilityLabel ?? '' });
  const listeners = (kind) => { const s = f().listeners[kind] ??= new Set(); return s; };
  const AppState = { get currentState() { return f().appState; }, addEventListener: (_n, l) => { listeners('appState').add(l); return { remove: () => listeners('appState').delete(l) }; } };
  const BackHandler = { addEventListener: (_n, l) => { listeners('back').add(l); return { remove: () => listeners('back').delete(l) }; } };
  const Alert = { alert: (title, message, buttons, options) => f().alerts.push({ title, message, buttons: buttons ?? [], options }) };
  const Linking = { openSettings: async () => {}, openURL: async () => {}, getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) };
  const Platform = { OS: 'ios', Version: 17, select: (o) => o.ios ?? o.native ?? o.default };
  const StyleSheet = { create: (x) => x, absoluteFill: {}, absoluteFillObject: {}, hairlineWidth: 1, flatten: (x) => x, compose: (a, b) => [a, b] };
  const Dimensions = { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }), addEventListener: () => ({ remove() {} }) };
  const InteractionManager = { runAfterInteractions: (fn) => { fn?.(); return { cancel() {} }; } };
  const exported = { View, Text, Pressable, TouchableOpacity: Pressable, TouchableHighlight: Pressable, TouchableWithoutFeedback: Pressable,
    ScrollView: View, SafeAreaView: View, KeyboardAvoidingView: View, FlatList: (p) => React.createElement('div', null, (p.data ?? []).map((item, index) => React.createElement(React.Fragment, { key: p.keyExtractor ? p.keyExtractor(item, index) : index }, p.renderItem({ item, index })))),
    TextInput, Switch, ActivityIndicator, Modal, Image, ImageBackground: View, AppState, BackHandler, Alert, Linking, Platform, StyleSheet, Dimensions, InteractionManager,
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }), useColorScheme: () => 'dark', Keyboard: { dismiss() {}, addListener: () => ({ remove() {} }) },
    Animated: { View, Text, ScrollView: View, Value: function () { return { setValue() {}, interpolate: () => 0 }; }, timing: () => ({ start: (cb) => cb?.() }), spring: () => ({ start: (cb) => cb?.() }) },
    I18nManager: { isRTL: false }, PixelRatio: { get: () => 3, roundToNearestPixel: (n) => n }, LayoutAnimation: { configureNext() {}, Presets: {} }, Vibration: { vibrate() {} }, Share: { share: async () => ({}) } };
  module.exports = globalThis.__lynkInert.module('react-native', { ...exported, default: exported });
`;

/** Native state the react-native fake reads, reset per test. */
function installNativeState() {
  const state = { appState: "active", alerts: [], listeners: {} };
  globalThis.__lynkNative = state;
  state.emitAppState = (next) => { state.appState = next; for (const l of [...(state.listeners.appState ?? [])]) l(next); };
  state.pressBack = () => [...(state.listeners.back ?? [])].reverse().some((l) => l() === true);
  return state;
}

module.exports = { ROOT, APP, bundle, createDom, reactNativeFake, installNativeState, resolveDependency, requireDependency };
