#!/usr/bin/env node
// Actual event cards; local fixtures only. Native primitives adapted to DOM:
// native structure/semantics are tested, not iOS rendering or Dynamic Type.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..');
const paths = [...(process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean), ROOT];
const resolve = n => require.resolve(n, {paths});
const load = n => require(resolve(n));
(async () => {
 const native = `import React from 'react';
 function adapt(tag,base=''){return ({children,className='',testID,accessibilityLabel,accessibilityRole,accessibilityState,accessibilityLiveRegion,onPress,style,disabled})=>React.createElement(tag,{'data-testid':testID,'aria-label':accessibilityLabel,role:accessibilityRole==='header'?'heading':accessibilityRole,'aria-level':accessibilityRole==='header'?3:undefined,'aria-live':accessibilityLiveRegion,'aria-busy':accessibilityState?.busy,disabled,onClick:onPress,className:base+' '+className,style},children)}
 export const View=adapt('div','flex flex-col');export const Text=adapt('span');export const Pressable=adapt('button','flex');export const ScrollView=adapt('div','overflow-y-auto');export const ActivityIndicator=()=>null;export const Switch=({value,onValueChange,accessibilityLabel})=><input type='checkbox' aria-label={accessibilityLabel} checked={value} onChange={e=>onValueChange(e.target.checked)}/>;`;
 const bundle = await load('esbuild').build({stdin:{resolveDir:ROOT,loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {EventLynkCard as Web} from './packages/app/features/events/ui/EventLynkCard.web';
 import {EventLynkCard as Native} from './packages/app/features/events/ui/EventLynkCard.tsx';
 import {EventLynkSetup as WebSetup} from './packages/app/features/events/ui/EventLynkSetup.web';
 import {EventLynkSetup as NativeSetup} from './packages/app/features/events/ui/EventLynkSetup.tsx';
 const f=window.fixture={calls:0,retries:0,rail:'web',props:{roomId:'exact-event-room',signedIn:true,mayHost:true,view:{state:'ready',count:30,waiting:Array.from({length:30},(_,i)=>({userId:'row-'+i,displayName:'SECRET NAME',username:'SECRET USERNAME',avatar:null,joinedAt:new Date(Date.now()-i*60000).toISOString()}))},isLoading:false,isError:false,isTerminal:false,isLive:false,isOpening:false}};
 const root=createRoot(document.getElementById('root'));f.render=(patch={})=>{Object.assign(f.props,patch);const C=f.rail==='web'?Web:Native;if(f.setup){const S=f.rail==='web'?WebSetup:NativeSetup;root.render(<S enabled={f.enabled} onChange={v=>{f.enabled=v;f.render()}}/>);return;}root.render(<C {...f.props} onOpen={()=>{f.calls++;f.render({isOpening:true})}} onBuy={()=>{f.buys=(f.buys||0)+1}} onRetry={()=>f.retries++}/>)};f.render();
 `},bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',nodePaths:paths,alias:Object.fromEntries(['react','react-dom'].map(n=>[n,path.dirname(resolve(n+'/package.json'))])),plugins:[{name:'native-boundaries',setup(b){b.onResolve({filter:/^(react-native|lucide-react-native)$/},a=>({path:a.path,namespace:'fake'}));b.onLoad({filter:/.*/,namespace:'fake'},a=>({contents:a.path==='react-native'?native:`export {CalendarClock,CalendarPlus,Radio,ShieldCheck,Ticket} from 'lucide-react';`,loader:'tsx',resolveDir:ROOT}));b.onResolve({filter:/^@dvnt\/app\//},a=>b.resolve(path.join(ROOT,'packages/app',a.path.slice(10)),{resolveDir:ROOT,kind:a.kind}));}}]});
 const tw=path.dirname(resolve('tailwindcss/package.json'));
 const css=await load('postcss')([load('@tailwindcss/postcss')({base:ROOT})]).process(`@import "${tw}/theme.css" layer(theme); @import "${tw}/preflight.css" layer(base); @import "${tw}/utilities.css" important; @theme {--color-primary:#8A40CF;--color-primary-foreground:#fff;--color-foreground:#fafafa;--color-muted-foreground:#a1a1aa;--color-secondary:#27272a;--color-card:#18181b;--color-border:#303036;} @source "${ROOT}/packages/app/features/events/ui";`,{from:path.join(ROOT,'event-card-fixture.css')});
 const browser=await load('playwright')[process.env.LYNK_BROWSER || 'chromium'].launch({headless:true});
 try {for(const rail of ['web','native'])for(const width of [320,390,1280]){
  const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<div id="root" style="max-width:680px;margin:24px auto"></div>');await page.addStyleTag({content:'body{background:#09090b;color:white}'+css.css});await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(r=>{window.fixture.rail=r;window.fixture.render()},rail);
  const button=page.getByTestId('event-lynk-open');await button.waitFor();
  assert.match(await page.locator('body').innerText(),/30 people waiting/);assert.doesNotMatch(await page.locator('body').innerText(),/SECRET/);
  assert.equal(await page.getByText('Member waiting',{exact:true}).count(),30);
  const list=page.getByLabel('People waiting for this event Lynk');assert.ok(await list.evaluate(el=>el.scrollHeight>el.clientHeight));await list.evaluate(el=>el.scrollTop=el.scrollHeight);assert.ok(await list.evaluate(el=>el.scrollTop>0));
  if(process.env.LYNK_CARD_EVIDENCE){fs.mkdirSync(process.env.LYNK_CARD_EVIDENCE,{recursive:true});await page.screenshot({path:path.join(process.env.LYNK_CARD_EVIDENCE,rail+'-'+width+'-waiting.png'),fullPage:true});}
  assert.ok((await button.boundingBox()).height>=44);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  if(rail==='web'){await button.focus();await page.keyboard.press('Enter')}else await button.click();
  await page.waitForFunction(()=>document.querySelector('[data-testid=event-lynk-open]').disabled);assert.equal(await button.isDisabled(),true);await button.evaluate(el=>el.click());assert.equal(await page.evaluate(()=>window.fixture.calls),1);
  await page.evaluate(()=>window.fixture.render({isOpening:false,isError:true}));await page.getByRole('button',{name:'Retry waiting room'}).click();assert.equal(await page.evaluate(()=>window.fixture.retries),1);assert.equal(await page.getByTestId('event-lynk-host-panel').count(),0);
  await page.evaluate(()=>window.fixture.render({isError:false,isTerminal:true}));await page.waitForTimeout(30);assert.equal(await button.isDisabled(),true);assert.match(await button.innerText(),/ended/);
  await page.evaluate(()=>window.fixture.render({isTerminal:false,isLoading:true,view:null}));await page.waitForTimeout(30);assert.equal(await button.isDisabled(),true);assert.match(await button.innerText(),/Checking/);
  await page.evaluate(()=>window.fixture.render({isLoading:false,isLive:true}));await page.waitForTimeout(30);assert.match(await button.innerText(),/Enter event Lynk/);
  await page.evaluate(()=>window.fixture.render({signedIn:false,mayHost:true,isLive:true}));await page.waitForTimeout(30);assert.match(await button.innerText(),/Sign in/);assert.equal(await page.getByTestId('event-lynk-host-panel').count(),0);assert.doesNotMatch(await page.locator('body').innerText(),/Live now|Host access/);
  await page.evaluate(()=>window.fixture.render({signedIn:true,mayHost:false}));await page.waitForTimeout(30);assert.match(await button.innerText(),/Enter/);assert.equal(await page.getByTestId('event-lynk-host-panel').count(),0);
  await page.evaluate(()=>window.fixture.render({mayHost:true,isLive:false,view:{state:'ready',count:0,waiting:[]}}));await page.waitForTimeout(30);assert.match(await page.locator('body').innerText(),/No one waiting yet/);
  await page.addStyleTag({content:'html{font-size:24px}'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'150% text has no horizontal overflow');assert.ok((await button.boundingBox()).height>=44);
  await page.addStyleTag({content:'html{font-size:16px}'});
  assert.deepEqual(errors,[]);
  if(process.env.LYNK_CARD_EVIDENCE){fs.mkdirSync(process.env.LYNK_CARD_EVIDENCE,{recursive:true});await page.screenshot({path:path.join(process.env.LYNK_CARD_EVIDENCE,rail+'-'+width+'.png'),fullPage:true});}
  // Guest side of a ticketed Sneaky Lynk event: every state says what it is in words and has at most one primary action.
  const card=page.getByTestId('event-lynk-card');const fits=async label=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,label+' fits the viewport');
  const guest={hasTicket:false,ticketUnknown:false,startsAt:new Date(Date.now()+2*3600e3+5*60e3+30e3).toISOString(),startLabel:'Fri, Dec 4, 8:00 PM EST',live:false,ended:false,cancelled:false,hostNoShow:false};
  const show=(g,patch={})=>page.evaluate(([g,patch])=>window.fixture.render({signedIn:true,mayHost:false,isLive:false,isOpening:false,isLoading:false,view:null,...patch,guest:g}),[{...guest,...g},patch]);
  const calls=()=>page.evaluate(()=>[window.fixture.calls,window.fixture.buys||0]);const [opened,bought]=await calls();
  await show({});const buy=page.getByRole('button',{name:'Get a ticket',exact:true});await buy.waitFor();
  assert.match(await card.innerText(),/Ticket required/);assert.match(await card.innerText(),/Starts in 2 h \d+ min/);assert.match(await card.innerText(),/Starts Fri, Dec 4, 8:00 PM EST/);
  assert.doesNotMatch(await card.innerText(),/Members only|available space/);assert.equal(await page.getByTestId('event-lynk-open').count(),0);assert.equal(await card.getByRole('button').count(),1);
  assert.ok((await buy.boundingBox()).height>=44);await fits('buy');
  if(rail==='web'){await buy.focus();await page.keyboard.press('Enter')}else await buy.click();assert.deepEqual(await calls(),[opened,bought+1],'buying never opens the Lynk');
  await page.addStyleTag({content:'html{font-size:24px}'});await fits('buy at 150% text');assert.ok((await buy.boundingBox()).height>=44);await page.addStyleTag({content:'html{font-size:16px}'});
  await show({},{signedIn:false});const signIn=page.getByRole('button',{name:'Sign in to get a ticket',exact:true});await signIn.waitFor();assert.ok((await signIn.boundingBox()).height>=44);assert.equal(await page.getByRole('button',{name:'Get a ticket',exact:true}).count(),0);assert.equal(await card.getByRole('button').count(),1);await fits('signed out');
  await signIn.click();await page.waitForTimeout(30);assert.deepEqual(await calls(),[opened+1,bought+1]);
  await show({hasTicket:true});const enter=page.getByRole('button',{name:'Enter the waiting room',exact:true});await enter.waitFor();
  assert.match(await card.innerText(),/You have a ticket/);assert.match(await card.innerText(),/Starts in 2 h \d+ min/);assert.match(await card.innerText(),/your ticket is refunded automatically/);assert.equal(await page.getByTestId('event-lynk-buy').count(),0);assert.ok((await enter.boundingBox()).height>=44);await fits('upcoming');
  await enter.click();await page.waitForFunction(()=>document.querySelector('[data-testid=event-lynk-open]').disabled);assert.match(await page.getByTestId('event-lynk-open').innerText(),/Opening Lynk/);assert.deepEqual(await calls(),[opened+2,bought+1]);
  await show({hasTicket:true,live:true});const join=page.getByRole('button',{name:'Join',exact:true});await join.waitFor();assert.match(await card.innerText(),/Live now/);assert.match(await card.innerText(),/The Lynk is live/);assert.ok((await join.boundingBox()).height>=44);await fits('live');
  await show({ticketLookupFailed:true});const retries=await page.evaluate(()=>window.fixture.retries);
  await page.getByRole('button',{name:'Check again',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.fixture.retries),retries+1);
  assert.deepEqual(await calls(),[opened+2,bought+1],'retry does not start checkout or enter the room');
  await show({ticketUnknown:true});await page.getByText('Checking your ticket…',{exact:true}).waitFor();assert.equal(await page.getByTestId('event-lynk-open').isDisabled(),true);assert.equal(await page.getByTestId('event-lynk-buy').count(),0);
  for(const [g,text] of [[{cancelled:true,hostNoShow:true,hasTicket:true},/within 15 minutes of the start time, so the event was cancelled\. Your ticket is refunded automatically\./],[{cancelled:true},/This event was cancelled/],[{ended:true,hasTicket:true,live:true},/This Lynk has ended/]]){
   await show(g);await page.getByText(text).first().waitFor();assert.equal(await card.getByRole('button').count(),0,'a statement has nothing to press');assert.doesNotMatch(await card.innerText(),/Live now|Get a ticket/);await fits('statement');}
  await page.evaluate(()=>{window.fixture.cal=0;window.fixture.props.onAddToCalendar=()=>{window.fixture.cal++}});
  await show({});const cal=page.getByRole('button',{name:'Add to calendar',exact:true});await cal.waitFor();assert.ok((await cal.boundingBox()).height>=44,'calendar target is at least 44 px');await fits('calendar');
  if(rail==='web'){await cal.focus();await page.keyboard.press('Enter')}else await cal.click();assert.equal(await page.evaluate(()=>window.fixture.cal),1);
  await show({hasTicket:true,live:true});await page.getByRole('button',{name:'Join',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Add to calendar'}).count(),0,'no calendar once live');
  await show({admission:{priceCents:1500,varies:false,seatsLeft:3,soldOut:false}});await page.getByText('$15 · 3 seats left',{exact:true}).waitFor();await fits('offer');
  await show({admission:{priceCents:1500,varies:false,seatsLeft:0,soldOut:true}});await page.getByText(/This Lynk is sold out/).waitFor();assert.equal(await page.getByTestId('event-lynk-buy').count(),0);assert.match(await card.innerText(),/Sold out/);await fits('sold out');
  await show({cancelled:true,hostNoShow:true,hostNoShowKind:'ended_early',hasTicket:true});await page.getByText(/ended within 10 minutes of going live/).waitFor();
  await show({hasTicket:true,lifecycle:'ended'});await page.getByText('This Lynk has ended',{exact:true}).waitFor();await page.waitForTimeout(30);assert.equal(await page.getByRole('button',{name:'Enter the waiting room'}).count(),0);
  await page.evaluate(()=>{delete window.fixture.props.onAddToCalendar});
  console.log('WS5 extra '+rail+' '+width+': calendar 44px + keyboard, offer, sold out, ended-early refund, server-ended holder');
  assert.deepEqual(errors,[]);
  await page.evaluate(()=>{window.fixture.setup=true;window.fixture.enabled=false;window.fixture.render()});await page.getByRole('checkbox').check();await page.getByText('Created on publish · not live yet').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'setup fits viewport');await page.addStyleTag({content:'html{font-size:24px}'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'setup fits enlarged text');
  console.log('PASS '+rail+' '+width+': privacy, 30 bounded rows, focus/action, pending lock, error/retry, loading, terminal, live, signed out, guest, empty, and Sneaky Lynk event buy/upcoming/live/checking/ended/cancelled/no-show');await page.close();
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
