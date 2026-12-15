/** Deterministic native presentation contracts with React SSR adapters.
 * Covers labels/disabled affordances only. No hardware or physical device is
 * exercised.
 */
const fs=require('fs'),assert=require('node:assert/strict'),ts=require('typescript'),vm=require('vm'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const root=require('node:path').resolve(__dirname,'..');
function host(tag='div'){return ({children,disabled,accessibilityLabel})=>React.createElement(tag,{disabled,'aria-label':accessibilityLabel},children)}
const chain=new Proxy(()=>chain,{get:()=>chain});
const native={View:host(),Text:host('span'),Pressable:host('button'),Modal:host(),ScrollView:host(),ActivityIndicator:host('i'),useWindowDimensions:()=>({width:390,height:844}),StyleSheet:{create:x=>x},Animated:{View:host(),Text:host('span'),Value:class{interpolate(){return 1}},parallel:()=>({start(){},stop(){}}),timing:()=>({start(){}})},Easing:{in:()=>{},out:()=>{},cubic:()=>{}}};
const mods={'react':React,'react/jsx-runtime':require('react/jsx-runtime'),'zustand':require('zustand'),'zustand/vanilla':require('zustand/vanilla'),'react-native':native,'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0,left:0,right:0})},'lucide-react-native':new Proxy({},{get:(_,name)=>()=>React.createElement('i',null,name)}),'react-native-reanimated':{__esModule:true,default:{View:host()},FadeInRight:chain,FadeOutRight:chain,useReducedMotion:()=>true},'expo-haptics':{},'@dvnt/app/components/media/DVNTLiquidGlass':{DVNTLiquidGlass:host()}};
function load(rel){const module={exports:{}};const js=ts.transpileModule(fs.readFileSync(root+'/'+rel,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;vm.runInNewContext(js,{require:n=>n==='./controls-layout'?load('packages/app/features/sneaky-lynk/ui/controls-layout.ts'):n.startsWith('../stores/')?load('packages/app/features/sneaky-lynk/stores/'+n.slice(10)+'.ts'):mods[n]||{},module,exports:module.exports,setTimeout,clearTimeout,console},{filename:rel});return module.exports;}
const render=(C,p)=>renderToStaticMarkup(React.createElement(C,p));
const {RoomConnectionNotice}=load('packages/app/features/sneaky-lynk/ui/RoomConnectionNotice.tsx');
assert.equal(render(RoomConnectionNotice,{status:'connected',admitted:true}),'');
assert.match(render(RoomConnectionNotice,{status:'disconnected',admitted:false,onRetry:async()=>true}),/Try again/);
const exhausted=render(RoomConnectionNotice,{status:'disconnected',admitted:false,exhausted:true,onRetry:async()=>true});assert.match(exhausted,/Automatic reconnect attempts have stopped/);assert.doesNotMatch(exhausted,/Try again/);assert.match(exhausted,/aria-label="Rejoin this Lynk"/);
const {RoomFullSheet}=load('packages/app/features/sneaky-lynk/ui/RoomFullSheet.tsx');
const full=render(RoomFullSheet,{visible:true,capacity:{current:12,max:12,isHost:false},onClose(){},onSeatOpen(){},onUpgrade(){}});assert.match(full,/Try again/);assert.doesNotMatch(full,/Notify|Watching|Pay \$2.99/);
const busy=render(RoomFullSheet,{visible:true,retrying:true,capacity:{current:12,max:12,isHost:false}});assert.match(busy,/disabled=""/);assert.match(busy,/Trying again/);
const {ControlsBar}=load('packages/app/features/sneaky-lynk/ui/ControlsBar.tsx');
const dock=render(ControlsBar,{isMuted:true,isVideoEnabled:false,hasVideo:true,handRaised:false,localRole:'participant',onLeave(){},onToggleMute(){},onToggleVideo(){},onToggleHand(){},onOpenChat(){},onSendReaction(){}});assert.match(dock,/Mic off/);assert.match(dock,/Cam off/);assert.match(dock,/Leave/);assert.match(dock,/Raise hand/);
const leavingOn=render(ControlsBar,{isLeaving:true,isMuted:false,isVideoEnabled:true,hasVideo:true,handRaised:false,localRole:'host'});assert.match(leavingOn,/<button aria-label="Mute microphone"/);assert.match(leavingOn,/<button aria-label="Turn camera off"/);assert.match(leavingOn,/<button disabled="" aria-label="Leaving room"/);const leavingOff=render(ControlsBar,{isLeaving:true,isMuted:true,isVideoEnabled:false,hasVideo:true,handRaised:false,localRole:'host'});assert.match(leavingOff,/<button disabled="" aria-label="Unmute microphone"/);assert.match(leavingOff,/<button disabled="" aria-label="Turn camera on"/);
// Real native room screen (scripts/lib/native-room-harness.cjs): every
// admission route goes through the reviewed-media join, a late permission
// answer cannot start a replaced preview, and an open full sheet never probes.
async function roomBehaviour(){
  const {createNativeRoomHarness}=require('./lib/native-room-harness.cjs');
  const SHEET={within:'[role="dialog"]'};
  const withRoom=async(run)=>{const h=await createNativeRoomHarness();try{await run(h);}finally{await h.dispose();}};
  const assertReviewedJoins=(h,expected)=>{let cam=false,mic=false,joins=0;for(const call of h.f.calls){if(call.name==='media.setCameraEnabled'&&call.args[0]===false)cam=true;if(call.name==='media.setMicEnabled'&&call.args[0]===false)mic=true;if(call.name==='videoApi.joinRoom'){assert.ok(cam&&mic,'camera and microphone are off before join '+(joins+1));assert.equal(call.args[0].anonymous,true,'join '+(joins+1)+' keeps the anonymous choice');cam=mic=false;joins++;}}assert.equal(joins,expected);};
  await withRoom(async(h)=>{
    // Mount join fails, then the connection notice retry, the full sheet retry and an automatic retry each join again.
    const answers=[()=>({ok:false,error:{code:'internal',message:'Upstream timeout'}}),()=>h.f.fullResponse(),()=>h.f.fullResponse(),(r)=>h.f.joinResponse(r.roomId,r.anonymous)];
    h.joinWith((request)=>answers.shift()(request));
    await h.enterRoom({anonymous:true,camera:true,microphone:true});
    assert.ok(h.f.toasts.some((t)=>t.title==="Couldn't join"));
    await h.press('Try again');
    assert.match(h.text(),/This Lynk is full/);
    await h.press('Try again',SHEET);
    await h.press('Try automatically',SHEET);
    await h.advance(10000);
    assert.equal(h.f.broadcast.room,h.f.roomId,'the automatic retry admits');
    assertReviewedJoins(h,4);
  });
  await withRoom(async(h)=>{
    // A permission answer that arrives after the review was replaced never starts that preview.
    h.f.permissions.camera=false;const late=h.deferred();h.f.permissionRequests.camera=late.promise;
    await h.render();await h.press('Turn camera on');
    await h.blur();await h.focus();
    await h.act(()=>late.resolve(true));
    assert.equal(h.f.preview.starts,0);assert.ok(h.has('Turn camera on'));
    const again=h.deferred();h.f.permissions.camera=false;h.f.permissionRequests.camera=again.promise;
    await h.press('Turn camera on');await h.unmount();
    await h.act(()=>again.resolve(true));
    assert.equal(h.f.preview.starts,0,'a late answer after leaving the screen starts nothing');
  });
  await withRoom(async(h)=>{
    // An open full sheet makes no capacity or admission requests by itself.
    h.joinWith(()=>h.f.fullResponse());await h.enterRoom();
    const mark=h.f.calls.length;await h.advance(5*60000);
    assert.deepEqual(h.callsSince(mark).filter((n)=>n!=='sneakyLynkApi.heartbeat'&&/^(videoApi|sneakyLynkApi|supabase)\./.test(n)),[]);
  });
}
roomBehaviour().then(()=>{
console.log('PASS: native dock, recovery, capacity busy/manual-only, prejoin permission/lifetime and real retry behaviour (SSR presentation and the real room screen with faked media, network and platform).');}).catch((error)=>{console.error(error);process.exitCode=1;});
