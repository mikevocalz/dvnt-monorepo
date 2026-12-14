/** Actual production hook + @moq/signals and @moq/publish capture sources.
 * getUserMedia, relay/encoders and the receiving viewer are deterministic adapters.
 * No hardware, browser permission prompt, live room or network request is used.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dependencyPaths = [...(process.env.NODE_PATH || '').split(path.delimiter), process.cwd()].filter(Boolean);
const sdkPaths = [process.env.LYNK_SDK_DEPS, ...dependencyPaths].filter(Boolean);
const resolve = name => require.resolve(name, { paths: name.startsWith('@moq/') ? sdkPaths : dependencyPaths });
(async () => {
  const sdkPath = resolve('@moq/publish');
  const signalsPath = resolve('@moq/signals');
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(sdkPath), 'package.json'), 'utf8')).version, '0.5.2');
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(signalsPath), 'package.json'), 'utf8')).version, '0.2.5');
  // Bundle the shipped SDK unchanged, as the web app does. Some SDK internals
  // use extensionless ESM imports that Node's direct loader cannot resolve.
  const sdk = await require(resolve('esbuild')).build({
    stdin: { contents: `export {Source} from ${JSON.stringify(sdkPath)}; export * as Signals from ${JSON.stringify(signalsPath)};`, loader: 'js', resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'node', format: 'cjs',
  });
  const sdkModule = { exports: {} };
  new Function('require', 'module', 'exports', sdk.outputFiles[0].text)(require, sdkModule, sdkModule.exports);
  const { Signals, Source } = sdkModule.exports;
  const Publish = { Source };
  const React = require(resolve('react'));
  const { createRoot } = require(resolve('react-dom/client'));
  const { JSDOM } = require(resolve('jsdom'));
  const { window } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.invalid/', pretendToBeVisual: true });
  Object.assign(global, { window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const f = global.__webCaptureSdk = {
    Signals, Publish, latest: null, sources: [], connections: [], publications: [], resources: [], tracks: [],
    calls: { audio: 0, video: 0 }, allowed: { audio: false, video: true }, viewerLeaves: 0,
    devicePreferences: {}, deviceList: [{ kind: 'audioinput', deviceId: 'audio-fixture' }, { kind: 'videoinput', deviceId: 'video-fixture' }], constraints: [], tokenVersion: 1, deferAudio: false, resolveAudio: null, deferVideo: false, resolveVideo: null,
  };
  class Track extends EventTarget {
    constructor(kind, deviceId = `${kind}-fixture`) { super(); this.kind = kind; this.deviceId = deviceId; this.readyState = 'live'; this.id = `${kind}-${f.tracks.length}`; f.tracks.push(this); }
    getSettings() { return { deviceId: this.deviceId, sampleRate: 48000 }; }
    stop() { this.readyState = 'ended'; }
  }
  class MediaStream {
    constructor(tracks) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(track => track.kind === 'audio'); }
    getVideoTracks() { return this.tracks.filter(track => track.kind === 'video'); }
  }
  global.MediaStream = MediaStream;
  const mediaDevices = new EventTarget();
  mediaDevices.enumerateDevices = async () => f.deviceList;
  mediaDevices.getUserMedia = async constraints => {
    const kind = constraints.audio ? 'audio' : 'video'; f.calls[kind]++; f.constraints.push(constraints);
    if (kind === 'video' && f.deferVideo) return new Promise(resolve => { f.resolveVideo = resolve; });
    if (kind === 'audio' && f.deferAudio) return new Promise(resolve => { f.resolveAudio = resolve; });
    if (!f.allowed[kind]) { const error = new Error(`${kind === 'audio' ? 'Microphone' : 'Camera'} permission denied`); error.name = 'NotAllowedError'; throw error; }
    return new MediaStream([new Track(kind, constraints[kind]?.deviceId?.exact)]);
  };
  const permission = new EventTarget(); permission.state = 'prompt';
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices, permissions: { query: async () => permission } } });
  const bundle = await require(resolve('esbuild')).build({
    entryPoints: [path.join(__dirname, '../packages/app/lib/lynk/useLynkBroadcast.web.ts')],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
    plugins: [{ name: 'actual-capture-sdk-boundaries', setup(build) {
      build.onResolve({ filter: /^(react|react\/jsx-runtime)$/ }, ({ path: name }) => ({ path: resolve(name), external: true }));
      build.onResolve({ filter: /^(@moq\/(signals|publish|net)|\.\/useMoqToken|\.\/useLynkViewer.web)$/ }, ({ path: name }) => ({ path: name, namespace: 'capture-sdk' }));
      build.onLoad({ filter: /.*/, namespace: 'capture-sdk' }, ({ path: name }) => ({ loader: 'js', contents: name === '@moq/signals' ? `export const {Signal,Computed,Derived}=globalThis.__webCaptureSdk.Signals;` : name === './useMoqToken' ? `
        export const useMoqToken=(room,intent,enabled)=>({token:room&&enabled?{expiresAt:new Date(Date.now()+120000).toISOString(),relayUrl:'https://example.invalid/'+room+'?jwt='+globalThis.__webCaptureSdk.tokenVersion,path:'lynk/'+room+'/self',peerId:'self'}:null,error:null});
      ` : name === './useLynkViewer.web' ? `
        const f=globalThis.__webCaptureSdk;const leave=()=>f.viewerLeaves++;const publishers=[{path:'lynk/room/peer',peerId:'peer'}];
        const viewer={state:'live',transportState:'live',error:null,publishers,viewerCount:1,attachCanvas(){},leave};export const useLynkViewer=()=>viewer;
      ` : name === '@moq/net' ? `
        const f=globalThis.__webCaptureSdk;const{Signal}=f.Signals;
        export class Connection{constructor(props){this.props=props;this.closed=false;this.status=new Signal('connected');this.error=new Signal(undefined);this.origin=new Signal({});this.bandwidth=new Signal({});f.connections.push(this)}close(){this.closed=true}}
        export const Time={Milli:Object.assign(value=>value,{zero:0})};export const Path={from:p=>p};
      ` : `
        const f=globalThis.__webCaptureSdk;const{Signal}=f.Signals;
        function wrapped(Base,kind){return class extends Base{constructor(props){super(props);this.fixtureKind=kind;this.fixtureClosed=false;f.sources.push(this)}close(){this.fixtureClosed=true;super.close()}}}
        export const Source={Camera:wrapped(f.Publish.Source.Camera,'video'),Microphone:wrapped(f.Publish.Source.Microphone,'audio')};
        export class Broadcast{constructor(props){this.props=props;this.closed=false;f.publications.push(this)}close(){this.closed=true}}
        class Capture{constructor(props){this.props=props;this.closed=false;this.out={display:new Signal(undefined)};f.resources.push(this)}close(){this.closed=true}}
        class Encoder{constructor(name,props){this.props=props;this.closed=false;f.resources.push(this)}close(){this.closed=true}}
        export const Video={Capture,Encoder};export const Audio={Capture,Encoder};
      ` }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, module, module.exports);
  const { useLynkBroadcast } = module.exports;
  function Harness({ canPublish = true }) { f.latest = useLynkBroadcast('room', canPublish, f.devicePreferences); return null; }
  let root = createRoot(document.getElementById('root'));
  let unmounted = false;
  const tick = () => new Promise(resolve => setTimeout(resolve, 5));
  const act = fn => React.act(async () => { await fn(); await tick(); });
  const settle = async predicate => { for (let i = 0; i < 50; i++) { if (predicate()) return; await act(tick); } throw new Error('actual SDK fixture did not settle'); };
  const render = canPublish => act(() => root.render(React.createElement(Harness, { canPublish })));
  const latestSource = kind => f.sources.filter(source => source.fixtureKind === kind).at(-1);
  try {
    await render(true);
    await settle(() => f.latest.captureError === 'Microphone permission denied' && f.latest.localStream);
    await act(() => f.latest.goLive());
    assert.equal(f.calls.audio, 1);
    assert.equal(f.calls.video, 1);
    assert.equal(f.latest.microphoneActive, false, 'denied capture is not an active microphone');
    assert.equal(f.latest.error, null);
    assert.equal(f.latest.state, 'live');
    assert.equal(f.latest.coPublishers.length, 1);
    const camera = latestSource('video'), cameraTrack = f.latest.localStream.getVideoTracks()[0];
    const connection = f.connections[0], firstMic = latestSource('audio');
    const publicationsBeforeReconcile = f.publications.length;
    for (let i = 0; i < 3; i++) await act(() => f.latest.setMicEnabled(true));
    assert.equal(f.calls.audio, 1, 'desired-state reconciliation does not restart terminal SDK capture');
    assert.equal(f.publications.length, publicationsBeforeReconcile);
    await act(() => { f.latest.retryCapture(); f.latest.retryCapture(); });
    await settle(() => f.calls.audio === 2 && f.latest.captureError === 'Microphone permission denied');
    assert.equal(firstMic.fixtureClosed, true);
    assert.equal(f.sources.filter(source => source.fixtureKind === 'audio').length, 2, 'repeated Retry coalesces');
    assert.equal(latestSource('video'), camera);
    assert.equal(f.latest.localStream.getVideoTracks()[0], cameraTrack);
    assert.equal(cameraTrack.readyState, 'live');
    assert.equal(f.calls.video, 1, 'healthy camera capture never restarts');
    assert.equal(connection.closed, false);
    assert.equal(f.viewerLeaves, 0, 'local capture error does not leave receiving viewer');
    f.allowed.audio = true;
    await act(() => f.latest.retryCapture());
    await settle(() => f.latest.localAudioStream && !f.latest.captureError);
    assert.equal(f.calls.audio, 3, 'new source resets real private SDK terminal retry budget');
    assert.equal(f.latest.microphoneActive, true);
    const usableMic = f.latest.localAudioStream.getAudioTracks()[0];
    await act(() => { usableMic.muted = true; usableMic.dispatchEvent(new Event('mute')); });
    assert.equal(f.latest.microphoneActive, false); assert.equal(f.latest.localAudioStream, null);
    await act(() => { usableMic.muted = false; usableMic.dispatchEvent(new Event('unmute')); });
    assert.equal(f.latest.microphoneActive, true);
    assert.equal(f.latest.localAudioStream.getAudioTracks()[0].readyState, 'live');
    assert.equal(latestSource('video'), camera);
    assert.equal(f.publications.filter(publication => !publication.closed).length, 1, 'only one publication remains active after source replacement');
    const stablePublicationCount = f.publications.length;
    const stableCaptureCalls = { ...f.calls };
    const originalUrl = connection.props.url.peek().href;
    for (let i = 2; i <= 12; i++) {
      f.tokenVersion = i; await render(true);
      assert.equal(connection.props.url.peek().href, originalUrl, 'successful renewal never restarts publishing transport');
      assert.equal(f.publications.length, stablePublicationCount, 'encoders/publication survive renewal');
      assert.deepEqual(f.calls, stableCaptureCalls, 'camera and microphone are not reopened by renewal');
      assert.equal(cameraTrack.readyState, 'live');
      assert.equal(f.latest.localAudioStream.getAudioTracks()[0].readyState, 'live');
    }
    await act(() => connection.error.set(new Error('Credentials rejected')));
    assert.equal(f.latest.state, 'error'); assert.equal(f.latest.error, 'Credentials rejected');
    assert.equal(connection.props.url.peek().searchParams.get('jwt'), '12', 'terminal transport error gets freshest authorization');
    await act(() => connection.error.set(undefined));
    assert.equal(f.latest.state, 'live');

    // Real capture sources + production hook: distinguish user intent from
    // track usability and browser lifecycle, without restarting publication.
    const videoEncoder = () => f.resources.filter(r => r.props.config?.codec === 'avc1' && !r.closed).at(-1);
    const publicationCount = f.publications.length;
    const audioTrack = f.latest.localAudioStream.getAudioTracks()[0];
    await act(() => window.dispatchEvent(new window.Event('blur')));
    assert.equal(f.latest.cameraActive, true, 'ordinary blur is not background');
    await act(() => { cameraTrack.muted = true; cameraTrack.dispatchEvent(new Event('mute')); });
    assert.equal(f.latest.localStream, null); assert.equal(f.latest.cameraEnabled, true);
    assert.equal(videoEncoder().props.enabled.peek(), false, 'muted capture removes remote video rendition');
    await act(() => { cameraTrack.muted = false; cameraTrack.dispatchEvent(new Event('unmute')); });
    assert.equal(f.latest.cameraActive, true);
    const visibility = async state => act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
      document.dispatchEvent(new window.Event('visibilitychange'));
    });
    for (let i = 0; i < 3; i++) {
      await visibility('hidden');
      await settle(() => !latestSource('video').out.source.peek());
      assert.equal(f.latest.cameraActive, false); assert.equal(f.latest.cameraEnabled, true);
      assert.equal(videoEncoder().props.enabled.peek(), false);
      assert.equal(audioTrack.readyState, 'live', 'background does not change microphone choice');
      await visibility('visible'); await settle(() => f.latest.cameraActive);
    }
    assert.equal(f.publications.length, publicationCount, 'interruptions do not restart transport/encoder ownership');
    await act(() => {
      window.dispatchEvent(new window.Event('pagehide'));
      window.dispatchEvent(new window.Event('pageshow'));
    });
    await settle(() => f.latest.cameraActive && latestSource('video').in.enabled.peek());
    assert.equal(videoEncoder().props.enabled.peek(), true, 'same-batch page lifecycle restores encoder availability');
    await act(() => window.dispatchEvent(new window.Event('pagehide')));
    await settle(() => !f.latest.cameraActive);
    await act(() => f.latest.setCameraEnabled(false));
    const beforeOffResume = f.calls.video;
    await act(() => window.dispatchEvent(new window.Event('pageshow')));
    assert.equal(f.calls.video, beforeOffResume); assert.equal(f.latest.cameraActive, false);
    await act(() => f.latest.setCameraEnabled(true)); await settle(() => f.latest.cameraActive);
    await visibility('hidden'); await settle(() => !latestSource('video').out.source.peek());
    f.allowed.video = false;
    await visibility('visible'); await settle(() => !!f.latest.cameraError);
    assert.equal(f.latest.cameraActive, false); assert.equal(f.latest.localStream, null);
    assert.equal(videoEncoder().props.enabled.peek(), false, 'failed resume remains an avatar');
    f.allowed.video = true; await act(() => f.latest.retryCapture()); await settle(() => f.latest.cameraActive);

    // A suspended in-flight video capture must release the late track and not
    // advertise camera readiness while a permission/browser request is pending.
    await visibility('hidden'); await settle(() => !latestSource('video').out.source.peek());
    f.deferVideo = true;
    await visibility('visible'); await settle(() => !!f.resolveVideo);
    assert.equal(f.latest.cameraActive, false);
    await visibility('hidden');
    const lateVideo = new Track('video');
    await act(() => f.resolveVideo(new MediaStream([lateVideo])));
    assert.equal(lateVideo.readyState, 'ended'); assert.equal(f.latest.cameraActive, false);
    f.deferVideo = false;
    await visibility('visible'); await settle(() => f.latest.cameraActive);
    const endedTrack = f.latest.localStream.getVideoTracks()[0];
    await act(() => { endedTrack.readyState = 'ended'; endedTrack.dispatchEvent(new Event('ended')); });
    assert.equal(f.latest.cameraActive, false); assert.equal(videoEncoder().props.enabled.peek(), false);
    await visibility('hidden'); await visibility('visible'); await settle(() => f.latest.cameraActive);

    // Refund/retry a newly denied mic, then race explicit Retry with host mute.
    await act(() => f.latest.setMicEnabled(false));
    await settle(() => !latestSource('audio').out.source.peek());
    f.allowed.audio = false;
    await act(() => f.latest.setMicEnabled(true));
    await settle(() => !!f.latest.microphoneError);
    const callsBeforeMute = f.calls.audio;
    await act(() => { f.latest.retryCapture(); f.latest.setMicEnabled(false); });
    assert.equal(f.calls.audio, callsBeforeMute, 'host mute wins before replacement source can capture');
    assert.equal(f.latest.microphoneError, null);
    assert.equal(latestSource('audio').out.source.peek(), undefined);
    await act(() => f.latest.setMicEnabled(true));
    await settle(() => !!f.latest.microphoneError);
    const callsBeforeRoleLoss = f.calls.audio;
    await act(() => { f.latest.retryCapture(); root.render(React.createElement(Harness, { canPublish: false })); });
    assert.equal(f.calls.audio, callsBeforeRoleLoss, 'role loss keeps replacement source disabled');
    assert.equal(f.latest.captureError, null);
    assert.equal(f.publications.filter(publication => !publication.closed).length, 0);
    assert.equal(f.viewerLeaves, 0);
    await render(true); await settle(() => !!f.latest.microphoneError);
    const callsBeforeEnd = f.calls.audio;
    const staleRetry = f.latest.retryCapture;
    await act(() => { f.latest.retryCapture(); f.latest.end(); });
    await act(() => staleRetry());
    assert.equal(f.calls.audio, callsBeforeEnd, 'end and stale callbacks cannot start a replacement');
    assert.equal(f.latest.state, 'ended');
    await act(() => root.unmount()); unmounted = true;
    assert.ok(f.sources.every(source => source.fixtureClosed));
    assert.ok(f.tracks.every(track => track.readyState === 'ended'));
    assert.ok(f.resources.every(resource => resource.closed));
    assert.ok(f.publications.every(publication => publication.closed));
    assert.ok(f.connections.every(item => item.closed));

    // A pending actual SDK getUserMedia promise must stop a late track after navigation.
    f.deferAudio = true;
    const next = document.createElement('div'); document.body.append(next);
    root = createRoot(next); unmounted = false;
    await render(true); await settle(() => typeof f.resolveAudio === 'function');
    const retryAfterUnmount = f.latest.retryCapture;
    await act(() => root.unmount()); unmounted = true;
    const callsAfterUnmount = f.calls.audio;
    const late = new Track('audio'); f.resolveAudio(new MediaStream([late]));
    await act(tick);
    await act(() => retryAfterUnmount());
    assert.equal(late.readyState, 'ended', 'late captured media is released after unmount');
    assert.equal(f.calls.audio, callsAfterUnmount);
    assert.ok(f.sources.every(source => source.fixtureClosed));
    assert.ok(f.tracks.every(track => track.readyState === 'ended'));
    // Production hook integration: reviewed hardware starts exact, live switching
    // preserves the receiver/relay/publication and mute intent wins in one batch.
    f.deferAudio = false; f.allowed.audio = true; f.allowed.video = true;
    f.deviceList = [...f.deviceList, {kind:'audioinput',deviceId:'audio-second'}, {kind:'videoinput',deviceId:'video-second'}];
    f.devicePreferences = {cameraDeviceId:'video-second',microphoneDeviceId:'audio-second'};
    const selectedRoot = document.createElement('div');document.body.append(selectedRoot);
    root = createRoot(selectedRoot);unmounted = false;
    const firstSelectionCall = f.constraints.length;
    await render(true);await settle(()=>f.latest.cameraActive && f.latest.microphoneActive);
    await act(()=>f.latest.goLive());
    assert(f.constraints.slice(firstSelectionCall).every(c => (c.video || c.audio).deviceId?.exact?.endsWith('second')), 'selected entry must never capture default hardware first');
    const sameConnection = f.connections.at(-1), sameCamera = latestSource('video');
    const beforeSwitchPublications = f.publications.length, beforeSwitchViewerLeaves = f.viewerLeaves;
    f.devicePreferences = {cameraDeviceId:'video-fixture',microphoneDeviceId:'audio-second'};
    await render(true);await settle(()=>f.latest.localStream?.getVideoTracks()[0].getSettings().deviceId==='video-fixture');
    assert.equal(latestSource('video'),sameCamera);assert.equal(f.connections.at(-1),sameConnection);
    assert.equal(f.publications.length,beforeSwitchPublications);assert.equal(f.viewerLeaves,beforeSwitchViewerLeaves);
    const beforeMutedSwitch = f.calls.audio;
    await act(()=>{f.latest.setMicEnabled(false);f.devicePreferences={...f.devicePreferences,microphoneDeviceId:'audio-fixture'};root.render(React.createElement(Harness));});
    assert.equal(f.calls.audio,beforeMutedSwitch);assert.equal(f.latest.microphoneActive,false);
    await act(()=>f.latest.setMicEnabled(true));await settle(()=>f.latest.microphoneActive);
    assert.equal(f.latest.localAudioStream.getAudioTracks()[0].getSettings().deviceId,'audio-fixture');
    f.deviceList=f.deviceList.filter(d=>d.deviceId!=='video-fixture');
    await act(()=>mediaDevices.dispatchEvent(new Event('devicechange')));
    await settle(()=>!f.latest.cameraActive && !!f.latest.cameraError);
    const beforeMissing = f.calls.video;await act(tick);assert.equal(f.calls.video,beforeMissing,'disconnected explicit hardware never opens default');
    assert.equal(f.latest.micEnabled,true);assert.equal(f.latest.microphoneActive,true);
    assert.equal(sameConnection.closed,false);assert.equal(f.viewerLeaves,beforeSwitchViewerLeaves);
    await act(()=>root.unmount());unmounted=true;
    assert.ok(f.sources.every(source=>source.fixtureClosed));assert.ok(f.tracks.every(track=>track.readyState==='ended'));
    console.log('PASS actual web SDK capture: repeated renewal/capture/encoder continuity and newest-grant recovery, background/pageshow, blur exclusion, mute/unmute/end, rapid interruptions, manual-off and failed resume, delayed video release, private terminal-budget retry, microtask signals, failed-source-only replacement, healthy capture/viewer retention, duplicate retry, host mute/role/end races, auth fatal, publication cleanup and late getUserMedia release. Media/network boundaries mocked; no audible browser/hardware verification.');
  } finally {
    if (!unmounted) await act(() => root.unmount());
    window.close(); delete global.__webCaptureSdk; delete global.MediaStream;
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator;
  }
})().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
