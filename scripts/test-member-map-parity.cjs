const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const REFERENCE = 'scripts/fixtures/port-parity/original-routes.json';
const cli = root => spawnSync(process.execPath,
  [resolve(__dirname, 'verify-port-parity.mjs'), '--json'],
  // A developer's live checkout must not replace the committed reference here.
  { cwd: root, encoding: 'utf8', env: { ...process.env, DEVIANT_APP_DIR: '' } });

// Exercise the real CLI/extractor/classifier, not a copied approximation.
function parity(native, web = 'export default function Screen() { return null; }') {
  const root = mkdtempSync(join(tmpdir(), 'member-map-parity-'));
  try {
    const dir = join(root, 'packages/app/features/fixture');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'map.tsx'), native);
    writeFileSync(join(dir, 'map.web.tsx'), web);
    // The verifier refuses to run without its reference, so the synthetic tree
    // carries the committed one.
    mkdirSync(join(root, 'scripts/fixtures/port-parity'), { recursive: true });
    copyFileSync(resolve(__dirname, '..', REFERENCE), join(root, REFERENCE));
    // It also reads the web routes unguarded: an absent directory is a crash.
    mkdirSync(join(root, 'apps/web/src/app'), { recursive: true });
    const result = cli(root);
    assert.equal(result.error, undefined);
    assert.equal(result.stderr, '', 'the verifier must report, not crash');
    assert.equal(result.status, 1, 'a tree missing the original screens is a parity failure, not a refusal');
    // The intentionally minimal tree also lacks unrelated required screens.
    // Inspect this fixture's actual hard-failure report, not the process status.
    return JSON.parse(result.stdout).webDataDiffs.find(x => x.webRel === 'fixture/map.web.tsx');
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('Expo image presentation binding needs no matching web hook', () => {
  assert.equal(parity(`import { useImage } from 'expo-image'; const image = useImage(url);`), undefined);
  assert.equal(parity(`import { useImage as useAvatarImage } from "expo-image"; const image = useAvatarImage(url);`), undefined);
});
test('nearby and location settings remain required domain wiring', () => {
  const diff = parity(`import { useImage } from 'expo-image';
    import { useNearbyMembers, useLocationSettings } from './domain';
    useImage(url); useNearbyMembers(true); useLocationSettings();`);
  assert.deepEqual(diff.missDomain.sort(), ['useLocationSettings', 'useNearbyMembers']);
});
test('first-party useImage is not exempt, including beside aliased Expo binding', () => {
  for (const prefix of ['', `import { useImage as useAvatarImage } from 'expo-image'; useAvatarImage(url);`]) {
    const diff = parity(`${prefix} import { useImage } from './domain'; useImage();`);
    assert.deepEqual(diff.missDomain, ['useImage']);
  }
});

test('type-only Event import carries no runtime hook wiring; value imports still do', () => {
  assert.equal(parity(`import type { Event } from '@dvnt/app/lib/hooks/use-events'; const events: Event[] = [];`), undefined);
  const diff = parity(`import { useEvents } from '@dvnt/app/lib/hooks/use-events'; useEvents();`);
  assert.ok(diff.missHooks.includes('use-events'));
  assert.ok(diff.missDomain.includes('useEvents'));
});

test('a tree with no reference is refused, never reported as passing', () => {
  const root = mkdtempSync(join(tmpdir(), 'member-map-parity-'));
  try {
    mkdirSync(join(root, 'packages/app/features/fixture'), { recursive: true });
    const result = cli(root);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /no reference/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
