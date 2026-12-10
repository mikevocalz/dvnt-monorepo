// Execute the production pre-join component, store and camera hook in React.
// Capture is synthetic; no account, permission prompt, camera, room or token.
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const {JSDOM} = require('jsdom');
const root = path.resolve(__dirname, '..');
const {openRoomWindow} = require('./lib/web-room-harness.cjs');

// The web room's public entry: lookup, prejoin review, then admission. Server,
// account and media are boundaries (scripts/lib/web-room-harness.cjs).
async function roomEntryUsesServerModeAndCompletePreJoin() {
  const fakeMedia = window => {
    const requests = [];
    Object.defineProperties(window.HTMLVideoElement.prototype,{
      paused:{configurable:true,get(){return !this.playingFixture}},videoWidth:{configurable:true,get(){return this.playingFixture?320:0}},readyState:{configurable:true,get(){return this.playingFixture?2:0}}
    });
    window.HTMLVideoElement.prototype.play=function(){
      this.playingFixture=true;
      this.dispatchEvent(new window.Event('playing'));
      return Promise.resolve();
    };
    const stream = () => { const track = new window.EventTarget(); Object.assign(track, {kind:'video', readyState:'live', muted:false, enabled:true, stops:0, stop(){this.stops++;this.readyState='ended'}, getSettings:()=>({})}); return Object.assign(new window.MediaStream(), {track, getTracks:()=>[track], getVideoTracks:()=>[track], getAudioTracks:()=>[]}); };
    Object.defineProperty(window.navigator, 'mediaDevices', {configurable:true, value:{enumerateDevices:async()=>[], addEventListener(){}, removeEventListener(){},
      getUserMedia:constraints=>{const s=stream();requests.push({constraints,stream:s});return Promise.resolve(s)}}});
    return requests;
  };
  const enter = async ({search, lookupHasVideo}) => {
    const h = await openRoomWindow();
    const requests = fakeMedia(h.window);
    h.f.search = search; h.f.lookupRoom = {...h.f.lookupRoom, hasVideo: lookupHasVideo};
    h.f.renderScreen();
    await h.waitFor(() => h.button('Join Lynk'), 'prejoin did not appear');
    return {h, requests};
  };
  // The server says audio-only while the link claims video: the room is audio-only.
  {
    const {h} = await enter({search:'hasVideo=1', lookupHasVideo:false});
    try {
      assert.match(h.text(), /An audio-only room\. Your camera stays off\./, 'server audio-only mode wins over hasVideo=1');
      assert.equal(h.button('Turn camera on'), undefined, 'no camera choice in an audio-only room');
      await h.click('Join Lynk');
      await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'), 'room did not admit');
      assert.equal(h.button('Cam off. Turn camera on'), undefined, 'the room has no camera control either');
      assert.ok(h.f.callsOf('setCameraEnabled').every(([, value]) => value === false), 'the room never opens the camera');
      assert.deepEqual(h.errors, []);
    } finally { await h.close(); }
  }
  // The server says video while the link claims audio-only: the room has video.
  {
    const {h, requests} = await enter({search:'hasVideo=0', lookupHasVideo:true});
    try {
      assert.match(h.text(), /Check your camera and choose how you arrive\./, 'server video mode wins over hasVideo=0');
      await h.click('Turn camera on');
      await h.waitFor(() => /Camera ready/.test(h.text()), 'camera preview did not start playing');
      // Anonymous was chosen at review time, so admission must carry it.
      await h.click('Join anonymously');
      await h.click('Join Anonymously');
      await h.waitFor(() => h.f.joins.length === 1, 'join was not requested');
      assert.equal(h.f.joins[0].anonymous, true, 'the reviewed anonymous choice reaches admission');
      assert.equal(requests[0].stream.track.stops, 1, 'prepareJoin stops the preview before the room takes over');
      await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'), 'room did not admit');
      assert.ok(h.button('Cam off. Turn camera on'), 'the room has a camera control');
      assert.deepEqual(h.plain(h.f.callsOf('setCameraEnabled')[0]), ['setCameraEnabled', true], 'the reviewed camera choice opens the camera once publishing starts');
    } finally { await h.close(); }
  }
  // A verification that finishes after the person went back must not join.
  {
    const {h} = await enter({search:'', lookupHasVideo:true});
    try {
      h.f.deferVerify = true;
      await h.click('Join Lynk');
      assert.equal(h.f.pendingVerify.length, 1, 'Join waits for the verified-account gate');
      assert.equal(h.f.joins.length, 0);
      await h.click('Back');
      assert.deepEqual(h.plain(h.f.routes), ['/feed/messages?tab=lynk']);
      h.f.pendingVerify.shift()();
      await h.settle(30);
      assert.equal(h.f.joins.length, 0, 'a stale verification never admits');
      assert.notEqual(h.f.uiStore.getState().phase, 'joining', 'a stale verification never starts joining');
    } finally { await h.close(); }
  }
  // A verification that finishes after the anonymity choice changed must not join with the old choice.
  {
    const {h} = await enter({search:'', lookupHasVideo:true});
    try {
      h.f.deferVerify = true;
      await h.click('Join Lynk');
      await h.click('Join anonymously');
      h.f.pendingVerify.shift()();
      await h.settle(30);
      assert.equal(h.f.joins.length, 0, 'the earlier named Join is dropped after the choice changed');
      h.f.deferVerify = false;
      await h.click('Join Anonymously');
      await h.waitFor(() => h.f.joins.length === 1);
      assert.equal(h.f.joins[0].anonymous, true);
    } finally { await h.close(); }
  }
}

(async () => {
  await roomEntryUsesServerModeAndCompletePreJoin();
  const result = await build({stdin:{resolveDir:root,loader:'tsx',contents:`
    import React,{StrictMode} from 'react';import {createRoot} from 'react-dom/client';
    import {completePreJoin} from './packages/app/features/sneaky-lynk/session/complete-prejoin';
    import {PreJoinSetup} from './packages/app/features/sneaky-lynk/ui/web/PreJoinSetup';
    import {useRoomUIStore} from './packages/app/features/sneaky-lynk/stores/room-ui-store';
    const root=createRoot(document.getElementById('root'));
    const f=window.fixture={store:useRoomUIStore,joins:[],gate:'allow',pending:[],mounted:false,scope:0};
    f.render=(video=true,strict=false,identity,recovering=false)=>{f.mounted=true;const screen=<PreJoinSetup roomTitle="A room for friends" roomHasVideo={video} identity={identity} recovering={recovering} onJoin={(anonymous,prepare)=>{
      const scope=f.scope;const accept=()=>{if(completePreJoin({anonymous,isCurrent:()=>scope===f.scope,prepareJoin:prepare}))f.joins.push({anonymous,camera:useRoomUIStore.getState().joinCameraOn,mic:useRoomUIStore.getState().joinMicOn});};
      if(f.gate==='allow')accept();else if(f.gate==='defer')f.pending.push(accept);
    }}/>;root.render(strict?<StrictMode>{screen}</StrictMode>:screen)};
    f.hide=()=>{root.render(null);f.mounted=false};f.unmount=()=>root.unmount();f.render();
  `},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',tsconfigRaw:{compilerOptions:{jsx:'react-jsx',jsxImportSource:'react'}},nodePaths:(process.env.NODE_PATH||'').split(path.delimiter).filter(Boolean),define:{'process.env.NODE_ENV':'"test"'},plugins:[{name:'fixture-icons',setup(build){build.onResolve({filter:/^lucide-react$/},()=>({path:'icons',namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'tsx',contents:['EyeOff','Mic','MicOff','Radio','Video','VideoOff'].map(name=>`export const ${name}=()=>null`).join(';')}))}}]});
  const dom = new JSDOM('<!doctype html><div id="root"></div>',{url:'https://localhost',runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom;const errors=[];const requests=[];window.addEventListener('error',e=>errors.push(e.message));
  Object.defineProperty(window.navigator,'mediaDevices',{configurable:true,value:{getUserMedia:constraints=>new Promise((resolve,reject)=>requests.push({constraints,resolve,reject}))}});
  let playbackBlocked=false;
  Object.defineProperties(window.HTMLVideoElement.prototype,{
    paused:{get(){return !this.playingFixture}},videoWidth:{get(){return this.playingFixture?320:0}},readyState:{get(){return this.playingFixture?2:0}}
  });
  window.HTMLVideoElement.prototype.play=function(){
    if(playbackBlocked)return Promise.reject(Object.assign(new Error('autoplay blocked'),{name:'NotAllowedError'}));
    this.playingFixture=true;
    this.dispatchEvent(new window.Event('playing'));
    return Promise.resolve();
  };
  const media=()=>{const track=new window.EventTarget();Object.assign(track,{readyState:'live',muted:false,stops:0,stop(){this.stops++;this.readyState='ended'}});return {track,getTracks:()=>[track],getVideoTracks:()=>[track]}};
  const tick=()=>new Promise(r=>setTimeout(r,15));
  const wait=async check=>{const end=Date.now()+3000;while(!check()){if(Date.now()>end)throw new Error('Timed out waiting for fixture');await tick()}};
  const body=()=>window.document.body.textContent;
  const chooseMedia=()=>{const state=window.fixture.store.getState();state.reset();state.setJoinCameraOn(true);state.setJoinMicOn(true)};
  const button=name=>Array.from(window.document.querySelectorAll('button')).find(b=>b.textContent===name||b.getAttribute('aria-label')===name);
  try {
    window.eval(result.outputFiles[0].text);await tick();const f=window.fixture;
    // Nothing captures until the person chooses it, as on native. The preview
    // says the camera is off and the labelled toggles say how to turn each on.
    assert.equal(requests.length,0,'mount opens no capture');assert.equal(f.store.getState().joinCameraOn,false);assert.equal(f.store.getState().joinMicOn,false);assert.equal(window.document.querySelector('video'),null);
    assert.match(body(),/Camera off/);assert.match(body(),/Turn it on to check your preview/);assert.match(body(),/join with your camera off/);assert.match(body(),/Microphone muted/);
    for(const name of ['Turn camera on','Unmute microphone']){assert.equal(button(name).getAttribute('aria-pressed'),'false',name+' starts off');assert.equal(button(name).textContent,name,name+' is the visible label too');}
    button('Unmute microphone').click();await tick();assert.equal(f.store.getState().joinMicOn,true);assert.equal(button('Mute microphone').getAttribute('aria-pressed'),'true');assert.equal(requests.length,0,'choosing the microphone opens no capture before a test');
    button('Turn camera on').click();await wait(()=>requests.length===1);
    assert.match(body(),/Waiting for your camera/);assert.match(body(),/join with your camera off/);assert.equal(requests[0].constraints.audio,false);
    // A pending request resolving after Join is stopped, even if this screen
    // stays mounted until routing/verification updates complete.
    button('Join without camera').click();await tick();assert.equal(f.joins[0].camera,false);const late=media();requests[0].resolve(late);await tick();assert.equal(late.track.stops,1);assert.equal(window.document.querySelector('video'),null);
    // Audio rooms never open capture, even when the person chose their camera.
    f.hide();await tick();chooseMedia();f.render(false);await tick();assert.equal(requests.length,1);assert.equal(button('Turn camera off'),undefined);assert.match(body(),/Audio-only Lynk/);button('Mute microphone').click();await tick();button('Join Lynk').click();assert.equal(f.joins.at(-1).camera,false);assert.equal(f.joins.at(-1).mic,false);
    // StrictMode's obsolete request cannot replace the current preview.
    f.hide();await tick();chooseMedia();f.render(true,true);await wait(()=>requests.length===3);const obsolete=media();requests[1].resolve(obsolete);const current=media();requests[2].resolve(current);await wait(()=>/Camera ready/.test(body()));assert.equal(obsolete.track.stops,1);assert.equal(current.track.stops,0);assert.match(body(),/Camera ready/);
    // A denied verification gate leaves the working preview intact.
    f.gate='deny';button('Join Lynk').click();await tick();assert.equal(current.track.stops,0);assert.ok(window.document.querySelector('video'));
    // Track interruption/recovery is reflected rather than a lying ready badge.
    current.track.muted=true;current.track.dispatchEvent(new window.Event('mute'));await tick();assert.match(body(),/Camera unavailable/);current.track.muted=false;current.track.dispatchEvent(new window.Event('unmute'));await wait(()=>/Camera ready/.test(body()));
    f.gate='defer';button('Join Lynk').click();await tick();button('Turn camera off').click();await tick();const accepted=f.pending.shift();accepted();accepted();await tick();assert.equal(f.joins.length,3,'duplicate verification acceptance commits once');assert.equal(f.joins.at(-1).camera,false,'later camera-off choice wins over old gate callback');assert.ok(current.track.stops>=1);
    // Error-specific guidance + explicit retry; no microphone is acquired.
    f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===4);requests[3].reject(Object.assign(new Error('opaque SDK message'),{name:'NotAllowedError'}));await wait(()=>button('Retry camera'));assert.match(body(),/Camera access is blocked/);assert.doesNotMatch(body(),/opaque SDK/);button('Retry camera').click();await wait(()=>requests.length===5);const retry=media();playbackBlocked=true;requests[4].resolve(retry);await wait(()=>button('Play preview'));assert.equal(window.document.querySelector('[role=alert]'),null);
    assert.doesNotMatch(body(),/Camera ready/,'a live track with autoplay refused is not a preview');assert.ok(button('Join without camera'));
    assert.equal(requests.length,5,'playback fallback does not acquire a second camera');
    playbackBlocked=false;button('Play preview').click();await wait(()=>/Camera ready/.test(body()));assert.equal(requests.length,5);
    // Accessible anonymity switch and accepted Join preserve reviewed choices.
    assert.equal(button('Join anonymously').getAttribute('aria-checked'),'false');button('Join anonymously').click();await tick();assert.equal(button('Join anonymously').getAttribute('aria-checked'),'true');f.gate='allow';button('Join Anonymously').click();await tick();assert.deepEqual({...f.joins.at(-1)},{anonymous:true,camera:true,mic:true});assert.ok(retry.track.stops>=1);
    // Leaving while capture is in flight disposes its eventual stream.
    f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===6);f.hide();await tick();const abandoned=media();requests[5].resolve(abandoned);await tick();assert.equal(abandoned.track.stops,1);
    // Reverse-order camera toggles retain only the latest device request.
    chooseMedia();f.render();await wait(()=>requests.length===7);button('Turn camera off').click();await tick();button('Turn camera on').click();await wait(()=>requests.length===8);const newer=media();requests[7].resolve(newer);await wait(()=>window.document.querySelector('video'));const older=media();requests[6].resolve(older);await tick();assert.equal(older.track.stops,1);assert.equal(newer.track.stops,0);
    // An ended track cannot slip through Join before React handles its event.
    newer.track.readyState='ended';newer.track.dispatchEvent(new window.Event('ended'));await wait(()=>button('Join without camera'));button('Join without camera').click();await tick();assert.equal(f.joins.at(-1).camera,false);
    // Old account/room verification callbacks cannot touch a newer preview.
    f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===9);const beforeNavigation=media();requests[8].resolve(beforeNavigation);await wait(()=>/Camera ready/.test(body()));f.gate='defer';button('Join Lynk').click();await tick();const stale=f.pending.shift();const count=f.joins.length;f.scope++;f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===10);const afterNavigation=media();requests[9].resolve(afterNavigation);await wait(()=>window.document.querySelector('video'));stale();await tick();assert.equal(f.joins.length,count);assert.equal(afterNavigation.track.stops,0);assert.equal(f.store.getState().phase,'prejoin');f.hide();await tick();
    // No mediaDevices (insecure/unsupported browser) is a usable recovery UI.
    Object.defineProperty(window.navigator,'mediaDevices',{value:undefined});chooseMedia();f.render();await wait(()=>button('Retry camera'));assert.match(body(),/camera couldn't start/);
    f.hide();await tick();f.store.getState().reset();f.store.getState().setJoinAnonymous(false);f.render(false,false,{kind:'active',anonymous:true,anonLabel:'Anon 07'});await tick();assert.match(body(),/Joining as Anon 07/);assert.equal(button('Join anonymously'),undefined);assert.equal(button('Rejoin Lynk'),undefined);f.gate='allow';button('Join Anonymously').click();await tick();assert.equal(f.joins.at(-1).anonymous,true);
    f.hide();await tick();f.store.getState().reset();f.store.getState().setJoinAnonymous(true);f.render(false,false,{kind:'active',anonymous:false,anonLabel:null});await tick();assert.match(body(),/Joining with your profile/);assert.equal(button('Join anonymously'),undefined);assert.equal(button('Rejoin Lynk'),undefined);button('Join Lynk').click();await tick();assert.equal(f.joins.at(-1).anonymous,false);
    f.hide();await tick();f.store.getState().reset();f.render(false,false,{kind:'active',anonymous:false,anonLabel:null},true);await tick();
    assert.match(body(),/Rejoining with your profile/);button('Rejoin Lynk').click();assert.equal(f.joins.at(-1).anonymous,false);
    assert.ok(requests.every(r=>r.constraints.video===true&&r.constraints.audio===false));assert.deepEqual(errors,[]);f.unmount();
    console.log('PASS production pre-join React: audio-only privacy, pending Join/unmount cancellation, StrictMode ownership, blocked/deferred admission, capture interruption/recovery, explicit retry, truthful readiness, microphone intent, accessible anonymity, unsupported capture. Synthetic media only.');
  } finally {dom.window.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
