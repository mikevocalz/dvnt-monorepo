// Production WebRTC adapter, three isolated DOM windows. Only the Fishjam
// boundary and synthetic devices are doubled. No provider call, live
// network, credentials, camera, microphone or room is created by this check.
const assert = require("node:assert/strict");
const path = require("node:path");
const { build } = require("esbuild");
const { JSDOM } = require("jsdom");
const root = path.resolve(__dirname, "..");

(async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {FishjamConference} from './packages/app/lib/lynk/FishjamConference.web';
      const f=window.fixture; const r=createRoot(document.getElementById('root'));
      const onMedia = media => f.media = media;
      const refreshGrant = () => ++f.refreshes;
      const audioOutput = {register(element, callback){ f.registered.add(element);callback(true);return ()=>f.registered.delete(element); }};
      f.render=()=>r.render(<React.StrictMode><FishjamConference {...f.props} audioOutput={audioOutput} refreshGrant={refreshGrant} onMedia={onMedia}/></React.StrictMode>);
      f.dispose=()=>r.unmount();f.render();` },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    nodePaths: (process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean),
    plugins: [{ name: "isolated-fishjam", setup(b) {
      b.onResolve({ filter: /^@fishjam-cloud\/react-client$/ }, () => ({ path: "provider", namespace: "double" }));
      b.onLoad({ filter: /.*/, namespace: "double" }, () => ({ loader: "js", resolveDir: root, contents: `
        import {useSyncExternalStore} from 'react';
        const f=window.fixture;
        function state(){return useSyncExternalStore(f.subscribe,f.read,f.read);}
        export const FishjamProvider=props=>{ f.provider={id:props.fishjamId,reconnect:props.reconnect,persist:props.persistLastDevice};return props.children; };
        export const useConnection=()=>{const {peerStatus,reconnectionStatus}=state();return {peerStatus,reconnectionStatus,joinRoom:f.join,leaveRoom:f.leave};};
        export const usePeers=()=>{const {localPeer,remotePeers}=state();return {localPeer,remotePeers:[...remotePeers]};};
        export const useCamera=()=>{const {cameraStream}=state();return {cameraStream,isCameraOn:!!cameraStream,startCamera:f.startCamera,stopCamera:f.stopCamera};};
        export const useMicrophone=()=>{const {microphoneStream}=state();return {microphoneStream,isMicrophoneOn:!!microphoneStream,startMicrophone:f.startMicrophone,stopMicrophone:f.stopMicrophone};};` }));
    } }],
  });
  async function until(test, message) {
    for (let i = 0; i < 150; i++) { if (test()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw Error(message);
  }
  const ids = ["host-peer", "guest-one-peer", "guest-two-peer"];
  function client(id) {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "https://fixture.invalid", runScripts: "outside-only", pretendToBeVisual: true });
    const w = dom.window, listeners = new Set(), errors = [];
    let latest = { peerStatus: "idle", reconnectionStatus: "idle", localPeer: null, remotePeers: [], cameraStream: null, microphoneStream: null };
    const classify = (list, kind) => list.filter(t => t.kind === kind);
    w.MediaStream = class {
      constructor(tracks) { this.tracks = tracks; }
      getVideoTracks() { return classify(this.tracks, "video"); }
      getAudioTracks() { return classify(this.tracks, "audio"); }
    };
    w.HTMLMediaElement.prototype.play = () => Promise.resolve();
    w.HTMLMediaElement.prototype.pause = () => {};
    let next = 0;
    const track = (kind, source = id) => {
      const t = new w.EventTarget();
      Object.assign(t, { id: source + "-" + kind + "-" + ++next, source, kind, readyState: "live", muted: false });
      t.stop = () => { t.readyState = "ended"; t.dispatchEvent(new w.Event("ended")); };
      return t;
    };
    const f = w.fixture = {
      props: { grant: { appId: "fixture-app", roomId: "same-conference", peerId: id, token: "fixture-" + id },
        canPublish: true, hostMuteLocked: false, authorizedPeerIds: ids.filter(p => p !== id).join("\n"), cameraDeviceId: "fixture-camera" },
      joinCalls: [], captureCalls: [], registered: new Set(), refreshes: 0, errors, dom, track,
      read: () => latest,
      update(delta) {
        if (Object.entries(delta).every(([key, value]) => latest[key] === value)) return;
        latest = { ...latest, ...delta }; for (const callback of listeners) callback();
      },
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      join({ peerToken }) {
        f.joinCalls.push(peerToken);
        f.update({ peerStatus: "connected", localPeer: { id: f.props.grant.peerId } });
        return Promise.resolve();
      },
      leave() { f.update({ peerStatus: "idle", localPeer: null }); },
      startCamera(device) {
        f.captureCalls.push(["camera", device]);
        const t = track("video"); f.lastCamera = t;
        if (f.deferCamera) return new Promise(resolve => { f.finishCamera = () => { f.update({ cameraStream: new w.MediaStream([t]) }); resolve([t, null]); }; });
        f.update({ cameraStream: new w.MediaStream([t]) });
        return Promise.resolve([t, null]);
      },
      stopCamera() { latest.cameraStream?.getVideoTracks()[0]?.stop(); f.update({ cameraStream: null }); },
      startMicrophone(device) {
        f.captureCalls.push(["mic", device]);
        const t = track("audio"); f.lastMic = t;
        f.update({ microphoneStream: new w.MediaStream([t]) });
        return Promise.resolve([t, null]);
      },
      stopMicrophone() { latest.microphoneStream?.getAudioTracks()[0]?.stop(); f.update({ microphoneStream: null }); },
    };
    w.addEventListener("error", e => errors.push(e.message));
    w.eval(bundle.outputFiles[0].text);
    return f;
  }
  const clients = ids.map(client);
  try {
    for (let i = 0; i < clients.length; i++) {
      const f = clients[i];
      await until(() => f.media?.state === "live", "never joined conference");
      assert.deepEqual(f.joinCalls, ["fixture-" + ids[i]], "StrictMode must not join twice");
      assert.deepEqual(f.captureCalls, [], "no media capture before user intent");
      assert.equal(f.provider.persist, false);
      assert.equal(f.provider.reconnect.maxAttempts, 2);
      const buildPeer = peerId => ({ id: peerId, metadata: { peer: { userId: "never use self-reported ownership" } },
        cameraTrack: { track: f.track("video", peerId) }, microphoneTrack: { track: f.track("audio", peerId) } });
      f.update({ remotePeers: [...ids.map(buildPeer), buildPeer("stranger")] });
      await until(() => f.media.remote.size === 2 && f.registered.size === 2, "two admitted peers should reach the receiver");
      assert.equal(f.media.remote.has("stranger"), false);
      for (const [peerId, entry] of f.media.remote) {
        assert.notEqual(peerId, ids[i]);
        assert.equal(entry.video.getVideoTracks()[0].source, peerId);
        assert.equal(entry.video.getAudioTracks().length, 0, "the video tile must not replay audio");
        assert.equal(entry.audio.getAudioTracks()[0].source, peerId);
      }
      const stream = f.media.remote;
      f.render(); await new Promise(r => setTimeout(r, 20));
      assert.equal(f.media.remote, stream, "unrelated rerender must preserve streams");
    }
    const host = clients[0];
    host.deferCamera = true;
    host.media.setCameraEnabled(true);
    await until(() => !!host.finishCamera, "pending camera not requested");
    assert.deepEqual(host.captureCalls[0], ["camera", "fixture-camera"]);
    host.media.setCameraEnabled(false);
    host.finishCamera();
    await until(() => host.lastCamera.readyState === "ended" && !host.media.localStream, "late camera survived explicit OFF");
    const guest = clients[1];
    guest.media.setMicEnabled(true);
    await until(() => !!guest.media.localAudioStream, "explicit microphone did not start");
    guest.props.hostMuteLocked = true; guest.render();
    await until(() => !guest.media.localAudioStream && guest.lastMic.readyState === "ended", "host mute did not release the microphone");
    guest.props.authorizedPeerIds = ids[0]; guest.render();
    await until(() => guest.media.remote.size === 1 && guest.registered.size === 1, "removed peer media still playing");
    guest.media.retryMedia();
    await until(() => guest.refreshes === 1, "rejoin must request a fresh admitted backend grant");
    assert.equal(guest.joinCalls.length, 1, "old provider token must not be reissued locally");
    host.media.end();
    await until(() => host.media.state === "ended" && host.media.remote.size === 0 && !host.registered.size, "leave did not stop tracks and playback");
    for (const f of clients) assert.deepEqual(f.errors, []);
    console.log("PASS Fishjam web: three peers / six authorized source→viewer pairs, no duplicate audio, explicit capture, late permission cleanup, moderator mute, fresh-grant retry and leave. Provider and devices simulated; no live call.");
  } finally {
    for (const f of clients) { f.dispose(); f.dom.window.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
