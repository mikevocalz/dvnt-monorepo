// Use the production adapter and exact installed Fishjam SDK. The sole
// boundary replaced is the browser WebSocket, so the SDK emits the real
// pre-auth local-peer snapshot and no provider requests or media happen.
const assert = require("node:assert/strict");
const path = require("node:path");
const { build } = require("esbuild");
const { JSDOM, VirtualConsole } = require("jsdom");
const root = path.resolve(__dirname, "..");

(async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import { createRoot } from 'react-dom/client';
      import { FishjamConference } from './packages/app/lib/lynk/FishjamConference.web';
      const root = createRoot(document.getElementById('root'));
      const state = window.fixture;
      const onMedia = (media) => { state.media = media; };
      const grant = { appId: 'fixture-app', roomId: 'fixture-room', peerId: 'expected-peer', token: 'fake-token' };
      const output = { register() { throw new Error('No audio should start before auth'); } };
      root.render(<FishjamConference grant={grant} authorizedPeerIds="" canPublish hostMuteLocked={false}
        audioOutput={output} refreshGrant={() => { throw new Error('Unexpected refresh'); }} onMedia={onMedia} />);
      state.dispose = () => root.unmount();
    ` },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    nodePaths: (process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean),
  });
  const errors = [], virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => errors.push(error.message));
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://local-fixture.invalid", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole,
  });
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;
  let socket;
  const state = w.fixture = { sent: 0, closed: 0 };
  w.MediaStream = class MediaStream {
    constructor(tracks = []) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getVideoTracks() { return []; }
    getAudioTracks() { return []; }
  };
  Object.defineProperty(w.navigator, "mediaDevices", { value: Object.assign(new w.EventTarget(), {
    enumerateDevices: async () => [],
    getUserMedia: async () => { throw Error("Camera or mic unexpectedly opened before auth"); },
  }) });
  w.WebSocket = class TestSocket extends w.EventTarget {
    static OPEN = 1;
    readyState = 0;
    constructor(url) { super(); assert.match(url, /^wss:\/\/fishjam\.io\/api\/v1\/connect\/fixture-app\//); socket = this; }
    open() { this.readyState = 1; this.dispatchEvent(new w.Event("open")); }
    send() { state.sent++; }
    receive(bytes) { this.dispatchEvent(new w.MessageEvent("message", { data: new w.Uint8Array(bytes).buffer })); }
    close() { this.readyState = 3; state.closed++; }
  };
  const until = async (predicate) => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("The SDK did not reach the expected handshake state: " + JSON.stringify({sent:state.sent,closed:state.closed,media:state.media?.state,error:state.media?.error,errors}));
  };
  try {
    w.eval(bundle.outputFiles[0].text);
    await until(() => socket && state.media);
    socket.open();
    await until(() => state.sent === 1);
    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.deepEqual(errors, []);
    assert.equal(state.closed, 0, "the real SDK's pre-auth placeholder peer must not close the socket");
    assert.equal(state.media.state, "connecting");
    assert.equal(state.media.error, null);
    assert.equal(state.media.cameraActive, false);
    assert.equal(state.media.microphoneActive, false);
    // Fishjam 0.31 wire fixture: authenticated is control field 1;
    // serverMediaEvent is field 6, connected is field 7, endpointId is field 1.
    // Short synthetic strings fit the single-byte protobuf length encoding.
    const frame = (field, payload) => {
      assert.ok(payload.length < 128);
      return [(field << 3) | 2, payload.length, ...payload];
    };
    const connected = (peerId) => frame(6, frame(7, frame(1, Buffer.from(peerId))));
    socket.receive(frame(1, []));
    await until(() => state.sent === 2);
    assert.equal(state.media.state, "connecting", "auth alone has not assigned the peer");
    socket.receive(connected("expected-peer"));
    await until(() => state.media.state === "live");
    assert.equal(state.closed, 0);
    assert.equal(state.media.cameraActive, false, "a join never enables the user's camera");
    socket.receive(connected("different-peer"));
    await until(() => state.media.state === "error");
    assert.equal(state.closed, 1, "an assigned peer that differs from the grant is still rejected");
    assert.match(state.media.error, /did not match/);
    assert.deepEqual(errors, []);
    console.log("PASS real Fishjam 0.31 SDK: pending identity survives, a matching assignment connects, and an incorrect assignment closes; no provider call or devices");
  } finally {
    state.dispose?.();
    w.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
