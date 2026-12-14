// Both Lynk clients open Fishjam signalling at the DVNT ingress when
// EXPO_PUBLIC_LYNK_RTC_ORIGIN is set, and the peer token from video_join_room
// travels inside the socket, never in its URL.
//
// Web: the production FishjamConference.web bundle with the real Fishjam
// React 0.31 SDK, built with the env value inlined the way Next inlines it.
// App: the native provider's resolver fed through the URL helpers and
// FishjamClient of the exact packages @fishjam-cloud/react-native-client 0.29.0
// wraps (react-client 0.29.0 `utils/fishjamUrl.js`, ts-client 0.29.0).
// A fake WebSocket records the URL and the first frame. No network.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build } = require("esbuild");
const { JSDOM, VirtualConsole } = require("jsdom");

const root = path.resolve(__dirname, "..");
const INGRESS = "https://ingress.fixture.invalid";
const APP = "fixture-app";
const TOKEN = "peer-token-from-video-join-room";
const SOCKET = `wss://ingress.fixture.invalid/api/v1/connect/${APP}/socket/peer/websocket`;
const nodePaths = (process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean);

// Resolve a package directory from a given importer, bypassing `exports`
// (react-client does not export its URL helpers, but the provider calls them).
function packageDir(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return fs.realpathSync(candidate);
    if (path.dirname(dir) === dir) throw new Error(`${name} not found from ${from}`);
  }
}

const tokenInFrame = (bytes) => Buffer.from(bytes).includes(Buffer.from(TOKEN));

async function web() {
  const bundle = await build({
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import { createRoot } from 'react-dom/client';
      import { FishjamConference } from './packages/app/lib/lynk/FishjamConference.web';
      const grant = { appId: '${APP}', roomId: 'fixture-room', peerId: 'expected-peer', token: '${TOKEN}' };
      const output = { register() {} };
      createRoot(document.getElementById('root')).render(<FishjamConference grant={grant} authorizedPeerIds="" canPublish
        hostMuteLocked={false} audioOutput={output} refreshGrant={() => {}} onMedia={() => {}} />);
    ` },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    define: { "process.env.EXPO_PUBLIC_LYNK_RTC_ORIGIN": JSON.stringify(INGRESS) },
    nodePaths,
  });
  const virtualConsole = new VirtualConsole();
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://dvntapp.live", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole,
  });
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;
  w.MediaStream = class { getTracks() { return []; } addTrack() {} getVideoTracks() { return []; } getAudioTracks() { return []; } };
  Object.defineProperty(w.navigator, "mediaDevices", { value: Object.assign(new w.EventTarget(), { enumerateDevices: async () => [] }) });
  const seen = { urls: [], frames: [] };
  w.WebSocket = class extends w.EventTarget {
    static OPEN = 1;
    readyState = 0;
    constructor(url) { super(); seen.urls.push(url); seen.socket = this; }
    send(bytes) { seen.frames.push(Array.from(bytes)); }
    close() { this.readyState = 3; }
  };
  try {
    w.eval(bundle.outputFiles[0].text);
    for (let i = 0; i < 100 && !seen.socket; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(seen.urls, [SOCKET], "the web room opens one socket, at the ingress");
    seen.socket.readyState = 1;
    seen.socket.dispatchEvent(new w.Event("open"));
    for (let i = 0; i < 100 && seen.frames.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(tokenInFrame(seen.frames[0]), "the first frame is the auth request carrying the granted token");
    assert.ok(!seen.urls[0].includes(TOKEN));
  } finally {
    w.close();
  }
  console.log("PASS web: Fishjam React 0.31 connects to " + SOCKET + " and sends the grant inside the socket");
}

async function app() {
  // CI installs react-client 0.29.0 on its own (LYNK_RN_SDK_DEPS); a workspace
  // install resolves it through react-native-client.
  const pinned = JSON.parse(fs.readFileSync(path.join(root, "packages/app/package.json"), "utf8")).dependencies;
  assert.equal(pinned["@fishjam-cloud/react-native-client"], "0.29.0");
  const reactClient = process.env.LYNK_RN_SDK_DEPS
    ? fs.realpathSync(path.join(process.env.LYNK_RN_SDK_DEPS, "@fishjam-cloud/react-client"))
    : packageDir("@fishjam-cloud/react-client", packageDir("@fishjam-cloud/react-native-client", path.join(root, "packages/app")));
  const tsClient = packageDir("@fishjam-cloud/ts-client", reactClient);
  for (const [dir, version] of [[reactClient, "0.29.0"], [tsClient, "0.29.0"]]) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version, version, dir);
  }
  const { resolveFishjamUrl, httpToWebsocketUrl } = await import(path.join(reactClient, "dist/utils/fishjamUrl.js"));
  const { lynkConnectBase } = await import(path.join(root, "packages/app/lib/lynk/rtc-ingress.ts"));
  const seen = { urls: [], frames: [] };
  globalThis.WebSocket = class extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    constructor(url) { super(); seen.urls.push(url); seen.socket = this; }
    send(bytes) { seen.frames.push(Array.from(bytes)); }
    close() { this.readyState = 3; }
  };
  globalThis.MediaStream ??= class { getTracks() { return []; } };
  const { FishjamClient } = await import(path.join(tsClient, "dist/index.mjs"));
  const connectUrl = (ingress) => httpToWebsocketUrl(resolveFishjamUrl(lynkConnectBase(APP, ingress)));

  assert.equal(connectUrl(undefined), `wss://fishjam.io/api/v1/connect/${APP}`, "without an ingress the app keeps fishjam.io");
  const client = new FishjamClient();
  void client.connect({ url: connectUrl(INGRESS), token: TOKEN, peerMetadata: {} }).catch(() => {});
  assert.deepEqual(seen.urls, [SOCKET], "the app opens one socket, at the ingress");
  seen.socket.readyState = 1;
  seen.socket.dispatchEvent(new Event("open"));
  assert.ok(tokenInFrame(seen.frames[0]), "the first frame is the auth request carrying the granted token");
  assert.ok(!seen.urls[0].includes(TOKEN));
  client.disconnect?.();
  console.log("PASS app: react-native-client 0.29 resolution connects to " + SOCKET + " and sends the grant inside the socket");
}

(async () => {
  await web();
  await app();
})().catch((error) => { console.error(error); process.exitCode = 1; });
