// Mount the real composer/editor, draft stores, publication hook and queue.
// Only auth, upload/network, navigation and unrelated presentation boundaries are
// fixtures. Default is Chromium; --dom is an offline ReactDOM/jsdom fallback.
const fs = require('node:fs');
const tron = require('./lib/tron-harness.cjs');
const path = require('node:path');
const http = require('node:http');
const esbuild = require('esbuild');
const ROOT = path.resolve(__dirname, '..');
const fixture = {
  // Lease-enabled behavior is covered separately; caption/import fixtures keep
  // the rollout disabled and preserve the current post/upload snapshot.
  '@dvnt/app/lib/media/use-post-media-lease': `export const usePostMediaLease=(_id,media)=>media;export const useLeasedPost=post=>post;`,
  '@dvnt/app/lib/media/use-handoff-upload-lease': `export const useHandoffUploadLease=asset=>asset;`,
  '@dvnt/app/lib/media/handoff-upload-lease': `export const withLeasedHandoffScan=async(media,_signal,scan)=>scan(media);`,
  // Classification has its own contract. Keep caption/queue tests deterministic.
  './nudity-scan.web': `import {state} from 'caption-fixture';export const scanPostMedia=async()=>state.stallScan ? new Promise(resolve=>{state.finishScan=resolve}) : state.scanResult;`,
  'caption-fixture': `export const state={scanResult:{flagged:false,incomplete:false},post:{id:'7',kind:'media',caption:'Old #caption',author:{id:'1'},media:[]},published:[],updated:[],editorRead:null,navigations:[],uploads:[],people:[]};
    export const router={push:p=>state.navigations.push(p),replace:p=>state.navigations.push(p),back:()=>state.navigations.push('back')};
    export const createPost=async input=>{state.published.push(input);return {id:77}};
    export const uploadMultiple=async files=>{state.uploads.push(files);return files.map(file=>({success:true,type:file.type,url:'https://fixture.invalid/image.jpg'}))};`,
  // App-assisted import has separate React/IndexedDB contracts; keep this caption harness offline.
  './native-live-photo-handoff.web': `export const NativeLivePhotoHandoff=()=>null;`,
  'next/dynamic': `export default ()=>()=>null;`,
  'solito/navigation': `export {router as unused} from 'caption-fixture';import {router} from 'caption-fixture';export const useRouter=()=>router;export const useParams=()=>({id:'7'});`,
  'react-native': `export const Platform={OS:'web'};`,
  'lucide-react': ['Hash','X','ImagePlus','MapPin','Trash2','Plus','Type','Image','CalendarPlus','Crop','ArrowUp','ArrowDown','AlertCircle','Flame','ImageIcon','Play'].map(n=>`export const ${n}=()=>null;`).join('\n'),
  'react-native-mmkv': `export const createMMKV=()=>{throw new Error('native-only fixture')};`,
  '@dvnt/app/lib/hooks/use-verified-gate': `export const useVerifiedGate=()=> (_action,run)=>run();`,
  '@dvnt/app/lib/hooks/use-posts': `import {state,createPost} from 'caption-fixture';export const useCreatePost=()=>({mutateAsync:createPost});export const usePost=(id,editor)=>{state.editorRead={id,editor};return {data:state.post,isLoading:false,isError:false}};export const postKeys={detail:id=>['post',id],feedInfiniteAll:()=>['feed'],feedInfinite:()=>['feed'],profilePosts:()=>['profile']};`,
  '@dvnt/app/lib/hooks/use-media-upload': `import {uploadMultiple} from 'caption-fixture';export const useMediaUpload=()=>({uploadMultiple});`,
  '@dvnt/app/lib/stores/auth-store': `const state={user:{id:'1',authId:'owner',username:'member'}};export const useAuthStore=select=>select(state);useAuthStore.getState=()=>state;`,
  '@dvnt/app/lib/api/post-tags': `import {state} from 'caption-fixture';export const postTagsApi={addTags:async(id,tags)=>{state.people.push({id,tags})},getTagsForPost:async()=>[]};`,
  '@dvnt/app/lib/api/posts': `import {state} from 'caption-fixture';export const postsApi={updatePostWeb:async(id,input)=>{state.updated.push({id,input});return {id}}};`,
  '@dvnt/app/lib/media/persist-local-selection': `export const POST_MEDIA_SCOPE='fixture';export const persistLocalMediaSelection=async uri=>uri;export const deletePersistedMediaSelection=async()=>{};`,
  '@dvnt/app/lib/posts/first-post-event': `export const assertFirstPostPublishable=async()=>{};`,
  '@dvnt/app/lib/profile/new-member-progress': `export const fetchNewMemberProgress=async()=>({step:'complete',hasPost:true});`,
  '@dvnt/app/lib/stores/first-post-offer-store': `export const useFirstPostOfferStore={getState:()=>({pendingEventId:null,clearPending(){}})};`,
  '@dvnt/app/lib/stores/ui-store': `export const useUIStore=select=>select({showToast:(_kind,_title,message)=>{throw new Error(message)}});`,
  '@dvnt/app/lib/stores/camera-result-store': `export const useCameraResultStore=select=>select({result:null});`,
  '@dvnt/app/lib/hooks/use-responsive-grid': `export const useResponsiveGrid=()=>({columns:2});`,
  '@dvnt/app/lib/stores/app-store': `export const useAppStore={getState:()=>({nsfwEnabled:false})};`,
  '@dvnt/ui': `export const FormField=({children,label})=><label>{label}{children}</label>;export const StickySaveBar=()=>null;export const useDirtyGuard=()=>{};`,
  '@tanstack/react-query': `export const useQuery=()=>({data:[]});export const useQueryClient=()=>({cancelQueries:async()=>{},getQueryData:()=>undefined,setQueryData(){},invalidateQueries(){}});export const useMutation=options=>({isPending:false,mutate:async(input,handlers)=>{await options.mutationFn(input);handlers?.onSuccess?.()}});`,
};
const scenario = `import React,{act} from 'react';import {createRoot} from 'react-dom/client';
import {CreatePostScreen} from './packages/app/features/create/create-post.web';
import {EditPostScreen} from './packages/app/features/post/edit-post.web';
import {useCreatePostStore} from '@dvnt/app/lib/stores/create-post-store';
import {DEFAULT_TEXT_POST_THEME,TEXT_POST_THEMES} from '@dvnt/app/lib/posts/text-post';
import {useEditPostStore} from './packages/app/features/post/edit-post-store';
import {state} from 'caption-fixture';
import {POST_LINK_ERROR} from '@dvnt/app/lib/posts/post-link';
import {clearUserDataFromStorage,registerUserDataReset} from '@dvnt/app/lib/utils/storage';
window.IS_REACT_ACT_ENVIRONMENT=true;
const check=(value,message)=>{if(!value)throw new Error(message)};
const root=createRoot(document.getElementById('root'));
const store=useCreatePostStore;
const media=[{id:'image',uri:'https://fixture.invalid/local.jpg',type:'image'}];
const button=name=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===name);
const flush=async run=>{await act(async()=>{await run?.();await new Promise(resolve=>setTimeout(resolve,0))})};
const setInput=async value=>{await flush(()=>{const input=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))})};
const restore=async(version,draft)=>{await flush(async()=>{store.getState().reset();localStorage.setItem('create-post-storage',JSON.stringify({version,state:draft}));await store.persist.rehydrate()})};
window.runCaptionScenarios=async()=>{
  await restore(0,null);
  check(store.getState().caption==='', 'malformed legacy draft does not break hydration');
  await restore(0,{caption:27,tags:{bad:true}});
  check(store.getState().caption==='', 'malformed caption and tags do not break migration');
  await restore(1,{caption:null,tags:null});
  check(store.getState().caption===''&&store.getState().tags.length===0,'malformed current draft is sanitized');
  check(store.getState().textTheme===DEFAULT_TEXT_POST_THEME,'fresh and malformed drafts use DVNT branding');
  for(const textTheme of Object.keys(TEXT_POST_THEMES)){
    await restore(1,{postKind:'text',textTheme,caption:'Saved caption',tags:['music'],textSlides:[{id:'saved',order:0,content:'Saved text'}]});
    check(store.getState().textTheme==='deviant','saved new-post draft uses DVNT branding, not '+textTheme);
    check(store.getState().textSlides[0].content==='Saved text'&&store.getState().caption==='Saved caption'&&store.getState().tags[0]==='music','theme migration preserves draft content');
  }
  await restore(0,{caption:'Hello #Café',tags:['CAFÉ','東京']});
  check(store.getState().caption==='Hello #Café\\n#東京','legacy media tags migrate once, case-insensitively');
  check(store.getState().tags.length===0,'migrated media tags clear');
  await flush(()=>store.getState().setCaption('Hello'));
  await flush(()=>store.persist.rehydrate());
  check(store.getState().caption==='Hello','deleted migrated tags do not return after reload');
  await restore(0,{postKind:'text',tags:['music'],textSlides:[{id:'1',order:0,content:'Text card'}]});
  check(store.getState().tags[0]==='music','legacy text-card tags are preserved');
  await flush(()=>root.render(<CreatePostScreen/>));
  check(!!document.querySelector('input[placeholder="Add tag"]'),'text-card tag input stays available');
  const assertBottomShare=()=>{
    const share=button('Share');
    const footer=document.querySelector('[data-testid="composer-publish-footer"]');
    check(!!footer&&footer.contains(share),'Share lives in the bottom publish footer');
    check(document.querySelectorAll('[data-testid="composer-publish-footer"] button').length===1,'only one publish action');
    check(document.querySelectorAll('button').length>0&&Array.from(document.querySelectorAll('button')).filter(b=>b.textContent.trim()==='Share').length===1,'no duplicate header Share action');
    check(Array.from(document.querySelectorAll('textarea')).every(input=>!!(input.compareDocumentPosition(footer)&Node.DOCUMENT_POSITION_FOLLOWING)),'Share follows all draft inputs');
    check(footer.parentElement.lastElementChild===footer,'publish footer is the last composer section');
  };
  assertBottomShare();
  check(!!(document.querySelector('textarea').compareDocumentPosition(document.querySelector('input[placeholder="Add tag"]'))&Node.DOCUMENT_POSITION_FOLLOWING),'Add tags is below the text-only caption');
  check(Object.values(TEXT_POST_THEMES).every(theme=>!button(theme.label)),'no theme/color choices remain in text creation');
  await flush(()=>store.getState().setPostKind('media'));
  await flush(()=>store.persist.rehydrate());
  await flush(()=>store.getState().setPostKind('text'));
  check(store.getState().tags[0]==='music','text tags survive mode round trip and reload');
  check(store.getState().textTheme==='deviant','mode round trip and reload retain DVNT branding');
  await flush(()=>{store.getState().setPostKind('media');store.getState().setSelectedMedia(media)});
  assertBottomShare();
  check(!document.querySelector('input[placeholder="Add tag"]'),'media only has inline caption tags');
  check(document.querySelector('textarea').maxLength===8000,'hashtags can exceed the prose input ceiling');
  const caption='x'.repeat(2200)+'\\n#Café #東京';
  await setInput(caption);
  check(store.getState().caption===caption,'pasted caption reaches real draft store intact');
  check(document.body.textContent.includes('2200/2200'),'prose-only counter at boundary');
  check(!button('Share').disabled,'valid caption plus hashtags can share');
  // A half-typed link blocks Share before the field has shown its error.
  // Share stays operable, explains itself on press and never publishes.
  await flush(()=>store.getState().setLinkUrl('example.com'));
  const linkInput=document.querySelector('input[type="url"]');
  const linkAlert=()=>Array.from(document.querySelectorAll('[role="alert"]')).find(node=>node.textContent===POST_LINK_ERROR);
  check(!linkAlert(),'no link error before the field is left or Share is pressed');
  check(!button('Share').disabled&&button('Share').getAttribute('aria-disabled')==='true','an invalid link leaves Share focusable but marked unavailable');
  check(!button('Share').hasAttribute('aria-describedby'),'Share points at no message while none is shown');
  await flush(()=>button('Share').click());
  check(state.published.length===0&&state.uploads.length===0,'pressing Share with an invalid link does not publish');
  check(!!linkAlert(),'pressing Share shows the link error');
  check(document.activeElement===linkInput,'pressing Share moves focus to the link field');
  check(button('Share').getAttribute('aria-describedby')===linkAlert().id,'Share is described by the link error');
  check(linkInput.getAttribute('aria-describedby')===linkAlert().id,'the link field is described by the same error');
  await flush(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(linkInput,'https://example.com/a');linkInput.dispatchEvent(new Event('input',{bubbles:true}))});
  check(!linkAlert()&&!button('Share').hasAttribute('aria-disabled')&&!button('Share').hasAttribute('aria-describedby'),'a valid link clears the error and restores Share');
  await flush(()=>store.getState().setLinkUrl(''));
  await flush(()=>{store.getState().setLinkUrl('example.com');store.getState().setCaption('x'.repeat(2201))});
  check(button('Share').getAttribute('aria-disabled')==='true','an invalid link keeps Share explainable alongside other draft errors');
  await flush(()=>store.getState().setLinkUrl(''));
  await setInput(caption);
  await setInput('x'+caption);
  check(button('Share').disabled,'overlong prose disables Share');
  check(!!document.querySelector('[role="alert"]'),'overlong caption shows explanation');
  await setInput(Array(31).fill('#same').join(' '));
  check(button('Share').disabled,'hashtag abuse bound disables Share');
  await setInput(caption);
  state.scanResult={flagged:true,incomplete:false};
  await flush(()=>{button('Share').click();button('Share')?.click()});
  check(state.published.length===0&&state.uploads.length===0,'flagged media cannot upload before review');
  check(!!button('Review draft'),'flagged media shows the real review dialog');
  await flush(()=>button('Review draft').click());
  check(store.getState().caption===caption&&state.published.length===0,'cancel review preserves draft without publishing');
  state.stallScan=true;
  await flush(()=>button('Share').click());
  check(!!state.finishScan&&!!button('Posting…')?.disabled,'stalled scan holds the real draft without uploading');
  check(!button('Review manually')&&!button('Cancel check'),'no extra reviewer controls');
  const deadline=Date.now()+7000;
  while(state.published.length===0&&Date.now()<deadline) await flush(()=>new Promise(resolve=>setTimeout(resolve,50)));
  check(state.published.length===1&&!document.querySelector('dialog[open]'),'one Share survives a stalled advisory check without a second prompt');
  await flush(()=>state.finishScan({flagged:true,incomplete:false}));
  check(state.published.length===1,'repeated Share only publishes once');
  check(state.published[0].content===caption,'actual publish hook keeps inline caption without text-card tags');
  check(state.uploads.length===1,'real queue still uploads the selected media once');
  check(store.getState().caption==='','successful publication resets draft');
  check(store.getState().textTheme==='deviant','reset keeps the new-post branded default');
  await flush(()=>{store.getState().setPostKind('text');store.getState().updateTextSlide(0,'A branded text post')});
  await flush(()=>{const input=document.querySelector('input[placeholder="Add tag"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'DVNT');input.dispatchEvent(new Event('input',{bubbles:true}))});
  await flush(()=>button('Add').click());
  check(store.getState().tags[0]==='dvnt','moved Add tags controls still update the draft');
  await flush(()=>button('dvnt').click());
  check(store.getState().tags.length===0,'moved tag chips still remove tags');
  await flush(()=>{store.getState().addTag('community');button('New Slide').click()});
  await setInput('Second branded slide');
  await flush(()=>button('Share').click());
  check(state.published.length===2,'text creation still publishes through the real queue');
  check(state.published[1].kind==='text'&&state.published[1].textTheme==='deviant','text publication submits DVNT branding');
  check(JSON.stringify(state.published[1].slides)===JSON.stringify(['A branded text post','Second branded slide\\n#community']),'slides and tags survive branded text publication');
  check(state.uploads.length===1,'text publication does not upload media');
  await flush(()=>{useEditPostStore.getState().reset();root.render(<EditPostScreen/>)});
  check(state.editorRead?.id==='7'&&state.editorRead.editor===true,'web editor uses the dedicated read projection');
  check(document.querySelector('textarea').value==='Old #caption','edit reopens stored inline hashtags');
  await setInput(caption);
  check(!button('Save').disabled,'editor accepts boundary prose plus hashtags');
  await setInput('x'+caption);
  check(button('Save').disabled,'editor refuses overlong prose');
  await setInput(caption);
  await flush(()=>button('Save').click());
  check(state.updated.length===1&&state.updated[0].id==='7'&&state.updated[0].input.content===caption,'editor submits exact inline caption');
  let resetAfterFailure=false;
  const unregisterThrow=registerUserDataReset(()=>{throw new Error('Expected reset failure fixture')});
  const unregisterLater=registerUserDataReset(()=>{resetAfterFailure=true});
  await flush(()=>{store.getState().setCaption('Private draft');clearUserDataFromStorage()});
  check(resetAfterFailure,'one failed store reset does not block later callbacks');
  unregisterThrow();unregisterLater();
  check(store.getState().caption==='', 'sign-out clears in-memory caption');
  check(localStorage.getItem('create-post-storage')===null,'sign-out removes persisted draft');
  await flush(()=>root.unmount());
  return 'PASS: mounted composer/editor, branded text defaults and publication, tags below text, real publish queue, legacy migration and reload assertions';
};`;
(async () => {
  const result = await esbuild.build({stdin:{contents:scenario,resolveDir:ROOT,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',tsconfigRaw:{compilerOptions:{jsx:'react-jsx',jsxImportSource:'react'}},nodePaths:(process.env.NODE_PATH||'').split(path.delimiter).filter(Boolean),define:{'process.env.NODE_ENV':'"test"','process.env.NEXT_PUBLIC_ENABLE_NATIVE_LIVE_PHOTO_HANDOFF':'"false"'},plugins: [tron.esbuildPlugin({ platform: 'web' }), {name:'caption-boundaries',setup(build){
    build.onResolve({filter:/.*/},args=>{
      if(Object.hasOwn(fixture,args.path))return {path:args.path,namespace:'fixture'};
      if(args.path.endsWith('create-post-location.web'))return {path:'next/dynamic',namespace:'fixture'};
      if(args.path.startsWith('@dvnt/app/')){const stem=path.join(ROOT,'packages/app',args.path.slice('@dvnt/app/'.length));for(const suffix of ['','.ts','.tsx'])if(fs.existsSync(stem+suffix))return {path:stem+suffix};}
    });
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixture[args.path],loader:'tsx',resolveDir:ROOT}));
  }}]});
  const bundle=result.outputFiles[0].text;
  if(process.argv.includes('--dom')){
    const {JSDOM}=require('jsdom');
    const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://fixture.invalid',runScripts:'outside-only',pretendToBeVisual:true});
    dom.window.MessageChannel=class {constructor(){this.port1={onmessage:null};this.port2={postMessage:()=>setTimeout(()=>this.port1.onmessage?.(),0)}}};
    dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
    dom.window.HTMLDialogElement.prototype.close=function(){this.open=false};
    dom.window.eval(bundle);
    try{console.log(await dom.window.runCaptionScenarios())}finally{dom.window.close()}
    return;
  }
  let chromium;try{({chromium}=require('playwright'))}catch{({chromium}=require('@playwright/test'))}
  const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><div id="root"></div>')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(fs.existsSync('/usr/bin/chromium')?{executablePath:'/usr/bin/chromium'}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});await page.goto('http://127.0.0.1:'+server.address().port);await page.addScriptTag({content:bundle});
    console.log(await page.evaluate(()=>window.runCaptionScenarios()));
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
