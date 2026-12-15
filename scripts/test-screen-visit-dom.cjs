#!/usr/bin/env node
// Settings > Account, Settings > Host Bank & Verification and Organizer Setup
// keep their UI flags in global Zustand stores. Each screen resets its store on
// mount and on unmount, and a request started on one visit must not write into
// a later visit. Renders the real native screens and their web ports; only
// APIs, auth and native host views are fixtures.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '..');
const deps = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
const resolve = (n) => require.resolve(n, { paths: [ROOT, ...deps] });

const icons = ['X', 'CheckCircle2', 'ArrowLeft', 'Mail', 'Phone', 'Trash2', 'Pencil', 'CheckCircle', 'AlertCircle', 'ShieldAlert', 'ExternalLink', 'Building2', 'ShieldCheck', 'CreditCard', 'Clock', 'AlertTriangle', 'DollarSign', 'Shield', 'Banknote', 'Sparkles'];
const fixtures = {
  'visit-fixture': `import {create} from 'zustand';
    const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
    export const calls={updateProfile:[],deleteAccount:[],connectStatus:[],organizerStatus:[],startOnboarding:[]};
    export const track=(list)=>{const d=deferred();list.push(d);return d.promise;};
    export const nav=create(()=>({headerRight:null}));
    export const auth=create((set)=>({user:{id:1,authId:'host-a',name:'Ada Host',username:'ada',email:'ada@example.invalid'},setUser:(user)=>set({user}),logout(){}}));`,
  'react-native': `import {createElement as h} from 'react';
    export const View=({children})=>h('div',null,children);
    export const Text=({children})=>h('span',null,children);
    export const ScrollView=View;
    export const Pressable=({children,onPress,disabled})=>h('button',{onClick:onPress,disabled:!!disabled},children);
    export const TextInput=({value,onChangeText,placeholder})=>h('input',{value:value??'',placeholder,onChange:(e)=>onChangeText?.(e.target.value)});
    export const ActivityIndicator=()=>h('span',null,'Loading');
    export const Modal=({visible,children})=>visible?h('div',{role:'dialog'},children):null;
    export const StyleSheet={create:(x)=>x};`,
  'react-native-reanimated': `import {createElement as h} from 'react';
    const Box=({children})=>h('div',null,children);
    const chain=new Proxy({},{get:()=>()=>chain});
    export default {View:Box,ScrollView:Box};
    export const FadeIn=chain,FadeInDown=chain,Easing={};
    export const useSharedValue=(value)=>({value});
    export const useAnimatedStyle=(fn)=>fn();
    export const withSpring=(value)=>value,withTiming=(value)=>value;`,
  'react-native-safe-area-context': `export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});`,
  'expo-router': `import {nav} from 'visit-fixture';
    export const useRouter=()=>({push(){},replace(){},back(){}});
    const navigation={setOptions:(o)=>{if('headerRight' in o)nav.setState({headerRight:o.headerRight});}};
    export const useNavigation=()=>navigation;`,
  'expo-web-browser': `export async function openAuthSessionAsync(){return {type:'dismiss'};}`,
  'expo-haptics': `export const notificationAsync=()=>{};export const NotificationFeedbackType={Success:'success'};`,
  'sonner-native': `export const toast={success(){},error(){}};`,
  'lucide-react-native': icons.map((n) => `export const ${n}=()=>null;`).join(''),
  'solito/navigation': `export const useRouter=()=>({push(){},replace(){},back(){}});`,
  '@dvnt/ui': `import {createElement as h} from 'react';
    export const Dialog=({open,children,footer})=>open?h('div',{role:'dialog'},children,footer):null;
    export const FormField=({children})=>h('div',null,children);`,
  '@dvnt/app/components/ui/html': `import {createElement as h} from 'react';export const Main=({children})=>h('main',null,children);`,
  '@dvnt/app/components/settings-back-button': `export const SettingsCloseButton=()=>null;`,
  '@dvnt/app/components/ui/screen-skeleton': `export const ScreenSkeleton=()=>'Loading status';`,
  '@dvnt/app/components/error-boundary': `export const ErrorBoundary=({children})=>children;`,
  '@dvnt/app/components/layout/screen-shell': `export const DETAIL_HEADER_ROW={};`,
  '@dvnt/app/components/layout/detail-header': `export const DetailBackButton=()=>null;`,
  '@dvnt/app/lib/hooks': `export const useColorScheme=()=>({colors:{}});`,
  '@dvnt/app/lib/stores/auth-store': `export {auth as useAuthStore} from 'visit-fixture';`,
  '@dvnt/app/lib/stores/ui-store': `export const useUIStore=(select)=>select({showToast(){}});`,
  '@dvnt/app/lib/api/users': `import {calls,track} from 'visit-fixture';export const usersApi={updateProfile:()=>track(calls.updateProfile)};`,
  '@dvnt/app/lib/supabase/privileged': `import {calls,track} from 'visit-fixture';export const deleteAccountPrivileged=()=>track(calls.deleteAccount);`,
  '@dvnt/app/lib/api/payments': `import {calls,track} from 'visit-fixture';export const connectApi={getStatus:()=>track(calls.connectStatus)};`,
  '@dvnt/app/lib/api/organizer': `import {calls,track} from 'visit-fixture';export const organizerApi={getStatus:()=>track(calls.organizerStatus),startOnboarding:()=>track(calls.startOnboarding),resumeVerification:()=>track(calls.startOnboarding)};`,
  '@dvnt/app/lib/supabase/client': `export const supabase={removeChannel(){}};`,
  '@dvnt/app/lib/supabase/realtime': `const channel={on:()=>channel,subscribe:()=>channel};export const freshChannel=()=>channel;`,
};

const entry = `import React,{act,createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import Account from './packages/app/features/routes/screens/settings/account';
import HostBank from './packages/app/features/routes/screens/settings/host-bank-verification';
import OrganizerSetup from './packages/app/features/routes/screens/(protected)/events/organizer-setup';
import {AccountScreen as AccountWeb} from './packages/app/features/settings/account.web';
import {HostBankVerificationScreen as HostBankWeb} from './packages/app/features/settings/host-bank-verification.web';
import {OrganizerSetupScreen as OrganizerSetupWeb} from './packages/app/features/events/organizer-setup.web';
import {useAccountUIStore} from './packages/app/lib/stores/account-ui-store';
import {useHostBankVerificationUIStore} from './packages/app/lib/stores/host-bank-verification-ui-store';
import {useOrganizerSetupUIStore} from './packages/app/lib/stores/organizer-setup-ui-store';
import {usePaymentsStore} from './packages/app/lib/stores/payments-store';
import {nav,calls} from 'visit-fixture';
const Header=()=>{const render=nav((s)=>s.headerRight);return render?h('header',null,render()):null;};
const screens={native:{account:Account,hostBank:HostBank,organizer:OrganizerSetup},web:{account:AccountWeb,hostBank:HostBankWeb,organizer:OrganizerSetupWeb}};
export {act,calls,useAccountUIStore,useHostBankVerificationUIStore,useOrganizerSetupUIStore,usePaymentsStore};
export const mount=(platform,name)=>{const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  root.render(h('div',null,h(Header),h(screens[platform][name])));
  return {host,unmount(){root.unmount();host.remove();nav.setState({headerRight:null});}};};`;

(async () => {
  const { Window } = await import(resolve('happy-dom'));
  const window = new Window({ url: 'https://visits.invalid' });
  Object.assign(global, { window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-visit-'));
  try {
    await require(resolve('esbuild')).build({
      stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx' },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: path.join(dir, 'test.cjs'), nodePaths: deps,
      logLevel: 'error',
      tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
      alias: Object.fromEntries(['react', 'react-dom', 'zustand'].map((n) => [n, path.dirname(resolve(n + '/package.json'))])),
      plugins: [{
        name: 'visit-fixtures',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => {
            if (fixtures[a.path]) return { path: a.path, namespace: 'fixture' };
            if (a.path.startsWith('@dvnt/app/')) {
              const base = path.join(ROOT, 'packages/app', a.path.slice(10));
              for (const ext of ['.ts', '.tsx', '/index.ts']) if (fs.existsSync(base + ext)) return { path: base + ext };
            }
          });
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, (a) => ({ contents: fixtures[a.path], loader: 'tsx', resolveDir: ROOT }));
        },
      }],
    });
    const f = require(path.join(dir, 'test.cjs'));
    const flush = (fn) => f.act(async () => { await fn?.(); await new Promise((r) => setTimeout(r, 10)); });
    const button = (host, label) => {
      const found = [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
      assert.ok(found, `button "${label}"`);
      return found;
    };
    const press = (host, label) => flush(() => button(host, label).click());
    const type = (input, value) => flush(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });

    for (const platform of ['native', 'web']) {
    const label = (native, web) => (platform === 'native' ? native : web);
    for (const list of Object.values(f.calls)) list.length = 0;
    // ── Settings > Account ──────────────────────────────────────────────────
    {
      const ui = f.useAccountUIStore;
      ui.setState({ isEditing: true, name: 'stale draft', isSaving: true, showDeleteConfirm: true, deleteConfirmText: 'DEL' });
      let a; await flush(() => { a = f.mount(platform, 'account'); });
      let s = ui.getState();
      assert.deepEqual([s.isEditing, s.name, s.isSaving, s.showDeleteConfirm, s.deleteConfirmText], [false, 'Ada Host', false, false, '']);
      console.log(`PASS ${platform} ` + 'account: mount resets the store and seeds the name');

      // Visit A starts a save and a delete, then the user leaves.
      await flush(() => ui.getState().setIsEditing(true));
      await flush(() => button(a.host, 'Save').click());
      assert.equal(ui.getState().isSaving, true);
      await press(a.host, 'Delete Account');
      await type(a.host.querySelector('[role="dialog"] input'), 'DELETE');
      await press(a.host.querySelector('[role="dialog"]'), 'Delete');
      assert.equal(ui.getState().isDeleting, true);
      const visitA = ui.getState().visit;
      await flush(() => a.unmount());
      s = ui.getState();
      assert.ok(s.visit > visitA);
      assert.deepEqual([s.isEditing, s.isSaving, s.isDeleting, s.showDeleteConfirm, s.name], [false, false, false, false, '']);
      console.log(`PASS ${platform} ` + 'account: unmount resets the store');

      // Visit B starts its own save and delete.
      let b; await flush(() => { b = f.mount(platform, 'account'); });
      await flush(() => ui.getState().setIsEditing(true));
      await flush(() => button(b.host, 'Save').click());
      await press(b.host, 'Delete Account');
      await type(b.host.querySelector('[role="dialog"] input'), 'DELETE');
      await press(b.host.querySelector('[role="dialog"]'), 'Delete');
      assert.equal(f.calls.updateProfile.length, 2);
      assert.equal(f.calls.deleteAccount.length, 2);

      // Visit A's requests finish late: its writes are dropped.
      await flush(() => f.calls.updateProfile[0].resolve());
      await flush(() => f.calls.deleteAccount[0].reject(new Error('late failure')));
      s = ui.getState();
      assert.deepEqual([s.isEditing, s.isSaving, s.isDeleting, s.showDeleteConfirm], [true, true, true, true]);
      assert.equal(b.host.querySelector('[role="dialog"]') !== null, true);
      console.log(`PASS ${platform} ` + 'account: a save and a delete from the previous visit leave this visit untouched');

      // Visit B's own save still lands.
      await flush(() => f.calls.updateProfile[1].resolve());
      s = ui.getState();
      assert.deepEqual([s.isEditing, s.isSaving], [false, false]);
      await flush(() => f.calls.deleteAccount[1].reject(new Error('cancelled')));
      assert.equal(ui.getState().isDeleting, false);
      console.log(`PASS ${platform} ` + "account: this visit's own requests still update it");
      await flush(() => b.unmount());
    }

    // ── Settings > Host Bank & Verification ─────────────────────────────────
    {
      const ui = f.useHostBankVerificationUIStore;
      const account = { id: 'acct_fixture', status: 'onboarding_incomplete', detailsSubmitted: false, chargesEnabled: false, payoutsEnabled: false };
      ui.setState({ refreshing: true });
      let a; await flush(() => { a = f.mount(platform, 'hostBank'); });
      assert.equal(ui.getState().refreshing, false);
      console.log(`PASS ${platform} ` + 'host bank: mount resets the store');
      await flush(() => f.calls.connectStatus.shift().resolve(account));
      await press(a.host, 'Refresh Status');
      assert.equal(ui.getState().refreshing, true);
      const visitA = ui.getState().visit;
      const refreshA = f.calls.connectStatus.shift();
      await flush(() => a.unmount());
      assert.ok(ui.getState().visit > visitA);
      assert.equal(ui.getState().refreshing, false);
      console.log(`PASS ${platform} ` + 'host bank: unmount resets the store');

      let b; await flush(() => { b = f.mount(platform, 'hostBank'); });
      await flush(() => f.calls.connectStatus.shift().resolve(account));
      await press(b.host, 'Refresh Status');
      assert.equal(ui.getState().refreshing, true);
      await flush(() => refreshA.resolve(account));
      assert.equal(ui.getState().refreshing, true);
      assert.ok(button(b.host, label('Checking...', 'Checking…')));
      console.log(`PASS ${platform} ` + 'host bank: a refresh from the previous visit leaves this visit checking');
      await flush(() => f.calls.connectStatus.shift().resolve(account));
      assert.equal(ui.getState().refreshing, false);
      console.log(`PASS ${platform} ` + "host bank: this visit's own refresh still clears it");
      await flush(() => b.unmount());
    }

    // ── Organizer Setup ─────────────────────────────────────────────────────
    {
      const ui = f.useOrganizerSetupUIStore;
      ui.setState({ status: { connected: true, details_submitted: true }, isLoading: false, isOnboarding: true });
      let a; await flush(() => { a = f.mount(platform, 'organizer'); });
      let s = ui.getState();
      assert.deepEqual([s.status, s.isLoading, s.isOnboarding], [{ connected: false }, true, false]);
      console.log(`PASS ${platform} ` + 'organizer setup: mount resets the store');
      const statusA = f.calls.organizerStatus.shift();
      await flush(() => a.unmount());
      s = ui.getState();
      assert.deepEqual([s.status, s.isLoading, s.isOnboarding], [{ connected: false }, true, false]);
      console.log(`PASS ${platform} ` + 'organizer setup: unmount resets the store');

      let b; await flush(() => { b = f.mount(platform, 'organizer'); });
      await flush(() => statusA.resolve({ connected: true, details_submitted: true, charges_enabled: true, payouts_enabled: true }));
      s = ui.getState();
      assert.equal(s.isLoading, true);
      assert.deepEqual(s.status, { connected: false });
      console.log(`PASS ${platform} ` + "organizer setup: a status check from the previous visit doesn't fill this one");

      await flush(() => f.calls.organizerStatus.shift().resolve({ connected: true }));
      assert.equal(ui.getState().isLoading, false);
      assert.deepEqual(ui.getState().status, { connected: true });
      await press(b.host, 'Continue Setup');
      assert.equal(ui.getState().isOnboarding, true);
      const onboardingB = f.calls.startOnboarding.shift();
      await flush(() => b.unmount());

      let c; await flush(() => { c = f.mount(platform, 'organizer'); });
      await flush(() => f.calls.organizerStatus.shift().resolve({ connected: true }));
      await press(c.host, 'Continue Setup');
      assert.equal(ui.getState().isOnboarding, true);
      await flush(() => onboardingB.reject(new Error('late failure')));
      assert.equal(ui.getState().isOnboarding, true);
      console.log(`PASS ${platform} ` + 'organizer setup: onboarding from the previous visit leaves this visit busy');
      await flush(() => f.calls.startOnboarding.shift().resolve({ error: 'Stripe unavailable' }));
      assert.equal(ui.getState().isOnboarding, false);
      console.log(`PASS ${platform} ` + "organizer setup: this visit's own onboarding still clears it");
      await flush(() => c.unmount());
    }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    await window.happyDOM.abort();
  }
})().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
