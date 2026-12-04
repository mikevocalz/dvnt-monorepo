const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const React = require('react');
const { createRoot } = require('react-dom/client');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { JSDOM } = require('jsdom');

function load(file, dependencies = {}) {
  const filename = resolve(__dirname, '..', file);
  const { diagnostics, outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename, reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  assert.deepEqual(diagnostics, []);
  const exports = {};
  Function('exports', 'require', outputText)(exports, name => dependencies[name] || require(name));
  return exports;
}

test('organizer web control saves and reloads; private feedback is requested only on opening inbox', async () => {
  const dom = new JSDOM('<div id="root"></div>', {url:'https://fixture.invalid'});
  global.window = dom.window;
  global.document = dom.window.document;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let mode = false;
  let showPublicReviews = true;
  let permitted = true;
  const rpcCalls = [];
  const supabase = { rpc(name, args) {
    rpcCalls.push([name,args]);
    const result = () => {
      if (name === 'get_event_feedback_settings') return {data:{privateFeedback:mode,showPublicReviews}};
      if (!permitted) return {error:new Error('forbidden')};
      if (name === 'set_event_public_reviews_visible') { showPublicReviews = args.p_visible; return {data:showPublicReviews}; }
      if (name === 'set_event_feedback_mode') { mode = args.p_enabled; return {data:mode}; }
      if (name === 'get_event_private_feedback') return {data:[{rating:1,comment:'Low private rating'},{rating:5,comment:'High private rating'}]};
      throw Error('Unexpected RPC: ' + name);
    };
    return { then(done) { return Promise.resolve(result()).then(done); }, abortSignal() { return Promise.resolve(result()); } };
  }};
  const hooks = load('packages/app/lib/hooks/use-event-private-feedback.web.ts', {'../supabase/client':{supabase}});
  const { EventPrivateFeedbackSettings } = load('packages/app/components/event/event-private-feedback-settings.web.tsx',
    {'@dvnt/app/lib/hooks/use-event-private-feedback.web':hooks});
  const persistence = load('packages/api/src/persistence.web.ts', {'@dvnt/core':{ DVNT_QUERY_CACHE_KEY:'fixture' }});
  assert.equal(persistence.shouldDehydrateQuery({queryKey:['private-event-feedback-inbox','11','host',0]}),false);
  const client = new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
  const root = createRoot(document.getElementById('root'));
  const h = React.createElement;
  const render = async (viewer) => {
    await React.act(async () => root.render(h(QueryClientProvider, {client}, h(EventPrivateFeedbackSettings, {key:viewer, viewer, eventId:'11'}))));
    await React.act(async () => new Promise(r=>setTimeout(r,20)));
  };
  const click = async (element) => {
    await React.act(async () => element.click());
    await React.act(async () => new Promise(r=>setTimeout(r,20)));
  };
  const privateSwitch = () => document.querySelector('[aria-label="Collect new feedback privately"]');
  const publicSwitch = () => document.querySelector('[aria-label="Show public reviews"]');
  try {
    await render('host');
    assert.match(document.body.textContent,/without deleting reviews/);
    assert.equal(privateSwitch().checked,false);
    assert.equal(publicSwitch().checked,true);
    await click(publicSwitch());
    assert.equal(publicSwitch().checked,false);
    assert.equal(privateSwitch().checked,false);
    assert.equal(rpcCalls.some(([name]) => name === 'get_event_private_feedback'),false);
    await click(privateSwitch());
    assert.equal(privateSwitch().checked,true);
    assert.equal(publicSwitch().checked,false);
    assert.match(document.body.textContent,/setting saved/);
    await click(document.querySelector('button'));
    assert.match(document.body.textContent,/Low private rating/);
    assert.match(document.body.textContent,/High private rating/);
    assert.deepEqual(rpcCalls.find(([name])=>name==='get_event_private_feedback')[1],{p_event_id:11,p_offset:0});
    permitted = false;
    await render('different-viewer');
    assert.doesNotMatch(document.body.textContent,/Low private rating/);
    await click(document.querySelector('button'));
    assert.match(document.body.textContent,/load private feedback/);
    assert.doesNotMatch(document.body.textContent,/High private rating/);
    await click(privateSwitch());
    assert.equal(privateSwitch().checked,true);
  } finally {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
  }
});

test('attendee review UI explicitly submits to the private channel and never falls back to a public post', async () => {
  const dom = new JSDOM('<div id="root"></div>', {url:'https://fixture.invalid'});
  global.window = dom.window;
  global.document = dom.window.document;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let mode = true;
  let publicPosts = 0;
  const privateRequests = [];
  const requestedReviewIds = [];
  const supabase = { async rpc(name,args) {
    if (name === 'get_event_feedback_settings') return {data:{privateFeedback:mode,showPublicReviews:false}};
    assert.equal(name,'submit_event_private_feedback');
    privateRequests.push(args);
    return mode ? {} : {error:new Error('mode changed')};
  }};
  const hooks = load('packages/app/lib/hooks/use-event-private-feedback.web.ts', {'../supabase/client':{supabase}});
  const draft = load('packages/app/lib/stores/event-review-draft-store.ts');
  const h = React.createElement;
  const { EventReviewsScreen } = load('packages/app/features/events/reviews.web.tsx', {
    '@dvnt/app/lib/hooks/use-event-private-feedback.web':hooks,
    '@dvnt/app/lib/hooks/use-event-reviews': {
      useEventReviews:(id) => { requestedReviewIds.push(id); return {data:[{rating:1,comment:'Hidden low review'},{rating:5,comment:'Hidden high review'}],isLoading:false}; },
      useCreateEventReview:() => ({ mutate:() => { ++publicPosts; } }),
    },
    '@dvnt/app/lib/stores/event-review-draft-store':draft,
    '@dvnt/app/lib/stores/auth-store': { useAuthStore:select=>select({user:{id:7,authId:'guest'}}) },
    '@dvnt/app/lib/auth/return-to': { loginPathWithReturn:(path)=>'/login?returnTo='+path },
    'solito/navigation': { useParams:()=>({id:11}), useRouter:()=>({back(){},push(){}}) },
    '@tanstack/react-virtual': { useVirtualizer:()=>({getVirtualItems:()=>[]}) },
    'lucide-react': { ArrowLeft:()=>null, Star:()=>null, PenSquare:()=>null },
    '@dvnt/ui': { Dialog:({open,title,footer,children})=>open ? h('div',{role:'dialog'},title,children,footer) : null },
  });
  const client = new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
  const root = createRoot(document.getElementById('root'));
  const flush = async () => React.act(async () => new Promise(r=>setTimeout(r,20)));
  const click = async (el) => { await React.act(async () => el.click()); await flush(); };
  const open = async () => click(document.querySelector('button[aria-label="Send private feedback"]'));
  const send = async () => click([...document.querySelectorAll('[role=dialog] button')].find(el=>el.textContent==='Send privately'));
  try {
    await React.act(async () => root.render(h(QueryClientProvider,{client},h(EventReviewsScreen))));
    await flush();
    assert.match(document.body.textContent,/Public reviews are not displayed/);
    assert.doesNotMatch(document.body.textContent,/Rating summary|1 review|Hidden low review|Hidden high review/);
    assert.ok(requestedReviewIds.every(id=>id===''));
    await open();
    assert.match(document.querySelector('[role=dialog]').textContent,/Only the host and admin co-hosts can read it/);
    await click(document.querySelector('[aria-label="1 star"]'));
    await send();
    assert.deepEqual(privateRequests,[{p_event_id:11,p_rating:1,p_comment:''}]);
    assert.equal(publicPosts,0);
    assert.equal(document.querySelector('[role=dialog]'),null);
    await open();
    await click(document.querySelector('[aria-label="5 stars"]'));
    mode = false;
    await send();
    assert.equal(publicPosts,0);
    assert.equal(privateRequests.length,2);
    assert.match(document.querySelector('[role=dialog]').textContent,/wasn.t sent/);
  } finally {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
  }
});
