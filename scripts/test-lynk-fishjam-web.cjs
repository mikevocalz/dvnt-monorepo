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
      b.onResolve({ filter: /^@dvnt\/fishjam-web-sdk$/ }, () => ({ path: "provider", namespace: "double" }));
      b.onLoad({ filter: /.*/, namespace: "double" }, () => ({ loader: "js", resolveDir: root, contents: `
        import {useSyncExternalStore} from 'react';
        const f=window.fixture;
        function state(){return useSyncExternalStore(f.subscribe,f.read,f.read);}
        export const Variant={VARIANT_LOW:1,VARIANT_MEDIUM:2,VARIANT_HIGH:3};
        export class FishjamClient {
          constructor(options){ this.options=options; }
          addTrack(track,metadata){ return f.publish(track,metadata); }
          removeTrack(id){ return f.withdraw(id); }
        }
        export const FishjamProvider=props=>{ f.provider={id:props.fishjamId,reconnect:props.fishjamClient.options.reconnect,persist:props.persistLastDevice};return props.children; };
        export const useConnection=()=>{const {peerStatus,reconnectionStatus}=state();return {peerStatus,reconnectionStatus,joinRoom:f.join,leaveRoom:f.leave};};
        export const usePeers=()=>{const {localPeer,remotePeers}=state();return {localPeer,remotePeers:[...remotePeers]};};
        // Server-driven voice activity; nobody talks in this fixture.
        export const useVAD=()=>({});` }));
    } }],
  });
  async function until(test, message) {
    for (let i = 0; i < 150; i++) { if (test()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw Error(message);
  }
  const ids = ["host-peer", "guest-one-peer", "guest-two-peer"];
  function client(id, audioOnly = false) {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "https://fixture.invalid", runScripts: "outside-only", pretendToBeVisual: true });
    const w = dom.window, listeners = new Set(), errors = [];
    let latest = { peerStatus: "idle", reconnectionStatus: "idle", localPeer: null, remotePeers: [], cameraStream: null, microphoneStream: null };
    const classify = (list, kind) => list.filter(t => t.kind === kind);
    w.MediaStream = class {
      constructor(tracks) { this.tracks = tracks; }
      getTracks() { return this.tracks; }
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
        canPublish: true, hostMuteLocked: false, authorizedPeerIds: ids.filter(p => p !== id).join("\n"), cameraDeviceId: "fixture-camera", audioOnly },
      joinCalls: [], captureCalls: [], published: [], withdrawn: [], registered: new Set(), refreshes: 0, errors, dom, track,
      read: () => latest,
      update(delta) {
        if (Object.entries(delta).every(([key, value]) => latest[key] === value)) return;
        latest = { ...latest, ...delta }; for (const callback of listeners) callback();
      },
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      join({ peerToken }) {
        f.joinCalls.push(peerToken);
        if (!f.rejectNextJoin) f.update({ peerStatus: "connected", localPeer: { id: f.props.grant.peerId }, reconnectionStatus: "idle" });
        else { f.rejectNextJoin = false; return Promise.reject(Error("fixture signaling failed")); }
        return Promise.resolve();
      },
      leave() { f.update({ peerStatus: "idle", localPeer: null }); },
      publish(t, metadata) {
        if (f.throwPublish) throw new Error("SDK connection closed before publish");
        f.published.push([t, metadata]);
        if (f.deferPublish) return new Promise(resolve => { f.finishPublish = () => resolve(t.id); });
        f.onTrackAvailable?.(t, metadata);
        return Promise.resolve(t.id);
      },
      withdraw(publishedId) {
        f.withdrawn.push(publishedId);
        f.onTrackWithdrawn?.(publishedId);
        return Promise.resolve();
      },
    };
    Object.defineProperty(w.navigator,"mediaDevices",{ value: { getUserMedia(constraints) {
      const kind = constraints.video ? "video" : "audio";
      const selected = constraints.video || constraints.audio;
      const t = track(kind);
      f.captureCalls.push([kind === "video" ? "camera" : "mic", selected.deviceId?.exact]);
      if (kind === "video") f.lastCamera = t; else f.lastMic = t;
      if (kind === "video" && f.deferCamera) return new Promise(resolve => { f.finishCamera = () => resolve(new w.MediaStream([t])); });
      if (kind === "audio" && f.deferMic) return new Promise(resolve => { f.finishMic = () => resolve(new w.MediaStream([t])); });
      return Promise.resolve(new w.MediaStream([t]));
    } } });
    w.addEventListener("error", e => errors.push(e.message));
    if (audioOnly) {
      f.props.canPublish = id === "audio-host";
      f.rejectNextJoin = id === "audio-host";
      const setTimeout = w.setTimeout.bind(w);
      w.setTimeout = (fn, ms, ...args) => setTimeout(fn, ms === 15_000 ? 100 : ms, ...args);
    }
    w.eval(bundle.outputFiles[0].text);
    return f;
  }
  const clients = ids.map(id => client(id));
  const audioIds = ["audio-host", ...Array.from({length:5}, (_,i) => "audio-listener-" + i)];
  const audio = audioIds.map(id => client(id, true));
  try {
    const [speakingHost, ...listeners] = audio;
    await until(() => speakingHost.refreshes === 1, "audio startup failure must request one fresh seat grant");
    assert.equal(speakingHost.captureCalls.length, 0, "never acquire a microphone on join or automatically retry");
    assert.equal(speakingHost.joinCalls.length, 1, "never replay the failed token");
    speakingHost.props.grant = {...speakingHost.props.grant, peerId: "audio-host-new", token: "audio-host-fresh"};
    speakingHost.render();
    await until(() => audio.every(f => f.media?.state === "live"), "all six audio peers must connect in the same room");
    assert.equal(new Set(audio.map(f => f.props.grant.roomId)).size, 1);
    for (const f of audio) f.media.setCameraEnabled(true);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(audio.every(f => !f.media.cameraEnabled && !f.captureCalls.length), "audio room must not start a camera");
    assert.deepEqual(speakingHost.joinCalls, ["fixture-audio-host", "audio-host-fresh"]);

    speakingHost.deferMic = true;
    speakingHost.media.setMicEnabled(true);
    await until(() => !!speakingHost.finishMic, "host mic prompt did not start");
    await until(() => /permission didn’t respond/.test(speakingHost.media.microphoneError), "ignored mic prompt must time out visibly");
    speakingHost.media.retryCapture();
    await until(() => /Finish the browser’s open microphone prompt/.test(speakingHost.media.microphoneError), "retry must explain the browser prompt instead of queuing another capture");
    assert.equal(speakingHost.captureCalls.length, 1, "only one browser prompt can be open");
    speakingHost.finishMic();
    await until(() => speakingHost.lastMic.readyState === "ended", "late permission must not start broadcasting");
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(speakingHost.captureCalls.length, 1, "settlement must not silently open a second request");
    assert.equal(speakingHost.published.length, 0);
    speakingHost.deferMic = false;
    speakingHost.throwPublish = true;
    speakingHost.media.retryCapture();
    await until(() => /couldn’t be sent/.test(speakingHost.media.microphoneError), "a synchronous SDK failure must not crash the room");
    assert.equal(speakingHost.lastMic.readyState, "ended");
    speakingHost.throwPublish = false;
    speakingHost.media.retryCapture();
    await until(() => !!speakingHost.media.localAudioStream, "host could not speak after an explicit mic retry");
    const hostId = speakingHost.props.grant.peerId;
    const hostTrack = speakingHost.lastMic;
    for (const listener of listeners) {
      listener.props.authorizedPeerIds = hostId;
      listener.render();
      listener.update({remotePeers:[{id: hostId, microphoneTrack:{track:hostTrack},
        cameraTrack:{track:listener.track("video",hostId)}}, {id:"outsider",microphoneTrack:{track:listener.track("audio")}}]});
      await until(() => listener.registered.size === 1, "speaker must be routed to each listener");
      assert.deepEqual([...listener.media.remote.keys()],[hostId]);
      assert.equal(listener.media.remote.get(hostId).audio.getAudioTracks()[0],hostTrack);
      assert.equal(listener.media.remote.get(hostId).video,null);
      assert.equal(listener.captureCalls.length,0);
    }
    const leaving = listeners[0];
    leaving.media.end();
    await until(() => !leaving.registered.size && listeners.slice(1).every(f=>f.registered.size===1), "one listener leaving cannot interrupt everyone");
    speakingHost.update({peerStatus:"idle",localPeer:null,reconnectionStatus:"error"});
    await until(() => speakingHost.media.state === "error" && hostTrack.readyState === "ended", "broken signaling must release the mic");
    assert.equal(speakingHost.refreshes,1,"no automatic admission loop, and no extra retry after becoming live");
    assert.ok(audio.every(f => f.errors.length === 0));
    console.log("PASS six audio peers in one simulated provider room: startup recovery, host mic timeout/retry, five listeners, no video, individual departure");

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
    const returning = clients[2];
    const win = returning.dom.window;
    let online = true;
    Object.defineProperty(win.navigator, "onLine", { configurable: true, get: () => online });
    returning.media.setCameraEnabled(true);
    returning.media.setMicEnabled(true);
    await until(() => !!returning.media.localAudioStream && returning.media.cameraActive, "returning guest did not publish");
    const previousMic = returning.lastMic;
    const previousCamera = returning.lastCamera;
    online = false; win.dispatchEvent(new win.Event("offline"));
    returning.update({ peerStatus: "idle", localPeer: null, reconnectionStatus: "reconnecting" });
    await until(() => returning.media.state === "reconnecting" && !returning.media.localAudioStream, "media did not enter reconnecting");
    assert.equal(returning.lastCamera, previousCamera, "camera preview survives a transport reconnect");
    assert.equal(previousMic.readyState, "ended", "offline microphone must stop publishing");
    returning.update({ reconnectionStatus: "error" });
    await until(() => returning.media.state === "error", "exhausted reconnect did not show error");
    online = true; win.dispatchEvent(new win.Event("online"));
    await until(() => returning.refreshes === 1, "browser going online did not request fresh admission");
    win.dispatchEvent(new win.Event("online"));
    assert.equal(returning.refreshes, 1, "repeated browser notifications must not refresh twice");
    assert.equal(returning.joinCalls.length, 1, "do not privately replay the old provider token");
    returning.update({ reconnectionStatus: "idle" });
    returning.props.grant = { ...returning.props.grant, peerId: "returning-guest-new", token: "fresh-returning-guest-token" };
    returning.render();
    await until(() => returning.media.state === "live" && !!returning.media.localAudioStream && returning.media.cameraActive, "fresh grant did not restore intended media");
    assert.deepEqual(returning.joinCalls, ["fixture-" + ids[2], "fresh-returning-guest-token"]);
    assert.equal(returning.lastCamera, previousCamera, "reconnect must not reacquire an already-open camera");
    assert.notEqual(returning.lastMic, previousMic, "reconnect cannot reuse the stopped microphone");
    // The app must not replace the provider's own successful reconnect.
    online = false; win.dispatchEvent(new win.Event("offline"));
    returning.update({ peerStatus: "idle", localPeer: null, reconnectionStatus: "reconnecting" });
    await until(() => returning.media.state === "reconnecting", "provider recovery did not start");
    online = true; win.dispatchEvent(new win.Event("online"));
    returning.update({ peerStatus: "connected", localPeer: { id: returning.props.grant.peerId }, reconnectionStatus: "idle" });
    await until(() => returning.media.state === "live", "SDK did not recover");
    assert.equal(returning.refreshes, 1, "don't replace a successful provider recovery");
    // Browser online may arrive before terminal failure; defer in hidden tabs.
    let hidden = false;
    Object.defineProperty(win.document, "hidden", { configurable: true, get: () => hidden });
    online = false; win.dispatchEvent(new win.Event("offline"));
    returning.update({ peerStatus: "idle", localPeer: null, reconnectionStatus: "reconnecting" });
    await until(() => returning.media.state === "reconnecting", "second outage did not enter SDK reconnect");
    hidden = true;
    online = true; win.dispatchEvent(new win.Event("online"));
    assert.equal(returning.refreshes, 1, "online must let the SDK finish its own retry first");
    returning.update({ reconnectionStatus: "error" });
    await until(() => returning.media.state === "error", "late terminal failure did not surface");
    assert.equal(returning.refreshes, 1, "a hidden tab must never request admission");
    hidden = false; win.document.dispatchEvent(new win.Event("visibilitychange"));
    await until(() => returning.refreshes === 2, "showing the tab did not restore its pending recovery");
    win.dispatchEvent(new win.Event("online"));
    assert.equal(returning.refreshes, 2, "an outage permits exactly one app-initiated attempt");

    const host = clients[0];
    host.deferCamera = true;
    host.media.setCameraEnabled(true);
    await until(() => !!host.finishCamera, "pending camera not requested");
    assert.deepEqual(host.captureCalls[0], ["camera", "fixture-camera"]);
    host.media.setCameraEnabled(false);
    host.finishCamera();
    await until(() => host.lastCamera.readyState === "ended" && !host.media.localStream, "late camera survived explicit OFF");
    const guest = clients[1];
    // Relay this one microphone through the provider double to the actual host
    // playback component, rather than only checking the guest's local badge.
    const routeMic = (track) => host.update({ remotePeers: host.read().remotePeers.map(
      peer => peer.id === ids[1] ? { ...peer, microphoneTrack: track ? { track } : null } : peer,
    ) });
    const hostAudio = () => [...host.registered].filter(audio =>
      !audio.muted && audio.srcObject?.getAudioTracks().some(t => t.source === ids[1] && t.readyState === "live"),
    );
    let routedMic;
    guest.onTrackAvailable = (track, metadata) => {
      if (metadata.type === "microphone") { routedMic = track; routeMic(track); }
    };
    guest.onTrackWithdrawn = id => {
      if (routedMic?.id === id) { routedMic = undefined; routeMic(null); }
    };
    routeMic(null);
    await until(() => hostAudio().length === 0, "host still has the synthetic baseline audio");
    guest.media.setMicEnabled(true);
    await until(() => !!guest.media.localAudioStream, "explicit microphone did not start");
    const firstGuestMic = guest.lastMic;
    await until(() => hostAudio().length === 1 && hostAudio()[0].srcObject.getAudioTracks()[0] === firstGuestMic,
      "host never received guest microphone before mute");
    const otherGuestTrack = host.media.remote.get(ids[2]).audio;
    guest.media.pauseMicForHost();
    assert.equal(firstGuestMic.readyState, "ended", "host mute must stop input before the next render");
    assert.equal(guest.media.micEnabled, true, "moderation must not erase the participant's mic choice");
    guest.props.hostMuteLocked = true; guest.render();
    await until(() => !guest.media.localAudioStream && guest.lastMic.readyState === "ended", "host mute did not release the microphone");
    await until(() => guest.withdrawn.includes(firstGuestMic.id) && hostAudio().length === 0, "the host did not lose the muted microphone");
    assert.equal(host.media.remote.get(ids[2]).audio, otherGuestTrack, "another guest's audio was disrupted");
    assert.equal(guest.media.micEnabled, true, "guest mic intent did not survive the moderation update");
    guest.props.hostMuteLocked = false; guest.render();
    await until(() => !!guest.media.localAudioStream, "release must revive an already-on microphone");
    const resumedGuestMic = guest.lastMic;
    assert.notEqual(resumedGuestMic, firstGuestMic, "release must not reuse a stopped microphone");
    await until(() => hostAudio().length === 1 && hostAudio()[0].srcObject.getAudioTracks()[0] === resumedGuestMic,
      "host did not receive exactly one fresh guest microphone after release");
    // A quick mute plus release can be batched with no locked React render.
    guest.media.pauseMicForHost();
    const stoppedMic = guest.lastMic;
    await until(() => !!guest.media.localAudioStream && guest.lastMic !== stoppedMic &&
      hostAudio().length === 1 && hostAudio()[0].srcObject.getAudioTracks()[0] === guest.lastMic,
      "batched release did not restore the track without a rejoin");
    const finalGuestMic = guest.lastMic;
    guest.media.pauseMicForHost();
    guest.props.hostMuteLocked = true; guest.render();
    await until(() => !guest.media.localAudioStream, "second host mute was not applied");
    guest.media.setMicEnabled(false);
    await until(() => guest.media.micEnabled === false, "the guest could not choose to stay muted");
    guest.props.hostMuteLocked = false; guest.render();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(guest.media.localAudioStream, null, "release ignored the guest's stay-muted choice");
    assert.equal(hostAudio().length, 0, "host received a microphone that the guest chose to keep off");
    host.props.hostMuteLocked = true; host.render();
    await new Promise(r => setTimeout(r, 20));
    host.props.hostMuteLocked = false; host.render();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(host.media.localAudioStream, null, "unmute must not open a previously-off microphone");
    assert.equal(host.captureCalls.some(([kind]) => kind === "mic"), false);
    guest.props.authorizedPeerIds = ids[0]; guest.render();
    await until(() => guest.media.remote.size === 1 && guest.registered.size === 1, "removed peer media still playing");
    guest.media.retryMedia();
    await until(() => guest.refreshes === 1, "rejoin must request a fresh admitted backend grant");
    assert.equal(guest.joinCalls.length, 1, "old provider token must not be reissued locally");
    assert.equal(guest.published.filter(([,m])=>m.type==="microphone").length,3);
    assert.deepEqual(guest.withdrawn,[firstGuestMic.id,resumedGuestMic.id,finalGuestMic.id]);
    host.deferCamera = false;
    host.deferPublish = true;
    host.media.setCameraEnabled(true);
    await until(() => !!host.finishPublish, "camera must start negotiating");
    assert.equal(host.media.cameraActive, false, "local badge must not claim an unpublished track is active");
    assert.ok(host.media.localStream?.getVideoTracks()[0] === host.lastCamera, "self-view must show the camera while publication is pending");
    host.media.setCameraEnabled(false);
    assert.equal(host.lastCamera.readyState,"ended","permission must stop immediately even while publication is pending");
    host.finishPublish();
    await until(() => host.withdrawn.includes(host.lastCamera.id), "late publication was not withdrawn");
    assert.equal(host.media.localStream,null);
    assert.equal(host.published.filter(([,m])=>m.type==="camera").length,1);
    host.media.end();
    await until(() => host.media.state === "ended" && host.media.remote.size === 0 && !host.registered.size, "leave did not stop tracks and playback");
    for (const f of clients) assert.deepEqual(f.errors, []);
    console.log("PASS Fishjam web: three peers / six authorized source→viewer pairs, no duplicate audio, explicit capture, late permission cleanup, host mute/release preserves guest mic choice, fresh-grant retry and leave. Provider and devices simulated; no live call.");
  } finally {
    for (const f of [...clients,...audio]) { f.dispose(); f.dom.window.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

