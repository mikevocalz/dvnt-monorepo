// Use the production adapter and exact Fishjam SDK with fake devices and a
// local signaling fixture. Default mode records the SDK publication boundary
// and exercises cleanup. --wire leaves addTrack real and verifies it emits
// a publish renegotiation on the socket; no hosted service is contacted.
const assert = require("node:assert/strict");
const path = require("node:path");
const { build } = require("esbuild");
const { JSDOM, VirtualConsole } = require("jsdom");
const root = path.resolve(__dirname, "..");

(async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import { createRoot } from 'react-dom/client';
      import { FishjamClient } from '@fishjam-cloud/react-client';
      import { FishjamConference } from './packages/app/lib/lynk/FishjamConference.web';
      const root = createRoot(document.getElementById('root'));
      const state = window.fixture;
      const onMedia = (media) => { state.media = media; };
      if (!state.realWire) {
        FishjamClient.prototype.addTrack = async function(track, meta) {
          state.published.push([track.id, meta.type, meta.paused]); return track.id;
        };
        FishjamClient.prototype.removeTrack = async function(id) { state.withdrawn.push(id); };
      }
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
  const state = w.fixture = { sent: 0, closed: 0, captured: [], published: [], withdrawn: [], frames: [], realWire: process.argv.includes("--wire") };
  w.MediaStream = class MediaStream {
    constructor(tracks = []) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    addTrack(track) { this.tracks.push(track); }
    getVideoTracks() { return this.tracks.filter(t=>t.kind==='video'); }
    getAudioTracks() { return this.tracks.filter(t=>t.kind==='audio'); }
  };
  Object.defineProperty(w.navigator, "mediaDevices", { value: Object.assign(new w.EventTarget(), {
    enumerateDevices: async () => [],
    getUserMedia: async (constraints) => {
      const kind = constraints.video ? "video" : "audio";
      const track = Object.assign(new w.EventTarget(),{kind,id:kind+'-'+(state.captured.length+1),enabled:true,muted:false,readyState:'live',
        getSettings(){return {deviceId:'selected-'+kind}},stop(){this.readyState='ended'}});
      state.captured.push({track,constraints});
      return new w.MediaStream([track]);
    },
  }) });
  w.WebSocket = class TestSocket extends w.EventTarget {
    static OPEN = 1;
    readyState = 0;
    constructor(url) { super(); assert.match(url, /^wss:\/\/fishjam\.io\/api\/v1\/connect\/fixture-app\//); socket = this; }
    open() { this.readyState = 1; this.dispatchEvent(new w.Event("open")); }
    send(bytes) { state.sent++; state.frames.push(Array.from(bytes)); }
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
    assert.equal(state.captured.length, 0, "joining cannot start a device");
    state.media.setCameraEnabled(true);
    state.media.setMicEnabled(true);
    await until(() => state.captured.length === 2);
    if (state.realWire) {
      // Outgoing control field 5 wraps peerMediaEvent; its field 5 is
      // RenegotiateTracks. This is Fishjam's real SDK requesting an SDP exchange.
      await until(() => state.frames.some(bytes => bytes[0] === 42 && bytes[2] === 42));
      assert.equal(state.media.cameraActive, false, "do not show active video without an SDP answer");
      state.media.end();
      await until(() => state.captured.every(e => e.track.readyState === "ended"));
      assert.deepEqual(errors, []);
      console.log("PASS real Fishjam SDK sends a publication renegotiation frame; pending media stays off on leave");
      return;
    }
    await until(() => state.media.cameraActive && state.media.microphoneActive);
    assert.deepEqual(state.published.map(([,type,paused])=>[type,paused]).sort(), [["camera",false],["microphone",false]], "starting both devices after join must publish both tracks");
    state.media.setCameraEnabled(false);
    await until(() => state.withdrawn.length === 1);
    assert.equal(state.captured.find(e=>e.track.kind==="video").track.readyState,"ended");
    assert.equal(state.captured.find(e=>e.track.kind==="audio").track.readyState,"live");
    socket.receive(connected("different-peer"));
    await until(() => state.media.state === "error");
    assert.equal(state.closed, 1, "an assigned peer that differs from the grant is still rejected");
    assert.match(state.media.error, /did not match/);
    await until(()=>state.withdrawn.length===2);
    assert.ok(state.captured.every(e=>e.track.readyState==="ended"));
    assert.deepEqual(errors, []);
    console.log("PASS real Fishjam 0.31 adapter: correct identity, publishing after capture, immediate release and removal; synthetic devices only");
  } finally {
    state.dispose?.();
    w.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });

