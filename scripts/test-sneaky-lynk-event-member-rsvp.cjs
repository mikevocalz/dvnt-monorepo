// Real Edge handlers; only auth, database and mail dependencies are substituted.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const FUNCTIONS = path.resolve(__dirname, '../apps/mobile/supabase/functions');
const fakeSecret = 'synthetic-lynk-rsvp-fixture';
function load(name, extras) {
  const source = ts.transpileModule(fs.readFileSync(path.join(FUNCTIONS, name), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, { exports, Error, Date, Request, Response, TextEncoder, TextDecoder,
    crypto, atob, btoa, console, ...extras });
  return exports;
}
const access = load('_shared/event-access.ts');
function harness(name) {
  let handler;
  const forbidden = reason => { throw new Error('Unexpected side effect: ' + reason); };
  const event = { id:42, status:'active', visibility:'public', ticketing_enabled:false, location_type:'virtual',
    lynk_room_id:'00000000-0000-4000-8000-000000000042', end_date:new Date(Date.now()+864e5).toISOString() };
  const db = {
    from: table => {
      if (table !== 'events') return forbidden('table ' + table);
      const query = { select: columns => { assert.match(columns,/location_type, lynk_room_id/);return query; },
        eq: () => query, single: async () => ({data:event}) };
      return query;
    },
    rpc: () => forbidden('issuance'),
  };
  load(name + '/index.ts', {
    Deno: { env: { get: () => fakeSecret }, serve: (fn) => { handler = fn; } },
    require: (mod) => {
      if (mod.includes('supabase-js')) return { createClient: () => db };
      if (mod.endsWith('event-access.ts')) return access;
      if (mod.endsWith('send-resend-email.ts')) return { sendResendEmail: () => forbidden('email') };
      if (mod.endsWith('sales-cutoff.ts')) return { isSalesClosed: () => false };
      if (mod.endsWith('checkout-profile-fields.ts')) return { unwrapWebTicketContactRequest: (body) => body,
        isWebTicketContactRequest: () => false, parseCheckoutProfileFields: () => ({ok:true,fields:null}) };
      if (mod.endsWith('checkout-profile.ts')) return { provisionCheckoutProfile: () => forbidden('profile creation') };
      return forbidden(mod);
    },
  });
  return async (body) => {
    const response = await handler(new Request('https://fixture.invalid', { method:'POST', body:JSON.stringify({event_id:42,...body}) }));
    return { status:response.status, body:await response.json() };
  };
}

test('guest RSVP rejects both new verification and a previously issued grant before side effects', async () => {
  const verify = harness('rsvp-verify');
  for (const action of ['issue','verify']) {
    const result = await verify({ action, destination:'guest@example.invalid' });
    assert.equal(result.status,401);
    assert.equal(result.body.error.code,'sign_in_required');
  }
  // This represents a valid grant already held by a guest at rollout.
  const body = Buffer.from(JSON.stringify({event_id:42,destination:'guest@example.invalid',exp:Date.now()+60_000})).toString('base64url');
  const grant = body+'.'+createHmac('sha256', fakeSecret).update(body).digest('base64url');
  const issue = await harness('rsvp-issue-guest')({grant});
  assert.equal(issue.status,401);
  assert.equal(issue.body.error.code,'sign_in_required');
});
