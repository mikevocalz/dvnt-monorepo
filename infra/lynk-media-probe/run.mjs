import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as pause } from 'node:timers/promises';

const external = process.env.LYNK_PROBE_TEST_ORIGIN;
if (external && (!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(external) || !process.env.LYNK_PROBE_KEY)) {
  throw new Error('An exact authorized synthetic fixture host and test key are required');
}
const key = process.env.LYNK_PROBE_KEY ?? randomBytes(32).toString('base64url');
const require = createRequire(import.meta.url);
const path = require.resolve('playwright', { paths: [process.env.LYNK_PLAYWRIGHT_DEPS ?? process.cwd()] });
const { chromium, webkit } = require(path);
const requireWebKit = process.env.LYNK_CHROMIUM_ONLY !== '1';
const killTimeout = setTimeout(() => process.exit(2), 45_000).unref();
const bounded = (promise, ms, label) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label)), ms); })])
    .finally(() => clearTimeout(timer));
};
const child = external ? null : spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))],
  { env: { ...process.env, LYNK_PROBE_KEY: key, PORT: '0', RENDER_EXTERNAL_URL: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
const clients = [];
const pageErrors = [];
try {
  const base = external ?? String(await bounded(once(createInterface({ input: child.stdout }), 'line'), 10_000, 'Fixture startup failed'))
    .replace('Synthetic fixture listening: ', '');
  assert.ok(base === external || /^http:\/\/127\.0\.0\.1:\d+$/.test(base));
  const check = await fetch(`${base}/health`, { redirect: 'error' });
  assert.equal(await check.text(), 'synthetic fixture only');
  assert.equal((await fetch(`${base}/`, { redirect: 'error' })).status, 404);
  const refused = await fetch(`${base}/fixture-admission?peer=mac`, { method: 'POST', redirect: 'error' });
  assert.equal(refused.status, 404);

  const desktop = await chromium.launch({ headless: true }); clients.push(desktop);
  const mobile = requireWebKit ? await webkit.launch({ headless: true }) : desktop;
  if (mobile !== desktop) clients.push(mobile);
  const mobileUserAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
  const peers = await Promise.all([['mac', desktop, null], ['iphone', mobile, mobileUserAgent], ['guest', desktop, null]].map(async ([peer, browser, ua]) => {
    const ticket = await fetch(`${base}/fixture-admission?peer=${peer}`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    assert.equal(ticket.status, 200, `${peer} synthetic admission`);
    const { jwt, expiresAt } = await ticket.json();
    const ctx = await browser.newContext(ua ? { userAgent: ua, hasTouch: true } : {});
    await ctx.route('**/*', route => new URL(route.request().url()).origin === base
      ? route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${key}` } }) : route.abort());
    const wsOrigin = base.replace(/^http/, 'ws');
    await ctx.routeWebSocket('**/*', wire => {
      if (new URL(wire.url()).origin !== wsOrigin) {
        pageErrors.push('Blocked an out-of-fixture socket before opening it');
        return wire.close({ code: 1008 });
      }
      wire.connectToServer();
    });
    const page = await ctx.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    if (process.env.LYNK_DEBUG_PROBE === '1') page.on('console', message => console.error(peer, message.type(), message.text().replace(/jwt=[^\s\"']+/g, 'jwt=[fixture]')));
    await page.goto(base, { waitUntil: 'load' });
    const before = Date.now();
    let routes;
    try { routes = await page.evaluate(args => window.fixture.join(...args), [peer, jwt, expiresAt]); }
    catch (error) { if (process.env.LYNK_DEBUG_PROBE === '1') console.error(peer, await page.evaluate(() => window.fixture.routes())); throw error; }
    return { page, peer, routes, elapsed: Date.now() - before };
  }));
  const map = Object.fromEntries(peers.map(p => [p.peer, p.routes]));
  assert.deepEqual(map, { mac: ['direct', 'alternate'], iphone: ['alternate'], guest: ['direct'] });
  assert.ok(peers[0].elapsed >= 2400, 'healthy peers do not trigger an early switch');
  await Promise.all(peers.flatMap(({ page, peer }) => peers.filter(p => p.peer !== peer).map(({ peer: sender }) =>
    page.evaluate(from => window.fixture.watch(from), sender))));
  await pause(400);
  const send = Promise.all(peers.map(({ page }) => page.evaluate(() => window.fixture.play())));
  const directions = await bounded(Promise.all(peers.flatMap(({ page, peer }) => peers.filter(p => p.peer !== peer).map(async ({ peer: sender }) => {
    const received = await page.evaluate(from => window.fixture.result(from), sender);
    assert.deepEqual(received, [0, 1, 2]);
    return `${sender} → ${peer}`;
  }))), 12_000, 'Some browser directions never decoded three changing frames');
  await send;
  assert.deepEqual(pageErrors, []);
  console.log(JSON.stringify({ browsers: requireWebKit ? ['Chromium', 'WebKit with iPhone user agent'] : ['Chromium', 'Chromium simulating iPhone user agent'],
    routes: map, directions, framesPerDirection: 3, fixture: 'synthetic canvas pixels; no camera, provider, or DVNT account' }));
  await Promise.all(peers.map(({ page }) => page.evaluate(() => window.fixture.close())));
} finally {
  await Promise.all(clients.map(browser => browser.close()));
  child?.kill();
  clearTimeout(killTimeout);
}
