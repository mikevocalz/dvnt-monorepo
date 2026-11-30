// Editorial preference types and safe-default coercion in the real settings
// hook module, loaded with stubbed React and store dependencies. Covers the
// pure resolution contract only; hook rendering is exercised by the app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript');

function load(file, deps) {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    require: (name) => deps[name] ?? {},
    console: { log() {}, error() {}, warn() {} },
    Date,
  });
  return exports;
}

const authStoreStub = {
  useAuthStore: {
    getState: () => ({ isAuthenticated: false, user: null }),
    subscribe: () => () => {},
  },
};

const mod = load('use-user-settings.ts', {
  '@dvnt/app/lib/stores/auth-store': authStoreStub,
  '@dvnt/app/lib/stores/ui-store': { useUIStore: () => () => {} },
});

// Objects created inside the vm carry that realm's prototypes; compare JSON shape.
const j = (v) => JSON.parse(JSON.stringify(v));

const { resolveNotificationPrefs } = mod;

test('defaults: editorial master on, no per-account mutes, everything else unchanged', () => {
  const prefs = resolveNotificationPrefs(undefined);
  assert.equal(prefs.editorial, true);
  assert.deepEqual(j(prefs.editorialAccounts), {});
  assert.equal(prefs.pauseAll, false);
  assert.equal(prefs.likes, true);
  assert.equal(prefs.messages, true);
});

test('stored editorial false and per-account mutes survive the round trip', () => {
  const prefs = resolveNotificationPrefs({
    editorial: false,
    editorialAccounts: { '42': false, '7': true },
  });
  assert.equal(prefs.editorial, false);
  assert.deepEqual(j(prefs.editorialAccounts), { '42': false, '7': true });
});

test('malformed editorial fields fall back to safe defaults instead of crashing', () => {
  for (const stored of [
    { editorialAccounts: 'junk' },
    { editorialAccounts: [false] },
    { editorialAccounts: { '1': 'yes', '2': 0, '': false } },
    { editorial: 'off' },
  ]) {
    const prefs = resolveNotificationPrefs(stored);
    assert.equal(typeof prefs.editorial, 'boolean');
    assert.equal(typeof prefs.editorialAccounts, 'object');
    assert.ok(!Array.isArray(prefs.editorialAccounts));
  }
  // A non-boolean master value is not an opt-out.
  assert.equal(resolveNotificationPrefs({ editorial: 'off' }).editorial, true);
  // Non-boolean per-account entries are dropped, not coerced.
  assert.deepEqual(
    j(resolveNotificationPrefs({ editorialAccounts: { '1': 'yes', '2': false } }).editorialAccounts),
    { '2': false },
  );
});

test('non-object stored blobs resolve to defaults', () => {
  for (const stored of [null, undefined, 'junk', 42, []]) {
    const prefs = resolveNotificationPrefs(stored);
    assert.equal(prefs.editorial, true);
    assert.deepEqual(j(prefs.editorialAccounts), {});
  }
});
