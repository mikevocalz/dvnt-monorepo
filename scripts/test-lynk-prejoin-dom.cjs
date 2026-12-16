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
  const enter = async ({search, lookupHasVideo}) => {
    const h = await openRoomWindow();
    const requests = h.f.cameraRequests;
    h.f.search = search; h.f.lookupRoom = {...h.f.lookupRoom, hasVideo: lookupHasVideo};
    h.f.renderScreen();
    await h.waitFor(() => h.button(lookupHasVideo ? 'Join Lynk' : 'Join Audio Lynk'), 'prejoin did not appear');
    return {h, requests};
  };
  // Event audio keeps verified transport, while the server owns the attendee alias.
  {
    const h = await openRoomWindow();
    try {
      const roomId = '00000000-0000-4000-8000-000000000042';
      h.f.roomId = roomId;
      h.f.lookupRoom = {...h.f.lookupRoom, id:roomId, hasVideo:false};
      h.f.eventDoor = {path:'/events/' + '0'.repeat(32), needsTicket:false, canShare:true};
      h.f.identity = {kind:'active',anonymous:true,anonLabel:'Anon 7'};
      h.f.role = 'participant';
      const joined = h.f.admitted();
      joined.data.room = {...joined.data.room,id:roomId,eventLinked:true};
      joined.data.user = {...joined.data.user,isAnonymous:true,anonLabel:'Anon 7',username:'Anon 7',displayName:'Anon 7'};
      h.f.joinResult = joined;
      h.f.renderScreen();
      await h.waitFor(() => h.button('Join Audio Lynk'), 'event audio alias entry');
      assert.match(h.text(), /Verified attendees use a room alias/);
      assert.doesNotMatch(h.text(), /Leave your previous anonymous session/);
      assert.equal(h.button('Join anonymously'), undefined);
      await h.click('Join Audio Lynk');
      await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'), 'event audio keeps alias on admission');
      await h.waitFor(() => h.f.membersSync);
      h.f.deliverMembers([h.f.member('fixture-user'), {...h.f.member('member:9'), isAnonymous:true, anonLabel:'Anon 9', displayName:'private-fixture-name'}]);
      await h.waitFor(() => /Anon 9/.test(h.text()), 'roster displays opaque alias');
      assert.doesNotMatch(h.text(), /private-fixture-name/);
      assert.equal(h.window.document.querySelector('main').dataset.canPublish, 'false');
    } finally { h.close(); }
  }
  // Audio follows the persisted room mode and only host-approved grants.
  {
    const {h, requests} = await enter({search:'hasVideo=1&isHost=1', lookupHasVideo:false});
    try {
      h.f.role = 'participant';
      assert.match(h.text(), /Listeners can raise a hand to ask to speak/);
      assert.match(h.text(), /join with your verified profile/);
      assert.equal(h.button('Join anonymously'), undefined, 'audio entries never offer an alias');
      assert.equal(h.button('Join Anonymously'), undefined, 'no alternate anonymous admission action');
      assert.equal(h.window.document.querySelector('video'), null);
      assert.equal(h.button('Unmute microphone'), undefined);
      assert.equal(requests.length, 0, 'audio entry never asks for any device');
      await h.click('Join Audio Lynk');
      const room = () => h.window.document.querySelector('main[data-room-phase="connected"]');
      const primary = () => h.window.document.querySelector('[data-audio-primary]');
      await h.waitFor(room, 'room did not admit');
      assert.equal(h.f.joins[0].anonymous, false, 'admission uses the verified profile');
      assert.equal(room().dataset.canPublish,'false','a room link does not confer speaking permission');
      const host = {...h.f.member('Host', 'host'), rtcPeerId:'peer-host'};
      const me = h.f.member('fixture-user', 'participant');
      const other = {...h.f.member('Other listener'), rtcPeerId:'peer-other'};
      await h.waitFor(() => h.f.membersSync);
      h.f.deliverMembers([host,me,other]);
      await h.waitFor(() => primary()?.dataset.audioPrimary === 'hand' && h.f.authorizedPeerIds === 'peer-host');
      assert.equal(h.f.authorizedPeerIds, 'peer-host', 'only the stage is audible to this viewer');
      assert.match(h.window.document.querySelector('#audio-listening').textContent, /2 people/);
      assert.match(h.window.document.querySelector('#audio-on-stage').textContent, /1 person/);
      primary().click();
      await h.waitFor(() => /Hand raised/.test(primary().textContent));
      assert.equal(h.f.callsOf('setMicEnabled').some(([,value])=>value),false);
      assert.equal(h.f.role,'participant');
      // Listener can reconnect without receiving microphone permission.
      h.f.refreshMedia();
      await h.waitFor(() => h.f.joins.length === 2);
      assert.equal(room().dataset.canPublish,'false');
      h.f.deliverMembers([host,{...me,role:'speaker'},other]);
      await h.waitFor(() => primary()?.dataset.audioPrimary === 'mic');
      assert.equal(h.f.callsOf('setMicEnabled').some(([,value])=>value),false,'grant does not turn on the microphone');
      primary().click();
      await h.waitFor(() => h.f.callsOf('setMicEnabled').some(([, value])=>value));
      h.f.setMedia({micEnabled:true,microphoneActive:true});
      h.f.deliverMembers([host,me,other]);
      await h.waitFor(() => primary()?.dataset.audioPrimary === 'hand');
      assert.equal(h.f.callsOf('setMicEnabled').at(-1)[1],false,'demotion clears the mic intent');
      assert.equal(h.f.joins.length,2,'stage changes never rejoin');
      assert.deepEqual(h.errors, []);
    } finally { await h.close(); }
  }
  // A previous anonymous seat remains private even on an already-open link.
  // This simulates a separately completed leave, not an automatic seat release.
  {
    const h = await openRoomWindow();
    try {
      h.f.lookupRoom = {...h.f.lookupRoom, hasVideo:false};
      h.f.role = 'participant';
      h.f.identity = {kind:'active', anonymous:true, anonLabel:'Anon 26'};
      h.f.renderScreen();
      await h.waitFor(() => h.button('Check again'), 'existing anonymous seat was not protected');
      assert.equal(h.button('Join Audio Lynk'), undefined);
      assert.doesNotMatch(h.text(), /Anon 26/);
      await h.click('Check again');
      await h.waitFor(() => h.button('Check again'));
      assert.equal(h.f.joins.length, 0, 'checking never changes identity or requests a grant');
      h.f.identity = {kind:'choice'};
      await h.click('Check again');
      await h.waitFor(() => h.button('Join Audio Lynk'), 'named entry was not restored after prior leave');
      assert.match(h.text(), /join with your verified profile/);
      assert.equal(h.f.joins.length, 0, 'named admission still needs an explicit Join');
      await h.click('Join Audio Lynk');
      await h.waitFor(() => h.f.joins.length === 1);
      assert.equal(h.f.joins[0].anonymous, false);
      assert.equal(h.f.cameraRequests.length, 0);
      assert.deepEqual(h.errors, []);
    } finally { await h.close(); }
  }
  // The server says video while the link claims audio-only: the room has video.
  {
    const {h, requests} = await enter({search:'hasVideo=0', lookupHasVideo:true});
    try {
      assert.match(h.text(), /Check your camera and choose how you arrive\./, 'server video mode wins over hasVideo=0');
      await h.waitFor(() => /Camera ready/.test(h.text()), 'the private preview must start without a camera-button click');
      assert.deepEqual(requests.map(r=>h.plain(r.constraints)), [{video:true,audio:false}], 'one camera-only request on entry');
      assert.equal(h.f.joins.length, 0, 'automatic preview cannot admit anyone');
      assert.equal(h.f.callsOf('setCameraEnabled').length, 0, 'the local preview is not a publishing request');
      assert.match(h.text(), /Microphone muted/);
      // Anonymous was chosen at review time, so admission must carry it.
      await h.click('Join anonymously');
      await h.click('Join Anonymously');
      await h.waitFor(() => h.f.joins.length === 1, 'join was not requested');
      assert.equal(h.f.joins[0].anonymous, true, 'the reviewed anonymous choice reaches admission');
      assert.equal(requests.length, 1, 'rendering and changing identity do not ask for another preview');
      assert.equal(requests[0].stream.track.stops, 1, 'prepareJoin stops the preview before the room takes over');
      await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'), 'room did not admit');
      assert.ok(h.button('Cam off. Turn camera on'), 'the room has a camera control');
      assert.deepEqual(h.plain(h.f.callsOf('setCameraEnabled')[0]), ['setCameraEnabled', true], 'the reviewed camera choice opens the camera once publishing starts');
    } finally { await h.close(); }
  }
  // Camera Off is sticky through preview updates and through admission.
  {
    const {h, requests} = await enter({search:'', lookupHasVideo:true});
    try {
      await h.click('Turn camera off');
      await h.waitFor(() => requests[0].stream.track.stops === 1);
      await h.click('Join anonymously');
      assert.equal(requests.length, 1, 'later changes must not reopen a camera the person turned off');
      await h.click('Join Anonymously');
      await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'));
      assert.equal(h.f.uiStore.getState().joinCameraOn, false);
      assert.ok(h.f.callsOf('setCameraEnabled').every(([, value]) => value === false));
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
    // The component alone does not choose intent; the verified room lookup starts it.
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
    // StrictMode replays setup, but the discarded effect never asks for permission.
    f.hide();await tick();chooseMedia();f.render(true,true);await wait(()=>requests.length===2);const current=media();requests[1].resolve(current);await wait(()=>/Camera ready/.test(body()));assert.equal(requests.length,2,'one request for the surviving mount');assert.equal(current.track.stops,0);
    // A denied verification gate leaves the working preview intact.
    f.gate='deny';button('Join Lynk').click();await tick();assert.equal(current.track.stops,0);assert.ok(window.document.querySelector('video'));
    // Track interruption/recovery is reflected rather than a lying ready badge.
    current.track.muted=true;current.track.dispatchEvent(new window.Event('mute'));await tick();assert.match(body(),/Camera unavailable/);current.track.muted=false;current.track.dispatchEvent(new window.Event('unmute'));await wait(()=>/Camera ready/.test(body()));
    f.gate='defer';button('Join Lynk').click();await tick();button('Turn camera off').click();await tick();const accepted=f.pending.shift();accepted();accepted();await tick();assert.equal(f.joins.length,3,'duplicate verification acceptance commits once');assert.equal(f.joins.at(-1).camera,false,'later camera-off choice wins over old gate callback');assert.ok(current.track.stops>=1);
    // Error-specific guidance + explicit retry; no microphone is acquired.
    f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===3);requests[2].reject(Object.assign(new Error('opaque SDK message'),{name:'NotAllowedError'}));await wait(()=>button('Retry camera'));assert.match(body(),/Camera access is blocked/);assert.doesNotMatch(body(),/opaque SDK/);await tick();assert.equal(requests.length,3,'permission denial never triggers an automatic retry');button('Retry camera').click();await wait(()=>requests.length===4);const retry=media();playbackBlocked=true;requests[3].resolve(retry);await wait(()=>button('Play preview'));assert.equal(window.document.querySelector('[role=alert]'),null);
    assert.doesNotMatch(body(),/Camera ready/,'a live track with autoplay refused is not a preview');assert.ok(button('Join without camera'));
    assert.equal(requests.length,4,'playback fallback does not acquire a second camera');
    playbackBlocked=false;button('Play preview').click();await wait(()=>/Camera ready/.test(body()));assert.equal(requests.length,4);
    // Accessible anonymity switch and accepted Join preserve reviewed choices.
    assert.equal(button('Join anonymously').getAttribute('aria-checked'),'false');button('Join anonymously').click();await tick();assert.equal(button('Join anonymously').getAttribute('aria-checked'),'true');f.gate='allow';button('Join Anonymously').click();await tick();assert.deepEqual({...f.joins.at(-1)},{anonymous:true,camera:true,mic:true});assert.ok(retry.track.stops>=1);
    // Leaving while capture is in flight disposes its eventual stream.
    f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===5);f.hide();await tick();const abandoned=media();requests[4].resolve(abandoned);await tick();assert.equal(abandoned.track.stops,1);
    // Reverse-order camera toggles retain only the latest device request.
    chooseMedia();f.render();await wait(()=>requests.length===6);button('Turn camera off').click();await tick();button('Turn camera on').click();await wait(()=>requests.length===7);const newer=media();requests[6].resolve(newer);await wait(()=>window.document.querySelector('video'));const older=media();requests[5].resolve(older);await tick();assert.equal(older.track.stops,1);assert.equal(newer.track.stops,0);
    // An ended track cannot slip through Join before React handles its event.
    newer.track.readyState='ended';newer.track.dispatchEvent(new window.Event('ended'));await wait(()=>button('Join without camera'));button('Join without camera').click();await tick();assert.equal(f.joins.at(-1).camera,false);
    // Old account/room verification callbacks cannot touch a newer preview.
    f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===8);const beforeNavigation=media();requests[7].resolve(beforeNavigation);await wait(()=>/Camera ready/.test(body()));f.gate='defer';button('Join Lynk').click();await tick();const stale=f.pending.shift();const count=f.joins.length;f.scope++;f.hide();await tick();chooseMedia();f.render();await wait(()=>requests.length===9);const afterNavigation=media();requests[8].resolve(afterNavigation);await wait(()=>window.document.querySelector('video'));stale();await tick();assert.equal(f.joins.length,count);assert.equal(afterNavigation.track.stops,0);assert.equal(f.store.getState().phase,'prejoin');f.hide();await tick();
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
