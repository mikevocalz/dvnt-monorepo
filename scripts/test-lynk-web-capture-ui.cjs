// Actual Sneaky Lynk room capture controls, Lynk Live broadcaster/viewer, stable peer tile and shared
// capture banner; transport, server and account are fixtures. No real room admission, microphone, camera, relay or live user message is exercised.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {build} = require('esbuild');
const {JSDOM} = require('jsdom');
const root = path.resolve(__dirname, '..');
const {openRoomWindow} = require('./lib/web-room-harness.cjs');
const liveScreen = path.join(root, 'packages/app/features/screens/(protected)/lynk/[roomId]/web.tsx');

// The Sneaky Lynk room mirrors the transport's capture into its mic and camera
// controls and shows the shared capture banner. Rendered through the room's
// public entry with a fake broadcast hook (scripts/lib/web-room-harness.cjs).
async function sneakyLynkRoomFollowsCapture() {
  // rosterRole: the role the roster reports after admission. Every grant is a
  // publisher (docs/adr/005), so a listener exists only through a demotion.
  const enter = async ({role='host', hasVideo=true, rosterRole=role}={}) => {
    const h = await openRoomWindow();
    h.f.role = role; h.f.lookupRoom = {...h.f.lookupRoom, hasVideo};
    h.f.renderScreen();
    const join = hasVideo ? "Join Lynk" : "Join Audio Lynk";
    await h.waitFor(() => h.button(join));
    await h.click(join);
    await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'), 'room did not admit');
    await h.waitFor(() => h.f.membersSync);
    h.f.deliverMembers([h.f.member('fixture-user', rosterRole)]);
    await h.settle();
    return h;
  };
  const main = h => h.window.document.querySelector('main');
  // The dock's mic control draws the live microphone icon only while the room's isMicOn state is true.
  const micOn = h => !!h.window.document.querySelector('footer[data-room-controls] button svg.lucide-mic');
  const cameraOn = h => main(h).getAttribute('data-camera-on') === 'true';
  {
    const h = await enter();
    try {
      const live = {micEnabled:true, cameraEnabled:true};
      h.f.setMedia({...live, microphoneActive:false, cameraActive:false}); await h.settle();
      assert.equal(micOn(h), false, 'an enabled but inactive microphone is not shown as on');
      assert.equal(cameraOn(h), false, 'an enabled but inactive camera is not shown as on');
      h.f.setMedia({microphoneActive:true, cameraActive:true}); await h.settle();
      assert.equal(micOn(h), true, 'an active microphone is shown as on');
      assert.ok(h.button('Mic on. Mute'), 'the mic control reads on and offers Mute');
      assert.equal(cameraOn(h), true, 'an active camera is shown as on');
      h.f.setMedia({microphoneError:'Microphone permission denied'}); await h.settle();
      assert.equal(micOn(h), false, 'a microphone error turns the mic display off');
      assert.equal(cameraOn(h), true, 'a microphone error leaves the camera alone');
      h.f.setMedia({microphoneError:null, cameraError:'Camera permission denied'}); await h.settle();
      assert.equal(micOn(h), true);
      assert.equal(cameraOn(h), false, 'a camera error turns the camera display off');
      h.f.setMedia({cameraError:null}); await h.settle();
      assert.equal(cameraOn(h), true);
      h.f.setMedia({microphoneActive:false, cameraActive:false}); await h.settle();
      assert.equal(micOn(h), false, 'capture stopping turns the mic display off while the mic stays enabled');
      assert.equal(cameraOn(h), false, 'capture stopping turns the camera display off while the camera stays enabled');
      h.f.setMedia({microphoneActive:true, cameraActive:true}); await h.settle();

      // The shared banner gets the transport's capture error and its retry.
      assert.equal(h.window.document.querySelector('[role=alert]'), null, 'no banner without a capture error');
      h.f.setMedia({captureError:'Camera and microphone are blocked'}); await h.settle();
      const alert = h.window.document.querySelector('[role=alert]');
      assert.ok(alert, 'a capture error shows the banner');
      const retry = h.window.document.querySelector('[aria-label="Retry camera and microphone"]');
      assert.ok(retry, 'the banner offers a retry');
      retry.click(); await h.settle();
      assert.equal(h.f.callsOf('retryCapture').length, 1, 'the banner retry reaches the transport retryCapture');
      h.f.setMedia({captureError:null}); await h.settle();
      assert.equal(h.window.document.querySelector('[aria-label="Retry camera and microphone"]'), null, 'the banner goes once capture recovers');
      assert.deepEqual(h.errors, []);
    } finally { await h.close(); }
  }
  // A listener cannot publish, so active capture is never shown as sending.
  {
    const h = await enter({role:'participant', rosterRole:'listener'});
    try {
      assert.equal(main(h).getAttribute('data-can-publish'), 'false');
      h.f.setMedia({micEnabled:true, cameraEnabled:true, microphoneActive:true, cameraActive:true}); await h.settle();
      assert.equal(micOn(h), false, 'a listener is never shown with the mic on');
      assert.equal(cameraOn(h), false, 'a listener is never shown with the camera on');
    } finally { await h.close(); }
  }
  // Audio prejoin can only reveal a profile after a fresh named opt-in.
  {
    const h=await openRoomWindow({width:390,height:820});
    try {
      h.f.role='participant'; h.f.lookupRoom={...h.f.lookupRoom,hasVideo:false};
      h.f.identity={kind:'active',anonymous:true,anonLabel:'Anon 7'};
      h.f.renderScreen(); await h.waitFor(() => h.button('Check again'));
      assert.equal(h.button('Join anonymously'),undefined);
      assert.equal(h.button('Join Audio Lynk'),undefined,'an existing alias cannot expose a profile by rejoining');
      assert.equal(h.f.joins.length,0);
      h.f.identity={kind:'choice'};
      await h.click('Check again');
      await h.waitFor(() => h.button('Join Audio Lynk'));
      assert.equal(h.button('Join anonymously'),undefined);
      assert.match(h.text(),/join with your verified profile/);
      assert.equal(h.f.joins.length,0,'checking identity doesn’t join automatically');
      await h.click('Join Audio Lynk');
      await h.waitFor(() => h.f.joins.length === 1);
      assert.equal(h.f.joins[0].anonymous,false);
      assert.equal(h.f.cameraRequests.length,0,'no camera on audio entry');
      await h.waitFor(() => h.window.document.querySelector('[data-audio-primary="hand"]'));
      assert.equal(main(h).getAttribute('data-can-publish'),'false','a listener has not been granted a microphone');
      assert.deepEqual(h.errors,[]);
    } finally { await h.close(); }
  }
  {
    const h=await enter({hasVideo:false});
    try {
      h.f.deliverMembers([h.f.member('fixture-user','host'),h.f.member('Ada','participant')]);
      await h.waitFor(() => h.button('Manage Ada'));
      await h.click('Manage Ada');
      assert.ok(h.button('Make speaker'), 'No raised hand needed to open the stage action');
      assert.match(h.text(),/microphone stays off/);
      assert.equal(h.f.callsOf('changeRole').length,0);
      await h.click('Make speaker');
      assert.equal(h.f.callsOf('changeRole').length,1);
      assert.equal(h.f.callsOf('changeRole')[0][1].targetUserId,'Ada');
      assert.equal(h.f.callsOf('changeRole')[0][1].newRole,'speaker');
      assert.equal(h.f.callsOf('setMicEnabled').some(([,value])=>value===true),false);
      h.f.deliverMembers([h.f.member('fixture-user','host'),h.f.member('Ada','speaker')]);
      await h.waitFor(() => h.window.document.querySelector('[data-audio-role="speaker"] button[aria-label="Manage Ada"]'));
      await h.click('Manage Ada');
      await h.click('Move to listeners');
      assert.equal(h.f.callsOf('changeRole')[1][1].newRole,'listener');
      assert.deepEqual(h.errors,[]);
    } finally { await h.close(); }
  }
  // Audio entry and dock don't even present a camera. Requesting a mic
  // does not mean the track is being sent yet.
  {
    const h = await enter({hasVideo:false});
    try {
      const primary = () => h.window.document.querySelector('[data-audio-primary="mic"]');
      const listeningOnly = () => h.window.document.querySelector('[data-audio-primary="hand"]');
      h.f.setMedia({micEnabled:true, cameraEnabled:true, microphoneActive:false, cameraActive:true}); await h.settle();
      assert.match(primary().textContent, /Opening microphone….*Tap to cancel/s);
      h.f.setMedia({state:'error',isLive:false}); await h.settle();
      assert.equal(primary(),null,'failed audio cannot report a permission request');
      const recovery=h.window.document.querySelector('[data-audio-primary="retry"]');
      assert.match(recovery.textContent,/Audio disconnected.*Tap to reconnect/s);
      recovery.click(); await h.settle(); assert.equal(h.f.callsOf('retryMedia').length,1);
      h.f.setMedia({state:'live',isLive:true}); await h.settle();
      assert.equal(micOn(h), false, 'an audio mic request is not active capture');
      h.f.setMedia({microphoneActive:true}); await h.settle();
      assert.match(primary().textContent, /Mic on/);
      assert.equal(micOn(h), true);
      assert.equal(cameraOn(h), false, 'an audio-only room never shows the camera on');
      h.f.setMedia({microphoneError:'Microphone permission denied', captureError:'Microphone permission denied'}); await h.settle();
      assert.match(primary().textContent, /Mic unavailable/);
      assert.equal(micOn(h), false, 'the audio mic error never claims a live track');
      assert.equal(h.button('Retry camera and microphone'), undefined);
      await h.click('Retry microphone');
      assert.equal(h.f.callsOf('retryCapture').length, 1);
      assert.equal(listeningOnly(), null, 'a host keeps their stage role through a mic failure');
      assert.deepEqual(h.errors, []);
    } finally { await h.close(); }
  }
}

(async () => {
  await sneakyLynkRoomFollowsCapture();
  // Lynk Live: the real broadcaster and viewer stages, exported from the
  // bundled copy of the screen; the broadcast and viewer hooks are fixtures.
  const liveFixture = `
    import {useState} from 'react';
    export const f=window.fixture={retries:0,states:[],flags:[],canvasEvents:[],mode:'broadcaster',viewerRenders:0};
    const media={state:'live',error:null,isLive:true,viewerCount:1,cameraEnabled:true,micEnabled:true,
      captureError:null,cameraError:null,microphoneError:null,localStream:null,coPublishers:[{path:'lynk/fixture/peer'}],
      goLive:async()=>{},retryCapture:()=>f.retries++,setCameraEnabled:()=>{},setMicEnabled:()=>{},
      attachCanvas:(path,canvas)=>f.canvasEvents.push({path,attached:!!canvas})};
    f.media=media;
    export const useLynkBroadcast=(_id,canPublish)=>{f.flags.push(canPublish);return media};
    export const useLynkViewer=()=>{const[muted,setMuted]=useState(false);f.viewerRenders++;return {...media,publishers:media.coPublishers,muted,setMuted}};`;
  const liveBoundaries = {
    'live-fixture': liveFixture,
    '@dvnt/app/lib/lynk/useLynkBroadcast.web': `export {useLynkBroadcast} from 'live-fixture';`,
    '@dvnt/app/lib/lynk/useLynkViewer.web': `export {useLynkViewer} from 'live-fixture';`,
    '@dvnt/ui': `export {VideoTile} from '${path.join(root, 'packages/ui/src/video/VideoTile.web.tsx')}';`,
    'solito/navigation': `export const useParams=()=>({});export const useRouter=()=>({push(){}});export const useSearchParams=()=>new URLSearchParams();`,
    '@dvnt/app/lib/stores/auth-store': `export const useAuthStore=()=>null;`,
    '@dvnt/app/features/sneaky-lynk/useGenesisRoomAdmission': `export const useGenesisRoomAdmission=()=>null;`,
  };
  const contents = `import React from 'react'; import {createRoot} from 'react-dom/client';
    import {BroadcasterStage,ViewerStage} from ${JSON.stringify(liveScreen)};
    import {f} from 'live-fixture';
    const session={role:'host',leaving:false,leave:async()=>{},onTransportState:state=>{f.states.push(state)}};
    const r=createRoot(document.getElementById('root'));
    f.render=()=>r.render(f.mode==='viewer'?<ViewerStage roomId="fixture" session={{...session}}/>:<BroadcasterStage roomId="fixture" session={session}/>); f.unmount=()=>r.unmount(); f.render();`;
  const livePlugin = {name:'lynk-live-boundaries', setup(b) {
    b.onResolve({filter:/.*/}, args => Object.hasOwn(liveBoundaries, args.path) ? {path:args.path, namespace:'live'} : args.path.startsWith('@dvnt/app/') ? b.resolve(path.join(root, 'packages/app', args.path.slice('@dvnt/app/'.length)), {resolveDir:root, kind:args.kind}) : undefined);
    b.onLoad({filter:/.*/, namespace:'live'}, args => ({loader:'tsx', resolveDir:root, contents:liveBoundaries[args.path]}));
    b.onLoad({filter:/lynk\/\[roomId\]\/web\.tsx$/}, args => ({loader:'tsx', resolveDir:path.dirname(args.path), contents:fs.readFileSync(args.path,'utf8')+'\nexport { BroadcasterStage, ViewerStage };\n'}));
  }};
  const bundle=await build({stdin:{contents,loader:'tsx',resolveDir:root},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},nodePaths:(process.env.NODE_PATH||'').split(path.delimiter).filter(Boolean),define:{'process.env.NODE_ENV':'"test"'},plugins:[livePlugin]});
  const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://example.invalid',runScripts:'outside-only'});
  try {
    const {window}=dom, errors=[];window.addEventListener('error',e=>errors.push(e.message));window.eval(bundle.outputFiles[0].text);
    const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10))}throw new Error('UI fixture did not settle')};
    const button=text=>[...window.document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
    await wait(()=>button('Go Live'));const f=window.fixture;
    button('Go Live').click();await wait(()=>button('Mute'));
    const peer=window.document.querySelector('canvas');assert(peer,'receiving tile remains mounted');
    assert.equal(f.canvasEvents.length,1,'Go Live rerender must not detach receiving audio');
    f.media.captureError=f.media.microphoneError='Microphone permission denied';f.render();
    await wait(()=>window.document.querySelector('[role=alert]'));
    assert.equal(window.document.querySelector('canvas'),peer,'capture failure does not replace peer canvas');
    assert.equal(f.canvasEvents.length,1,'capture failure must not recreate receiving audio player');
    assert.equal(f.flags.at(-1),true,'local capture failure does not revoke publisher role or opt-in');
    assert.match(window.document.querySelector('[role=alert]').textContent,/stay in the room and listen/);
    assert(button('Mic unavailable'),'mic state is not falsely displayed as sending');
    const retry=window.document.querySelector('[aria-label="Retry camera and microphone"]');retry.click();retry.click();
    assert.equal(f.retries,2,'accessible retry action reaches transport');
    f.media.captureError=f.media.microphoneError=null;f.render();await wait(()=>!window.document.querySelector('[role=alert]'));
    assert(button('Mute'));assert.equal(window.document.querySelector('canvas'),peer);
    assert.equal(f.canvasEvents.length,1,'capture recovery must not recreate receiving audio player');
    f.media.error='Credentials rejected';f.media.state='error';f.render();await wait(()=>button('Go Live'));
    assert(f.states.includes('error'),'real authorization failures remain terminal transport errors');
    assert.equal(f.flags.at(-1),false,'fatal transport failure revokes capture opt-in');
    assert.match(window.document.body.textContent,/Credentials rejected/);
    f.mode='viewer';f.media.error=null;f.media.state='live';f.render();
    await wait(()=>f.viewerRenders>0 && button('Mute') && !button('Go Live'));
    const viewerPeer=window.document.querySelector('canvas');assert(viewerPeer);
    const eventsBeforeMute=f.canvasEvents.length;
    button('Mute').click();await wait(()=>button('Unmute'));
    assert.equal(window.document.querySelector('canvas'),viewerPeer);
    assert.equal(f.canvasEvents.length,eventsBeforeMute,'viewer mute must not detach/recreate player');
    const previousViewerRenders=f.viewerRenders;f.render();await wait(()=>f.viewerRenders>previousViewerRenders);
    assert.equal(f.canvasEvents.length,eventsBeforeMute,'unrelated viewer parent render keeps callback ref stable');
    button('Unmute').click();await wait(()=>button('Mute'));
    assert.equal(f.canvasEvents.length,eventsBeforeMute,'viewer unmute keeps the same player');
    f.unmount();assert.equal(window.document.querySelector('canvas'),null);assert.deepEqual(errors,[]);
    assert.deepEqual(Array.from(f.canvasEvents,event=>event.attached),[true,false,true,false],'only actual stage replacement and final cleanup detach');
    console.log('PASS web capture UI: actual broadcaster/viewer + VideoTile/banner, visible retry, capture-error/recovery receive preservation, stable viewer mute/unmute/parent-render refs, error-aware mic, auth-fatal behavior and exact cleanup; SDK/device audio not exercised.');
  } finally {dom.window.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
