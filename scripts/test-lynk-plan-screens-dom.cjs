#!/usr/bin/env node
/**
 * Plan facts on the screens that show them, rendered in happy-dom:
 *   web billing (billing.web.tsx), native billing (routes .../billing.tsx),
 *   the subscription modal on both rails (SneakySubscriptionModal.tsx), and the
 *   web and native create screens (create.web.tsx, routes .../create.tsx).
 * Each screen is bundled twice: once with the real plan module, once with the
 * same module loaded with different prices and minutes. The text a screen
 * shows must follow the module, so a number written into a screen fails the
 * second pass. Room size is not a plan fact: the screens read the server seat
 * cap (lib/api/lynk-seat-cap.ts, faked here), shown as 50 in the first pass,
 * 12 in the second, and not at all while it is unread. The create screens are also driven through a failed
 * membership read: the summary comes from lynkCreateSummary and Retry calls the
 * entitlement hook's refetch.
 * react-native, icons, Supabase, auth, purchases and navigation are fakes; the
 * subscription modules and Lynk stores are real. No account or payment is used.
 *
 * Run: LYNK_PROBE_DEPS=<lynk-layout fixture> node scripts/test-lynk-plan-screens-dom.cjs
 */
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const deps = [process.env.LYNK_PROBE_DEPS || ROOT, ...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)];
const resolve = (name) => require.resolve(name, { paths: deps });
const app = (relative) => path.join(ROOT, 'packages/app', relative);
const SCREENS = {
  webBilling: app('features/sneaky-lynk/screens/billing.web.tsx'),
  nativeBilling: app('features/routes/screens/(protected)/sneaky-lynk/billing.tsx'),
  modal: app('features/sneaky-lynk/components/SneakySubscriptionModal.tsx'),
  webCreate: app('features/sneaky-lynk/screens/create.web.tsx'),
  nativeCreate: app('features/routes/screens/(protected)/sneaky-lynk/create.tsx'),
};
const PLANS_FILE = app('lib/subscription/plans.ts');

// Files that run for real; every other import outside the screens is a fake or
// an inert stub.
const REAL = [/\/lib\/subscription\/(?!use-entitlements|subscription-records)[^/]+\.ts$/, /\/features\/sneaky-lynk\/stores\/[^/]+\.ts$/,
  /\/features\/routes\/stores\/[^/]+\.ts$/, /\/lib\/stores\/scoped-store\.ts$/,
  /\/features\/sneaky-lynk\/create-room-policy\.ts$/, /\/features\/sneaky-lynk\/room-links\.ts$/];

// The second pass changes every Lynk fact the catalogue owns, then derives the
// display table again with the module's own lynkPlanFacts.
const ALTERED = { free: { sessionMinutes: 9 }, sneaky_tier_1: { priceCents: 1900 }, sneaky_tier_2: { priceCents: 3100 } };
const alterPlans = `
;(() => {
  const altered = ${JSON.stringify(ALTERED)};
  for (const [key, change] of Object.entries(altered)) {
    const plan = PLANS[key];
    const old = { minutes: lynkDurationLabel(plan.entitlements.sessionMinutes) };
    if ('priceCents' in change) plan.priceCents = change.priceCents;
    plan.entitlements = { ...plan.entitlements, ...('sessionMinutes' in change ? { sessionMinutes: change.sessionMinutes } : {}) };
    plan.bullets = { ...plan.bullets, sneaky: plan.bullets.sneaky.map((line) => line === old.minutes ? lynkDurationLabel(plan.entitlements.sessionMinutes) : line) };
  }
  for (const facts of LYNK_PLANS) Object.assign(facts, lynkPlanFacts(facts.key));
})();
`;

const FAKES = {
  'react-native': `
    import React from 'react';
    const f = globalThis.__planScreens;
    const View = ({ children, accessibilityLabel, accessibilityRole }) => <div role={accessibilityRole} aria-label={accessibilityLabel}>{children}</div>;
    export { View };
    export const Text = ({ children }) => <span>{children}</span>;
    export const ScrollView = View, KeyboardAvoidingView = View, SafeAreaView = View;
    export const Pressable = ({ children, onPress, accessibilityLabel, disabled }) => <button aria-label={accessibilityLabel} disabled={!!disabled} onClick={onPress}>{typeof children === 'function' ? children({ pressed: false }) : children}</button>;
    export const TouchableOpacity = Pressable;
    export const ActivityIndicator = () => <div role="progressbar" />;
    export const Switch = ({ value, onValueChange, accessibilityLabel }) => <input type="checkbox" aria-label={accessibilityLabel} checked={!!value} onChange={(e) => onValueChange(e.currentTarget.checked)} />;
    export const TextInput = ({ value, onChangeText, placeholder, accessibilityLabel }) => <input aria-label={accessibilityLabel} placeholder={placeholder} value={value ?? ''} onChange={(e) => onChangeText?.(e.currentTarget.value)} />;
    export const Modal = ({ visible, children }) => (visible ? <div role="dialog">{children}</div> : null);
    export const Image = () => null;
    export const Alert = { alert: (...a) => f.alerts.push(a) };
    export const Linking = { openURL: async () => {} };
    export const Platform = { get OS() { return f.platform; }, select: (o) => o[f.platform] ?? o.default };
    export const StyleSheet = { create: (s) => s, absoluteFill: {}, absoluteFillObject: {}, flatten: (s) => s, hairlineWidth: 1 };
    export const useWindowDimensions = () => ({ width: 390, height: 844 });
    export const Dimensions = { get: () => ({ width: 390, height: 844 }) };
  `,
  'react-native-reanimated': `import { View } from 'react-native'; const chain = new Proxy({}, { get: () => () => chain }); export const FadeIn = chain, FadeInUp = chain, FadeOut = chain, FadeInDown = chain; export default { View };`,
  'react-native-safe-area-context': `export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });`,
  '@tanstack/react-query': `export const useQuery = () => ({ data: undefined, isLoading: false, isError: false, refetch() {} }); export const useQueryClient = () => ({ invalidateQueries() {}, setQueryData() {} });`,
  '@dvnt/app/lib/api/lynk-seat-cap': `const f = globalThis.__planScreens; export const useLynkRoomSeatCap = () => f.seatCap;`,
  '@dvnt/app/lib/subscription/use-entitlements': `const f = globalThis.__planScreens; export const useEntitlements = () => f.entitlementState; export const ENTITLEMENTS_QUERY_KEY = ['entitlements'];`,
  '@dvnt/app/lib/subscription/subscription-records': `export const fetchSubscriptionRecords = async () => []; export const subscriptionAuthId = () => 'fixture-auth';`,
  '@dvnt/app/lib/stores/auth-store': `const state = { user: { id: 'fixture-user', authId: 'fixture-auth', username: 'fixture' }, isAuthenticated: true, _hasHydrated: true, authStatus: 'authenticated' };
    export const useAuthStore = (select) => (select ? select(state) : state); useAuthStore.getState = () => state; useAuthStore.subscribe = () => () => {};`,
  '@dvnt/app/lib/stores/ui-store': `const f = globalThis.__planScreens; const state = { showToast: (...a) => f.toasts.push(a) }; export const useUIStore = (select) => select(state);`,
  '@dvnt/app/lib/branding/lynk-branding': `export const getLynkDisplayName = () => 'Sneaky Lynk';`,
  '@dvnt/app/features/screens/membership/billing': `export const offeringsUnavailableCopy = () => 'Plans are unavailable right now.';`,
  '@dvnt/app/components/error-boundary': `export const ErrorBoundary = ({ children }) => children;`,
  '@dvnt/app/lib/hooks': `export const useColorScheme = () => ({ colors: { primary: '#fff', foreground: '#fff', mutedForeground: '#ccc', border: '#333', background: '#000', card: '#111' } });`,
};

const stubNames = new Map();
const stubModule = (name) => `
  import React from 'react';
  const component = function Stub({ children }) { return React.createElement(React.Fragment, null, typeof children === 'function' ? null : children ?? null); };
  const inert = () => new Proxy(function () {}, {
    get: (_t, key) => key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* () {} : inert(),
    apply: () => inert(),
  });
  ${[...(stubNames.get(name) || [])].map((n) => `export const ${n} = ${/^[A-Z]/.test(n) && (/lucide/.test(name) || !/^[A-Z0-9_]+$/.test(n)) ? 'component' : 'inert()'};`).join('\n')}
  export default component;
`;

async function bundle(altered) {
  const esbuild = require(resolve('esbuild'));
  const fs = require('node:fs');
  const build = () => esbuild.build({
    stdin: { resolveDir: ROOT, loader: 'tsx', contents: `
      export { SneakyLynkBillingScreen as WebBilling } from ${JSON.stringify(SCREENS.webBilling)};
      export { default as NativeBilling } from ${JSON.stringify(SCREENS.nativeBilling)};
      export { SneakySubscriptionModal } from ${JSON.stringify(SCREENS.modal)};
      export { SneakyLynkCreateScreen as WebCreate } from ${JSON.stringify(SCREENS.webCreate)};
      export { default as NativeCreate } from ${JSON.stringify(SCREENS.nativeCreate)};
      export { PLANS, LYNK_PLANS } from ${JSON.stringify(PLANS_FILE)};
      export { lynkPeopleLabel, lynkDurationLabel, lynkPriceLabel, formatUsd } from ${JSON.stringify(app('lib/subscription/lynk-plan-copy.ts'))};
      export { lynkCreateSummary } from ${JSON.stringify(app('lib/subscription/lynk-create-summary.ts'))};
      export { resolveEntitlementsForUser } from ${JSON.stringify(app('lib/subscription/entitlements.ts'))};
    ` },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
    plugins: [{ name: 'plan-screen-boundaries', setup(build) {
      build.onResolve({ filter: /^(react|react\/jsx-runtime|react-dom.*|zustand.*)$/ }, ({ path: name }) => ({ path: resolve(name), external: true }));
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.kind === 'entry-point' || args.importer === '<stdin>') return undefined;
        if (Object.hasOwn(FAKES, args.path)) return { path: args.path, namespace: 'fake' };
        let file = null;
        if (args.path.startsWith('.')) file = path.resolve(args.resolveDir, args.path);
        else if (args.path.startsWith('@dvnt/app/')) file = app(args.path.slice('@dvnt/app/'.length));
        if (file) {
          const found = ['', '.ts', '.tsx', '/index.ts'].map((ext) => file + ext).find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
          if (found && REAL.some((pattern) => pattern.test(found))) return { path: found };
        }
        return { path: args.path, namespace: 'stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'fake' }, ({ path: name }) => ({ loader: 'jsx', contents: FAKES[name], resolveDir: ROOT }));
      build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path: name }) => ({ loader: 'jsx', contents: stubModule(name), resolveDir: ROOT }));
      if (altered) build.onLoad({ filter: /\/lib\/subscription\/plans\.ts$/ }, (args) => ({ loader: 'ts', contents: fs.readFileSync(args.path, 'utf8') + alterPlans }));
    } }],
  });
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await build();
      const loaded = { exports: {} };
      new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, loaded, loaded.exports);
      return loaded.exports;
    } catch (error) {
      const missing = (error.errors || []).map((e) => /No matching export in "stub:(.+)" for import "(.+)"/.exec(e.text)).filter(Boolean);
      if (!missing.length || attempt > 5) throw error;
      for (const [, mod, name] of missing) stubNames.set(mod, new Set([...(stubNames.get(mod) || []), name]));
    }
  }
}

(async () => {
  const { Window } = await import(resolve('happy-dom'));
  const window = new Window({ url: 'https://fixture.invalid/' });
  Object.assign(global, { window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: false });
  const React = require(resolve('react'));
  const { createRoot } = require(resolve('react-dom/client'));
  const f = global.__planScreens = { platform: 'ios', toasts: [], alerts: [], refetches: 0, entitlementState: null, seatCap: 50 };
  const now = new Date('2026-10-14T00:00:00Z');
  // Screens start async work (queries, timers) that never settles in a fixture,
  // so React's act() scope cannot close; render plainly and let the DOM settle.
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const act = async (fn) => { await fn(); await settle(); };
  const render = async (element) => {
    const node = document.createElement('div');
    document.body.append(node);
    const root = createRoot(node);
    await act(() => root.render(element));
    const text = node.textContent.replace(/\s+/g, ' ');
    return { node, text, close: () => act(() => root.unmount()).then(() => node.remove()) };
  };
  const membership = (m, planKey, extra = {}) => {
    const records = planKey === 'free' ? [] : [{ rail: 'web_stripe', productFamily: m.PLANS[planKey].family, planKey, status: 'active' }];
    f.entitlementState = { entitlements: m.resolveEntitlementsForUser(records, now), records, isLoading: false, isError: false, refetch: () => { f.refetches++; }, ...extra };
  };
  const originalError = console.error;
  // React warns about the fakes (nested buttons, stub components); set
  // LYNK_PLAN_DEBUG=1 to see them.
  console.error = (...args) => { if (process.env.LYNK_PLAN_DEBUG) originalError(...args); };
  try {
    const real = await bundle(false);
    const altered = await bundle(true);
    // Every fact the catalogue could print, from the real module.
    const realFacts = (m) => m.LYNK_PLANS.flatMap((p) => [p.durationLabel, p.priceLabel, p.price]).filter((x) => x !== 'Free' && x !== 'No time limit');

    // Billing and subscription screens: what they print follows the module.
    const planScreens = [
      ['web billing', (m) => React.createElement(m.WebBilling), 'web'],
      ['native billing', (m) => React.createElement(m.NativeBilling), 'ios'],
      ['native subscription modal', (m) => React.createElement(m.SneakySubscriptionModal, { visible: true, onClose() {}, reason: 'duration_limit' }), 'ios'],
      ['web subscription modal', (m) => React.createElement(m.SneakySubscriptionModal, { visible: true, onClose() {}, reason: 'duration_limit' }), 'web'],
    ];
    const staleFacts = realFacts(real);
    for (const [name, element, platform] of planScreens) {
      f.platform = platform;
      membership(real, 'free');
      f.seatCap = 50;
      const before = await render(element(real));
      assert.ok(before.text.includes(real.lynkPeopleLabel(50)), `${name}: shows the server room size`);
      const shown = staleFacts.filter((fact) => before.text.includes(fact));
      assert.ok(shown.length > 0, `${name}: shows plan facts from the catalogue (${before.text.slice(0, 200)})`);
      await before.close();
      membership(altered, 'free');
      f.seatCap = 12;
      const after = await render(element(altered));
      assert.ok(after.text.includes(altered.lynkPeopleLabel(12)), `${name}: the room size follows the server cap`);
      const expected = realFacts(altered);
      for (const fact of shown) {
        const index = staleFacts.indexOf(fact);
        assert.ok(after.text.includes(expected[index]), `${name}: "${fact}" became "${expected[index]}" with the changed catalogue`);
      }
      for (const fact of [...new Set(staleFacts)]) {
        if (!expected.includes(fact)) assert.ok(!after.text.includes(fact), `${name}: no stale "${fact}" once the catalogue changes`);
      }
      assert.doesNotMatch(after.text, /\$(?:15|25)\b|\b(?:25|50) people\b|\b5[- ]minute/, `${name}: no written-in price, limit or minutes`);
      assert.doesNotMatch(before.text + after.text, /Unlimited/, `${name}: no capped plan is called unlimited`);
      if (/modal/.test(name)) {
        assert.match(before.text, new RegExp(`${real.PLANS.free.entitlements.sessionMinutes}-minute limit`), `${name}: the time-limit reason quotes the free plan`);
        assert.match(after.text, /9-minute limit/, `${name}: the time-limit reason follows the catalogue`);
      }
      await after.close();
      f.seatCap = undefined;
      const unread = await render(element(real));
      assert.doesNotMatch(unread.text, /people per Lynk/, `${name}: no room size is guessed while the cap is unread`);
      await unread.close();
      console.log(`PASS ${name}: ${shown.length} plan facts follow the catalogue and the room size follows the server cap, none written in.`);
    }

    // Create screens: the membership summary and its Retry.
    for (const [name, Screen, platform] of [['web create', 'WebCreate', 'web'], ['native create', 'NativeCreate', 'ios']]) {
      f.platform = platform;
      for (const [m, label] of [[real, 'real'], [altered, 'changed']]) {
        for (const planKey of ['free', 'dvnt_vip']) {
          membership(m, planKey);
          f.seatCap = m === real ? 50 : 12;
          const summary = m.lynkCreateSummary(f.entitlementState, f.seatCap);
          assert.ok(summary.benefits.includes(m.lynkPeopleLabel(f.seatCap)), `${name}: the summary lists the server room size`);
          const screen = await render(React.createElement(m[Screen]));
          assert.ok(screen.text.includes(summary.title), `${name} (${label}, ${planKey}): shows "${summary.title}"`);
          for (const benefit of summary.benefits) assert.ok(screen.text.includes(benefit), `${name} (${label}, ${planKey}): lists "${benefit}"`);
          assert.doesNotMatch(screen.text, /\$15 \/ mo|\$25 \/ mo|Unlimited screens|Up to 15 screens/, `${name}: no legacy price copy`);
          await screen.close();
        }
      }
      membership(real, 'free', { isError: true });
      const failed = await render(React.createElement(real[Screen]));
      const failedSummary = real.lynkCreateSummary(f.entitlementState, f.seatCap);
      assert.ok(failed.text.includes(failedSummary.description), `${name}: a failed read shows the unavailable summary`);
      const retry = [...failed.node.querySelectorAll('button')].find((b) => /retry|try again/i.test(b.getAttribute('aria-label') || b.textContent));
      assert.ok(retry, `${name}: a failed read offers Retry`);
      const before = f.refetches;
      await act(() => retry.click());
      assert.equal(f.refetches, before + 1, `${name}: Retry calls the entitlement hook's refetch`);
      await failed.close();
      console.log(`PASS ${name}: summary from lynkCreateSummary with real and changed plans; Retry calls refetch.`);
    }
  } finally {
    console.error = originalError;
    await window.happyDOM.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
