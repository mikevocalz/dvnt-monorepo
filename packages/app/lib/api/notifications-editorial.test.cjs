// Editorial notification send-decision contract, loaded from the real
// notifications API module with stubbed dependencies. Pure helpers only; no
// push client, no mock server behavior.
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

const mod = load('notifications.ts', {});
// Objects created inside the vm carry that realm's prototypes; compare JSON shape.
const j = (v) => JSON.parse(JSON.stringify(v));
const {
  editorialSendDecision,
  canSendEditorialNotification,
  isEditorialAccountMuted,
  isEditorialMasterEnabled,
  EDITORIAL_DAILY_NETWORK_CAP,
  COSMIC_EDITORIAL_DAILY_CAP,
} = mod;

const baseInput = {
  accountId: 'editorial-1',
  editorialSentToday: 0,
  cosmicSentToday: 0,
};

test('caps are the contract values: two network-wide, one cosmic', () => {
  assert.equal(EDITORIAL_DAILY_NETWORK_CAP, 2);
  assert.equal(COSMIC_EDITORIAL_DAILY_CAP, 1);
});

test('a default member with no stored prefs receives editorial notifications', () => {
  for (const prefs of [undefined, null, {}, { editorialAccounts: {} }]) {
    const decision = editorialSendDecision({ ...baseInput, prefs });
    assert.equal(decision.allowed, true);
    assert.equal(decision.reason, 'allowed');
  }
});

test('pauseAll blocks editorial even when every editorial toggle is on', () => {
  const decision = editorialSendDecision({ ...baseInput, prefs: { pauseAll: true } });
  assert.deepEqual(j(decision), { allowed: false, reason: 'pause_all' });
});

test('the master editorial toggle blocks every editorial account', () => {
  const decision = editorialSendDecision({ ...baseInput, prefs: { editorial: false } });
  assert.deepEqual(j(decision), { allowed: false, reason: 'editorial_master_off' });
});

test('a per-account mute blocks only that account', () => {
  const prefs = { editorialAccounts: { 'editorial-1': false } };
  assert.deepEqual(
    j(editorialSendDecision({ ...baseInput, prefs })),
    { allowed: false, reason: 'editorial_account_muted' },
  );
  assert.equal(
    editorialSendDecision({ ...baseInput, prefs, accountId: 'editorial-2' }).allowed,
    true,
  );
  // Only an explicit false mutes; true or malformed entries do not.
  assert.equal(isEditorialAccountMuted({ editorialAccounts: { 'editorial-1': true } }, 'editorial-1'), false);
  assert.equal(isEditorialAccountMuted({ editorialAccounts: 'junk' }, 'editorial-1'), false);
  assert.equal(isEditorialAccountMuted(null, 'editorial-1'), false);
});

test('master toggle coercion: only explicit false disables', () => {
  assert.equal(isEditorialMasterEnabled(undefined), true);
  assert.equal(isEditorialMasterEnabled({}), true);
  assert.equal(isEditorialMasterEnabled({ editorial: 'junk' }), true);
  assert.equal(isEditorialMasterEnabled({ editorial: false }), false);
});

test('the daily network cap blocks at two regardless of preferences', () => {
  for (const sent of [2, 3, 10]) {
    assert.deepEqual(
      j(editorialSendDecision({ ...baseInput, editorialSentToday: sent })),
      { allowed: false, reason: 'editorial_daily_cap' },
    );
  }
  assert.equal(editorialSendDecision({ ...baseInput, editorialSentToday: 1 }).allowed, true);
  // Malformed counts are not evidence of a reached cap.
  assert.equal(editorialSendDecision({ ...baseInput, editorialSentToday: NaN }).allowed, true);
});

test('cosmic requires the member opt-in sign and a matching target sign', () => {
  const cosmic = { ...baseInput, channel: 'cosmic', notificationSign: 'leo' };
  assert.deepEqual(
    j(editorialSendDecision({ ...cosmic, recipientSign: null })),
    { allowed: false, reason: 'cosmic_recipient_sign_missing' },
  );
  assert.deepEqual(
    j(editorialSendDecision({ ...cosmic, recipientSign: 'virgo' })),
    { allowed: false, reason: 'cosmic_sign_mismatch' },
  );
  assert.equal(editorialSendDecision({ ...cosmic, recipientSign: 'Leo' }).allowed, true);
});

test('cosmic is capped at one per day inside the network cap', () => {
  const cosmic = { ...baseInput, channel: 'cosmic', notificationSign: 'leo', recipientSign: 'leo' };
  assert.deepEqual(
    j(editorialSendDecision({ ...cosmic, cosmicSentToday: 1 })),
    { allowed: false, reason: 'cosmic_daily_cap' },
  );
  // A second cosmic also spends the network cap: two editorial sends block everything.
  assert.deepEqual(
    j(editorialSendDecision({ ...cosmic, editorialSentToday: 2, cosmicSentToday: 0 })),
    { allowed: false, reason: 'editorial_daily_cap' },
  );
});

test('a sign-targeted notification is cosmic even without a channel label', () => {
  const decision = editorialSendDecision({
    ...baseInput,
    notificationSign: 'aries',
    recipientSign: 'pisces',
  });
  assert.equal(decision.reason, 'cosmic_sign_mismatch');
});

test('non-sign editorial does not require a recipient sign', () => {
  assert.equal(
    canSendEditorialNotification({ ...baseInput, channel: 'culture', recipientSign: null }),
    true,
  );
});

test('cap and mute checks run before sign checks so reasons stay stable', () => {
  const decision = editorialSendDecision({
    ...baseInput,
    prefs: { editorialAccounts: { 'editorial-1': false } },
    channel: 'cosmic',
    notificationSign: 'leo',
    recipientSign: null,
    editorialSentToday: 0,
  });
  assert.equal(decision.reason, 'editorial_account_muted');
});
