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
  let permitted = true;
  const rpcCalls = [];
  const supabase = { rpc(name, args) {
    rpcCalls.push([name,args]);
    const result = () => {
      if (name === 'get_event_feedback_mode') return {data:mode};
      if (!permitted) return {error:new Error('forbidden')};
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
  try {
    await render('host');
    assert.match(document.body.textContent,/Existing public reviews stay public/);
    assert.equal(document.querySelector('[role=switch]').checked,false);
    assert.equal(rpcCalls.some(([name]) => name === 'get_event_private_feedback'),false);
    await click(document.querySelector('[role=switch]'));
    assert.equal(document.querySelector('[role=switch]').checked,true);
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
    await click(document.querySelector('[role=switch]'));
    assert.equal(document.querySelector('[role=switch]').checked,true);
  } finally {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
  }
});
