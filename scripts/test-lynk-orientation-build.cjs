const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { checkBrowserBundle, checkInstalledPublisher, withOrientationCache } = require('./lynk-orientation-build.cjs');
const root = path.resolve(__dirname, '..');
function execGit(cwd, args) { const r = require('node:child_process').spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) } }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout; }
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lynk-orientation-build-'));
const markers = ['Video orientation normalization needs a 2D canvas', 'Video capture needs a 2D canvas', 'Video element has no current frame'];
const publisherWarning = 'Using MediaStreamTrackProcessor polyfill; performance might suffer.';

test('production guard rejects absent or unpatched SDK and accepts a patched client chunk', () => {
  const dir = temp();
  assert.throws(() => checkBrowserBundle(dir), /No Lynk publisher/);
  fs.writeFileSync(path.join(dir, 'publisher.js'), JSON.stringify(publisherWarning));
  assert.throws(() => checkBrowserBundle(dir), /missing Lynk orientation correction/);
  fs.writeFileSync(path.join(dir, 'publisher.js'), [publisherWarning, ...markers].map(s => JSON.stringify(s)).join(';'));
  assert.equal(checkBrowserBundle(dir).length, 1);
  fs.writeFileSync(path.join(dir, 'stale-duplicate.js'), JSON.stringify(publisherWarning));
  assert.throws(() => checkBrowserBundle(dir), /stale-duplicate/);
});

test('cache binding preserves Next options and changes for a patch-only edit', () => {
  const config = { cache: { type: 'filesystem', version: 'next-original', buildDependencies: { config: ['/next/config.ts'] } } };
  withOrientationCache(config, { hash: 'one', patchFile: '/repo/orientation.patch' });
  assert.equal(config.cache.version, 'next-original|lynk-orientation:one');
  assert.deepEqual(config.cache.buildDependencies.config, ['/next/config.ts']);
  assert.equal(config.cache.buildDependencies.lynkOrientation[0], '/repo/orientation.patch');
  const next = { cache: { type: 'filesystem', version: 'next-original' } };
  withOrientationCache(next, { hash: 'two', patchFile: '/repo/orientation.patch' });
  assert.notEqual(config.cache.version, next.cache.version);
  assert.equal(withOrientationCache({ cache: false }, {}).cache, false);
});

test('installed byte gate checks capture call sites and exact helper against the committed patch', () => {
  const dir = temp(); const pkg = path.join(dir, 'node_modules/@moq/publish');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@moq/publish', version: '0.5.2', main: 'index.js' }));
  fs.writeFileSync(path.join(pkg, 'index.js'), 'import "./encoder-CjcsUSCu.js";');
  fs.writeFileSync(path.join(pkg, 'encoder-CjcsUSCu.js'), 'import "./video-B0t1PcDc.js";');
  const patch = fs.readFileSync(path.join(root, 'pnpm-patches/@moq__publish@0.5.2.patch'), 'utf8');
  for (const file of patch.split(/^diff --git /m).slice(1)) {
    const name = /^\+\+\+ b\/(.+)$/m.exec(file)[1];
    const source = file.split(/^@@ [^\n]+\n/m).slice(1).map(hunk => hunk.split('\n').filter(line => line.startsWith('+') || line.startsWith(' ')).map(line => line.slice(1)).join('\n')).join('\n');
    fs.mkdirSync(path.dirname(path.join(pkg, name)), { recursive: true }); fs.writeFileSync(path.join(pkg, name), source);
  }
  const importer = path.join(dir, 'package.json'); fs.writeFileSync(importer, '{}');
  assert.match(checkInstalledPublisher(root, importer).hash, /^[a-f0-9]{64}$/);
  const sourceFile = path.join(pkg, 'video-B0t1PcDc.js');
  const source = fs.readFileSync(sourceFile, 'utf8');
  fs.writeFileSync(sourceFile, source.replace('createVideoElementProcessor(t)', 'new ReadableStream()'));
  assert.throws(() => checkInstalledPublisher(root, importer), /missing the Lynk orientation patch/);
  fs.writeFileSync(sourceFile, source);
  fs.writeFileSync(path.join(pkg, 'video/normalize-orientation.js'), '// stale helper');
  assert.throws(() => checkInstalledPublisher(root, importer), /missing the Lynk orientation patch/);
});

test('warm webpack cache must not preserve same-version unpatched hoisted dependency', async () => {
  const deps = path.resolve(process.env.LYNK_PROBE_DEPS || root);
  const webpack = require(require.resolve('webpack', { paths: [deps] }));
  const dir = temp(); const pkg = path.join(dir, 'node_modules/orientation-package');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'orientation-package', version: '0.5.2', main: 'index.js' }));
  fs.writeFileSync(path.join(dir, 'entry.js'), 'console.log(require("orientation-package"));');
  const source = path.join(pkg, 'index.js');
  const patchFile = path.join(dir, 'orientation.patch');
  fs.writeFileSync(patchFile, 'patch revision one');
  const build = (hash) => new Promise((resolve, reject) => {
    const config = { mode: 'production', context: dir, entry: './entry.js',
      output: { path: path.join(dir, 'dist'), filename: 'bundle.js' },
      cache: { type: 'filesystem', cacheDirectory: path.join(dir, 'cache') },
      snapshot: { managedPaths: [path.join(dir, 'node_modules')], module: { timestamp: true }, resolve: { timestamp: true } } };
    if (hash) withOrientationCache(config, { hash, patchFile });
    const compiler = webpack(config);
    compiler.run((error, stats) => {
      if (error || stats.hasErrors()) { compiler.close(() => reject(error || new Error(stats.toString()))); return; }
      compiler.close(error => error ? reject(error) : resolve(fs.readFileSync(path.join(dir, 'dist/bundle.js'), 'utf8')));
    });
  });
  fs.writeFileSync(source, 'module.exports="UNPATCHED";');
  assert.match(await build(), /UNPATCHED/);
  fs.writeFileSync(source, 'module.exports="PATCHED";');
  // This counterfactual reproduces the old production configuration's bug.
  assert.match(await build(), /UNPATCHED/, 'baseline should reproduce managed-path cache reuse');
  // The production fix discards that stale cache even when package version and
  // hoisted pathname have not changed.
  assert.match(await build('revision-one'), /PATCHED/);
  fs.writeFileSync(source, 'module.exports="PATCHED_AGAIN";');
  fs.writeFileSync(patchFile, 'patch revision two');
  assert.match(await build('revision-two'), /PATCHED_AGAIN/);
});

const { spawnSync } = require('node:child_process');
const realPublisher = () => fs.realpathSync(path.dirname(require.resolve('@moq/publish', { paths: [path.join(root, 'packages/app')] })));

// A copy of the repo layout the build script expects, with the real guard, the
// real patch and the installed publisher, and tsc/next replaced by recorders.
function buildTree(publisherDir, chunk) {
  const dir = temp();
  for (const rel of ['scripts/lynk-orientation-build.cjs', 'pnpm-patches/@moq__publish@0.5.2.patch']) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(root, rel), path.join(dir, rel));
  }
  fs.mkdirSync(path.join(dir, 'packages/app/node_modules/@moq'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'packages/app/package.json'), '{}');
  fs.symlinkSync(publisherDir, path.join(dir, 'packages/app/node_modules/@moq/publish'), 'dir');
  fs.mkdirSync(path.join(dir, 'apps/web'), { recursive: true });
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'tsc'), '#!/bin/sh\necho "ran: tsc $*"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'next'), `#!/bin/sh\necho "ran: next $*"\nmkdir -p .next/static/chunks\ncat > .next/static/chunks/publisher.js <<'CHUNK'\n${chunk}\nCHUNK\n`, { mode: 0o755 });
  return { dir, bin };
}
function runBuild({ dir, bin }) {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/package.json'), 'utf8'));
  return spawnSync('sh', ['-c', scripts.build], { cwd: path.join(dir, 'apps/web'), encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
}
const patchedChunk = [publisherWarning, ...markers].map(s => JSON.stringify(s)).join(';');

test('the web build checks the installed publisher before compiling and the emitted bundle after', () => {
  const ok = runBuild(buildTree(realPublisher(), patchedChunk));
  assert.equal(ok.status, 0, ok.stderr);
  const steps = ok.stdout.split('\n').filter(line => /^ran: |^\[lynk-orientation\]/.test(line)).map(line => line.replace(/patch [a-f0-9]+/, 'patch').replace(/\d+ emitted/, 'N emitted'));
  assert.deepEqual(steps, [
    '[lynk-orientation] Verified installed publisher, patch',
    'ran: tsc --noEmit',
    'ran: next build --webpack',
    '[lynk-orientation] Verified N emitted publisher chunk(s), patch',
  ]);

  const unpatchedBundle = runBuild(buildTree(realPublisher(), JSON.stringify(publisherWarning)));
  assert.notEqual(unpatchedBundle.status, 0, 'a bundle without the orientation correction fails the build');
  assert.match(unpatchedBundle.stderr, /missing Lynk orientation correction/);

  const stale = temp(); fs.cpSync(realPublisher(), stale, { recursive: true });
  const capture = path.join(stale, 'video-B0t1PcDc.js');
  fs.writeFileSync(capture, fs.readFileSync(capture, 'utf8').replace('createVideoElementProcessor(t)', 'new ReadableStream()'));
  const unpatchedInstall = runBuild(buildTree(stale, patchedChunk));
  assert.notEqual(unpatchedInstall.status, 0, 'an unpatched install fails before anything compiles');
  assert.doesNotMatch(unpatchedInstall.stdout, /^ran: /m, 'neither tsc nor next ran');
});

test('Next loads a webpack cache version bound to the installed publisher patch', async () => {
  const web = path.join(root, 'apps/web');
  const { default: loadConfig } = require(require.resolve('next/dist/server/config', { paths: [web] }));
  const { PHASE_PRODUCTION_BUILD } = require(require.resolve('next/constants', { paths: [web] }));
  const webpack = require(require.resolve('next/dist/compiled/webpack/webpack-lib', { paths: [web] }));
  // Next resolves next.config.ts imports from the app directory, as `next build` does.
  const cwd = process.cwd(); process.chdir(web);
  let config; try { config = await loadConfig(PHASE_PRODUCTION_BUILD, web); } finally { process.chdir(cwd); }
  const result = await config.webpack(
    { cache: { type: 'filesystem', version: 'next-original' }, module: { rules: [] }, resolve: { alias: {}, extensions: ['.js'] }, plugins: [], output: {}, optimization: {}, entry: async () => ({}) },
    { webpack, isServer: false, dev: false, buildId: 'orientation-test', dir: web, config, defaultLoaders: { babel: {} }, nextRuntime: undefined, totalPages: 0 },
  );
  const { hash, patchFile } = checkInstalledPublisher();
  assert.equal(result.cache.version, `next-original|lynk-orientation:${hash}`);
  assert.equal(result.cache.buildDependencies.lynkOrientation[0], patchFile);
});

test('Vercel rebuilds for a patch-only or guard-only commit and skips unrelated ones', () => {
  const { ignoreCommand } = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const repo = temp();
  const git = (...args) => execGit(repo, args);
  git('init', '-q'); git('config', 'user.email', 'fixture@invalid'); git('config', 'user.name', 'fixture');
  const commit = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text); git('add', '-A'); git('commit', '-qm', rel);
    return spawnSync('sh', ['-c', ignoreCommand], { cwd: repo }).status;
  };
  commit('README.md', 'one');
  assert.equal(commit('pnpm-patches/@moq__publish@0.5.2.patch', 'patch two'), 1, 'patch-only change builds');
  assert.equal(commit('scripts/lynk-orientation-build.cjs', 'guard two'), 1, 'guard-only change builds');
  assert.equal(commit('docs/notes.md', 'unrelated'), 0, 'unrelated change is skipped');
});

test('the app resolves the pinned publisher version', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'packages/app/package.json'), 'utf8')).dependencies['@moq/publish'], '0.5.2');
  assert.equal(JSON.parse(fs.readFileSync(path.join(realPublisher(), 'package.json'), 'utf8')).version, '0.5.2');
});
