import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { WebSocket, WebSocketServer } from 'ws';

// Isolated synthetic fixture. Never serves a DVNT account or relays to a provider.
const key = process.env.LYNK_PROBE_KEY;
if (!key || !/^[a-zA-Z0-9_-]{32,128}$/.test(key)) throw new Error('Synthetic probe key required');
const hosted = process.env.RENDER_EXTERNAL_URL;
const allowed = hosted ? new URL(hosted).origin : null;
if (allowed && !allowed.startsWith('https://')) throw new Error('Hosted fixture requires TLS');
const host = hosted ? '0.0.0.0' : '127.0.0.1';
const html = '<!doctype html><html><head><meta charset="utf-8"><title>Synthetic video fixture</title></head><body><script src="/client.js"></script></body></html>';
const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL('./client.ts', import.meta.url))],
  bundle: true, minify: true, write: false, format: 'iife', platform: 'browser', target: 'es2023' });
const bundle = outputFiles[0].contents;
const peers = new Set(['mac', 'iphone', 'guest']);
const same = (a, b) => {
  const x = Buffer.from(a ?? ''), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const signature = value => createHmac('sha256', key).update(value).digest('base64url');
const used = new Set();
const granted = new Set();
const held = new Set();
const relay = spawn(fileURLToPath(new URL('./.probe-tools/moq-relay', import.meta.url)),
  ['--listen', '127.0.0.1:9497', '--listen-tls-generate', 'localhost', '--web-http-listen', '127.0.0.1:9487',
    '--auth-public', 'lynk/**'], { stdio: 'ignore' });
let relayFailed = false;
relay.on('error', () => { relayFailed = true; });
relay.on('exit', () => { relayFailed = true; });
for (let i = 0; ; i++) {
  if (relayFailed || i >= 100) throw new Error('Synthetic loopback relay did not start');
  try { await fetch('http://127.0.0.1:9487/', { signal: AbortSignal.timeout(500) }); break; }
  catch { await delay(30); }
}
const sockets = new WebSocketServer({ noServer: true, maxPayload: 24576,
  perMessageDeflate: false, handleProtocols: offered => offered.has('qmux-01') ? 'qmux-01' : false });
let base;
function respond(res, status, body = '', contentType = 'text/plain') {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; script-src 'self'; img-src data:; connect-src 'self' ${base.replace(/^http/, 'ws')}; frame-ancestors 'none'`,
    'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' });
  res.end(body);
}
const server = createServer((req, res) => {
  const address = new URL(req.url, base);
  if (req.method === 'GET' && address.pathname === '/health') return respond(res, 200, 'synthetic fixture only');
  if (!same(req.headers.authorization, `Bearer ${key}`)) return respond(res, 404);
  if (req.method === 'GET' && address.pathname === '/') return respond(res, 200, html, 'text/html; charset=utf-8');
  if (req.method === 'GET' && address.pathname === '/client.js') return respond(res, 200, bundle, 'text/javascript');
  if (req.method !== 'POST' || address.pathname !== '/fixture-admission') return respond(res, 404);
  const peer = address.searchParams.get('peer');
  if (!peers.has(peer) || granted.has(peer)) return respond(res, 403);
  const expires = Date.now() + 90_000;
  const payload = `${peer}.${expires}`;
  const jwt = `${payload}.${signature(payload)}`;
  granted.add(peer);
  respond(res, 200, JSON.stringify({ jwt, expiresAt: new Date(expires).toISOString() }), 'application/json');
});
const deny = socket => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n');
server.on('upgrade', (req, socket, head) => {
  const addr = new URL(req.url, base);
  const direct = addr.pathname === '/fixture-direct';
  const jwt = addr.searchParams.get('jwt');
  const [peer, expiry, mac, trailing] = jwt?.split('.') ?? [];
  if (process.env.LYNK_DEBUG_PROBE === '1') console.error('fixture upgrade', { direct, peer, origin: req.headers.origin === base, qmux: req.headers['sec-websocket-protocol']?.includes('qmux-01') });
  if (req.headers.origin !== base || (!direct && addr.pathname !== '/fixture-alternate') || trailing ||
      !peers.has(peer) || !granted.has(peer) || !/^\d{13}$/.test(expiry) || Number(expiry) <= Date.now() ||
      !same(mac, signature(`${peer}.${expiry}`)) || sockets.clients.size >= 3 || used.has(peer)) return deny(socket);
  if (peer === 'mac' && direct) {
    // Intentionally never complete this synthetic first-join handshake.
    if (held.size >= 2) return deny(socket);
    held.add(socket);
    socket.on('error', () => {});
    const timer = setTimeout(() => socket.destroy(), 6000).unref();
    socket.on('close', () => { clearTimeout(timer); held.delete(socket); });
    return;
  }
  if ((peer === 'guest') !== direct || !String(req.headers['sec-websocket-protocol']).split(/\s*,\s*/).includes('qmux-01')) return deny(socket);
  used.add(peer);
  sockets.handleUpgrade(req, socket, head, ws => {
    const upstream = new WebSocket('ws://127.0.0.1:9487/', 'qmux-01', { handshakeTimeout: 2000, maxPayload: 24576 });
    let inbound = 0, outbound = 0, finished = false;
    const pending = [];
    const timer = setTimeout(stop, 75_000).unref();
    function stop() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ws.terminate(); upstream.terminate();
    }
    const write = (target, data) => {
      if (target.readyState !== WebSocket.OPEN || target.bufferedAmount > 65536) return stop();
      target.send(data, { binary: true }, e => { if (e) stop(); });
    };
    ws.on('message', (data, binary) => {
      inbound += data.length;
      if (!binary || inbound > 262144) return stop();
      if (upstream.readyState === WebSocket.CONNECTING) {
        if (pending.length >= 16 || inbound > 65536) return stop();
        pending.push(data); return;
      }
      write(upstream, data);
    });
    upstream.on('open', () => { if (upstream.protocol !== 'qmux-01') return stop(); for (const data of pending.splice(0)) write(upstream, data); });
    upstream.on('message', (data, binary) => {
      outbound += data.length;
      if (!binary || outbound > 262144) return stop();
      write(ws, data);
    });
    ws.on('close', stop).on('error', stop);
    upstream.on('close', stop).on('error', stop);
  });
});
server.listen(Number(process.env.PORT ?? 0), host, () => {
  base = allowed || `http://127.0.0.1:${server.address().port}`;
  process.stdout.write(`Synthetic fixture listening: ${base}\n`);
});
function close() {
  for (const w of sockets.clients) w.terminate();
  for (const w of held) w.destroy();
  sockets.close();
  server.close();
  relay.kill();
}
process.once('SIGTERM', close);
process.once('SIGINT', close);
