import { Signal } from '@moq/signals';
import { createFirstJoinRelayRouting } from '../../packages/app/lib/lynk/first-join-relay';
import { createRelayAuthorization } from '../../packages/app/lib/lynk/moq-relay-authorization';

const routes: string[] = [];
const NativeSocket = globalThis.WebSocket;
const nativeStream = (globalThis as any).WebSocketStream;
// Map the app's two exact logical destinations to this fixture only. Neither
// Fishjam nor the DVNT production host can receive any traffic from this test.
function fixtureUrl(input: string | URL) {
  const target = new URL(input);
  const route = target.hostname === 'relay.fishjam.io' && target.pathname === '/fixture' ? 'direct'
    : target.hostname === 'relay.dvntapp.live' && target.pathname === '/moq' ? 'alternate' : null;
  if (!route) throw new Error('Unexpected fixture WebSocket target');
  const url = new URL(`/fixture-${route}`, location.origin);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('jwt', target.searchParams.get('jwt') ?? '');
  routes.push(route);
  return url;
}
globalThis.WebSocket = class FixtureSocket extends NativeSocket {
  constructor(input: string | URL, protocols?: string | string[]) {
    super(fixtureUrl(input), protocols);
  }
};
if (nativeStream) (globalThis as any).WebSocketStream = function (input: string | URL, options: unknown) {
  return new nativeStream(fixtureUrl(input), options);
};
if (/Chrome\//.test(navigator.userAgent)) {
  const pending = new Promise(() => {});
  Object.defineProperty(globalThis, 'WebTransport', { configurable: true, value: class {
    ready = pending;
    closed = pending;
    close() {}
  } });
}
const palette: Record<string, number[][]> = {
  mac: [[217, 35, 23], [212, 79, 40], [180, 40, 12]],
  iphone: [[20, 188, 65], [35, 171, 95], [11, 150, 79]],
  guest: [[15, 45, 216], [46, 89, 199], [35, 47, 155]],
};
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until<T>(predicate: () => T | undefined | false, description: string) {
  const end = performance.now() + 8_000;
  for (; performance.now() < end; await delay(20)) {
    const found = predicate();
    if (found) return found;
  }
  throw new Error(`Fixture timeout: ${description}`);
}
const frame = (peer: string, number: number) => {
  const el = document.createElement('canvas'); el.width = 12; el.height = 12;
  const ctx = el.getContext('2d')!;
  ctx.fillStyle = `rgb(${palette[peer][number].join(',')})`;
  ctx.fillRect(0, 0, 12, 12);
  return JSON.stringify({ peer, number, data: el.toDataURL('image/png') });
};
async function pixels(data: string) {
  const im = new Image();
  await new Promise<void>((resolve, reject) => { im.onload = () => resolve(); im.onerror = reject; im.src = data; });
  const el = document.createElement('canvas'); el.width = 12; el.height = 12;
  const ctx = el.getContext('2d')!; ctx.drawImage(im, 0, 0);
  return Array.from(ctx.getImageData(6, 6, 1, 1).data).slice(0, 3);
}
const fixture = {
  ready: false,
  routes: () => [...routes],
  async join(peer: string, jwt: string, expiresAt: string) {
    if (!palette[peer]) throw new Error('Synthetic peers only');
    // Load the SDK only after installing the in-page socket guard. Its
    // WebSocket transport snapshots the constructor on module initialization.
    const Moq = await import('@moq/net');
    const url = new Signal<URL | undefined>(undefined);
    const conn = new Moq.Connection({ url, delay: { timeout: 0 } });
    const a = createRelayAuthorization({ status: conn.status, error: conn.error, setUrl: url.set.bind(url) });
    const router = createFirstJoinRelayRouting({ enabled: true, status: conn.status, terminalError: conn.error,
      browser: { userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, hasWebTransport: typeof globalThis.WebTransport !== 'undefined' },
      authorize: a.authorize });
    const relayUrl = new URL('https://relay.fishjam.io/fixture'); relayUrl.searchParams.set('jwt', jwt);
    router.authorize({ fishjamId: 'fixture', relayUrl: relayUrl.href, expiresAt, peerId: peer }, `fixture/${peer}`);
    await until(() => conn.status.peek() === 'connected', peer);
    const origin = await until(() => conn.origin.peek(), 'relay origin');
    const broadcast = origin.createBroadcast(Moq.Path.from('lynk/fixture', peer));
    const track = broadcast.createTrack('fixture-canvas'); broadcast.announce();
    Object.assign(fixture, {
      ready: true,
      record: () => router.close(),
      async play() { for (let n = 0; n < 3; n++) { track.writeString(frame(peer, n)); await delay(90); } },
      async watch(sender: string) {
        const request = origin.request(Moq.Path.from('lynk/fixture', sender), { announced: true });
        const remote = await until(() => request.active.peek(), `${sender} announcement`);
        const sub = remote.track('fixture-canvas').subscribe().ordered();
        const read = async () => {
          const output: number[] = [];
          try {
            while (output.length < 3) {
              const incoming = JSON.parse(await sub.readString());
              if (incoming.peer !== sender || output.includes(incoming.number) ||
                  JSON.stringify(await pixels(incoming.data)) !== JSON.stringify(palette[sender][incoming.number])) {
                throw new Error('Received unexpected synthetic pixels');
              }
              output.push(incoming.number);
            }
            return output;
          } finally { sub.close(); request.close(); }
        };
        // Allow the runner to start all six subscribers before sending any frames.
        reads.set(sender, read());
      },
      close() { router.close(); a.close(); conn.close(); },
    });
    return routes;
  },
  result: (peer: string) => reads.get(peer),
};
const reads = new Map<string, Promise<number[]>>();
Object.assign(globalThis, { fixture });
