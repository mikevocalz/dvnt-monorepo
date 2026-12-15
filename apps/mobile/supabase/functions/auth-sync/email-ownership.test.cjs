// Execute the actual auth edge configuration with Better Auth 1.6.26 routes.
// Only DB, provider identity and outbound email delivery are synthetic boundaries.
// This proves current source behavior, not the deployed auth bundle or client versions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { betterAuth } = require('better-auth');
const { memoryAdapter } = require('better-auth/adapters/memory');
const origin = 'http://localhost:3000';
// `realEmailLinks` keeps the function's own verification sender, so the link it
// would mail is observed at the template boundary instead of being replaced.
// `allowLocalhostLinks` sets the deployment flag a developer's own stack uses
// to have links mailed to its local web server.
async function fixture({ realEmailLinks = false, allowLocalhostLinks = false } = {}) {
  const db = { user: [], account: [], session: [], verification: [] }, sent = [], magic = [];
  const links = { verify: [], reset: [] };
  const exports = {};
  const source = fs.readFileSync(`${__dirname}/../auth/index.ts`, 'utf8') + '\nexports.loadAuth = getAuth;';
  class Pool {
    async connect() { return { query: async () => ({ rows: [{ ok: 1 }] }), release() {} }; }
    async query() { return { rows: [] }; }
  }
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, URL, Request, Response, console: { log() {}, error() {}, warn() {} },
    Deno: { env: { get: name => ({ SUPABASE_URL: origin, BETTER_AUTH_SECRET: 'synthetic-test-secret-not-for-production', ...(allowLocalhostLinks ? { AUTH_EMAIL_LINKS_ALLOW_LOCALHOST: 'true' } : {}) }[name] || '') }, serve() {} },
    require(name) {
      if (name === 'npm:better-auth@1.6.26') return { betterAuth(options) {
        assert.equal(options.emailAndPassword.requireEmailVerification, false);
        assert.equal(options.user.additionalFields.emailVerified, undefined);
        assert.equal(options.user.changeEmail, undefined);
        return betterAuth({ ...options, database: memoryAdapter(db), logger: { disabled: true },
          ...(realEmailLinks ? {} : {
            emailVerification: { ...options.emailVerification, sendVerificationEmail: async value => { sent.push(value); } },
          }),
        });
      } };
      if (name === 'npm:pg@8.13.1') return { Pool };
      if (name.startsWith('npm:')) return require(name.slice(4).replace('@1.6.26', ''));
      if (name.endsWith('/email/templates.ts')) return { welcome: () => ({ subject: '', html: '' }), magicLinkEmail: url => { magic.push(url); return { subject: '', html: '' }; },
        verifyEmailLink: url => { links.verify.push(url); return { subject: '', html: '' }; },
        resetPassword: url => { links.reset.push(url); return { subject: '', html: '' }; } };
      if (name.endsWith('/email/wrapper.ts')) return { brandEmailWrapper: value => value };
      if (name.endsWith('/age-policy.ts')) return require('../_shared/age-policy.ts');
      if (name.endsWith('/rate-limit.ts')) return {};
      // The real allowlists: which origin a mailed link may point at is the
      // behaviour under test, not a boundary to fake.
      if (name.endsWith('/_shared/email-link.ts')) return require('../_shared/email-link.ts');
      if (name.endsWith('/_shared/cors-origin.ts')) return require('../_shared/cors-origin.ts');
      throw Error(`Unexpected auth dependency ${name}`);
    },
  });
  const auth = await exports.loadAuth();
  // `from`: the Origin header to present; null sends none, as a native client does.
  async function request(path, body, cookie, from = origin) {
    return auth.handler(new Request(`${origin}/api/auth${path}`, {
      method: body ? 'POST' : 'GET', headers: { ...(from === null ? {} : { origin: from }), ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }));
  }
  const signup = await request('/sign-up/email', { email: 'synthetic@example.test', name: 'Synthetic',
    password: 'fixture-only-password-123', username: 'synthetic', dateOfBirth: '2000-01-01', emailVerified: true });
  assert.equal(signup.status, 200);
  const cookie = signup.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  assert.ok(cookie);
  return { db, sent, magic, links, request, cookie };
}
test('actual configured signup and authenticated update cannot forge email verification', async () => {
  const f = await fixture();
  assert.equal(f.db.user[0].emailVerified, false);
  for (const emailVerified of [true, 'true', 1]) {
    await f.request('/update-user', { name: 'Still synthetic', emailVerified }, f.cookie);
    assert.equal(f.db.user[0].emailVerified, false);
  }
  const changed = await f.request('/update-user', { email: 'different@example.test', emailVerified: true }, f.cookie);
  assert.equal(changed.status, 400);
  assert.equal(f.db.user[0].email, 'synthetic@example.test');
  assert.equal(f.db.user[0].emailVerified, false);
});
test('actual signed email token verifies only its bound email; email changes remain disabled', async () => {
  const f = await fixture();
  assert.equal(f.sent.length, 1);
  const bad = await f.request('/verify-email?token=invalid');
  assert.ok(bad.status >= 300);
  assert.equal(f.db.user[0].emailVerified, false);
  const verified = await f.request(`/verify-email?token=${encodeURIComponent(f.sent[0].token)}`);
  assert.equal(verified.status, 200);
  assert.equal(f.db.user[0].emailVerified, true);
  const changed = await f.request('/change-email', { newEmail: 'different@example.test' }, f.cookie);
  assert.equal(changed.status, 400);
  assert.equal(f.db.user[0].email, 'synthetic@example.test');
  assert.equal(f.db.user[0].emailVerified, true);
});

test('actual magic-link plugin verifies only a consumed server-issued token', async () => {
  const f = await fixture();
  const requested = await f.request('/sign-in/magic-link', { email: 'synthetic@example.test' });
  assert.equal(requested.status, 200); assert.equal(f.magic.length, 1);
  await f.request('/magic-link/verify?token=invalid');
  assert.equal(f.db.user[0].emailVerified, false);
  const url = new URL(f.magic[0]);
  const verified = await f.request('/magic-link/verify' + url.search);
  assert.ok(verified.status < 400);
  assert.equal(f.db.user[0].emailVerified, true);
  const replay = await f.request('/magic-link/verify' + url.search);
  assert.ok(replay.headers.get('location')?.includes('INVALID_TOKEN'));
  assert.equal(f.db.user.length, 1);
});

// A mailed link carries a single-use token that signs its holder in. Origin,
// callbackURL and redirectTo are all chosen by whoever sends the request, which
// needs no session: none of them may decide where that token is delivered.
const ATTACKER_ORIGINS = ['https://evil.example', 'https://dvntapp.live.evil.example', 'https://evil.example/https://dvntapp.live', 'null'];
const DEPLOYED_LINK_ORIGINS = ['https://dvntapp.live', 'https://www.dvntapp.live', 'https://blog.dvntapp.live', 'https://dvnt-blog.vercel.app'];
// Trusted for browser requests, but a production deployment must not mail a sign-in token to them.
const LOCAL_LINK_ORIGINS = ['http://localhost:3000', 'http://localhost:5173'];
const linkOrigin = link => new URL(link).origin;
for (const flow of [
  { name: 'password reset', path: '/request-password-reset', page: '/auth/reset-password', callbackField: 'redirectTo', code: 'INVALID_REDIRECT_URL', sent: f => f.links.reset },
  { name: 'email verification', path: '/send-verification-email', page: '/auth/verify-email', callbackField: 'callbackURL', code: 'INVALID_CALLBACK_URL', sent: f => f.links.verify },
]) {
  test(`actual ${flow.name} link never follows an attacker-supplied Origin`, async () => {
    const f = await fixture({ realEmailLinks: true });
    for (const attacker of ATTACKER_ORIGINS) {
      const before = flow.sent(f).length;
      const response = await f.request(flow.path, { email: 'synthetic@example.test' }, undefined, attacker);
      assert.equal(response.status, 200, attacker);
      const mailed = flow.sent(f).slice(before);
      assert.equal(mailed.length, 1, attacker);
      const link = new URL(mailed[0]);
      assert.equal(link.origin, 'https://dvntapp.live', `${attacker} must fall back to the production origin`);
      assert.equal(link.pathname, flow.page);
      assert.ok(link.searchParams.get('token'));
      assert.doesNotMatch(mailed[0], /evil\.example/);
    }
  });
  test(`actual ${flow.name} refuses an attacker-supplied ${flow.callbackField} and mails nothing`, async () => {
    const f = await fixture({ realEmailLinks: true });
    for (const from of [null, origin, 'https://www.dvntapp.live', 'https://evil.example']) {
      for (const target of ['https://evil.example/collect', 'https://dvntapp.live.evil.example/auth', '//evil.example/collect']) {
        const before = flow.sent(f).length;
        const response = await f.request(flow.path, { email: 'synthetic@example.test', [flow.callbackField]: target }, undefined, from);
        assert.equal(response.status, 403, `${from} -> ${target}`);
        assert.equal((await response.json()).code, flow.code);
        assert.equal(flow.sent(f).length, before, 'a refused request must not mail a token');
      }
    }
  });
  test(`actual ${flow.name} link uses the requesting deployed origin, or production when there is none`, async () => {
    const f = await fixture({ realEmailLinks: true });
    for (const from of DEPLOYED_LINK_ORIGINS) {
      const before = flow.sent(f).length;
      assert.equal((await f.request(flow.path, { email: 'synthetic@example.test' }, undefined, from)).status, 200);
      const mailed = flow.sent(f).slice(before);
      assert.equal(mailed.length, 1, from);
      assert.equal(linkOrigin(mailed[0]), from);
      assert.equal(new URL(mailed[0]).pathname, flow.page);
    }
    const before = flow.sent(f).length;
    assert.equal((await f.request(flow.path, { email: 'synthetic@example.test' }, undefined, null)).status, 200);
    assert.deepEqual(flow.sent(f).slice(before).map(linkOrigin), ['https://dvntapp.live']);
  });
  test(`actual ${flow.name} link never points at localhost unless the deployment opts in`, async () => {
    const f = await fixture({ realEmailLinks: true });
    for (const local of LOCAL_LINK_ORIGINS) {
      for (const body of [{}, { [flow.callbackField]: `${local}${flow.page}` }]) {
        const before = flow.sent(f).length;
        const response = await f.request(flow.path, { email: 'synthetic@example.test', ...body }, undefined, local);
        assert.equal(response.status, 200, `${local} ${JSON.stringify(body)}`);
        const mailed = flow.sent(f).slice(before);
        assert.equal(mailed.length, 1, local);
        const link = new URL(mailed[0]);
        assert.equal(link.origin, 'https://dvntapp.live', `${local} must be mailed the production link`);
        assert.equal(link.pathname, flow.page);
        assert.ok(link.searchParams.get('token'));
        assert.doesNotMatch(mailed[0], /localhost/);
      }
    }
  });
  test(`actual ${flow.name} link follows a localhost Origin or ${flow.callbackField} once the deployment opts in`, async () => {
    const f = await fixture({ realEmailLinks: true, allowLocalhostLinks: true });
    for (const local of LOCAL_LINK_ORIGINS) {
      for (const body of [{}, { [flow.callbackField]: `${local}${flow.page}` }]) {
        const before = flow.sent(f).length;
        assert.equal((await f.request(flow.path, { email: 'synthetic@example.test', ...body }, undefined, local)).status, 200);
        const mailed = flow.sent(f).slice(before);
        assert.equal(mailed.length, 1, local);
        const link = new URL(mailed[0]);
        assert.equal(link.origin, local);
        assert.equal(link.pathname, flow.page);
        assert.ok(link.searchParams.get('token'));
      }
    }
    // The flag widens the list by the local servers only.
    const before = flow.sent(f).length;
    assert.equal((await f.request(flow.path, { email: 'synthetic@example.test' }, undefined, 'https://evil.example')).status, 200);
    assert.deepEqual(flow.sent(f).slice(before).map(linkOrigin), ['https://dvntapp.live']);
  });
}
test('actual signup from a local server is mailed the production page by default, and that link verifies only its account', async () => {
  const f = await fixture({ realEmailLinks: true });
  assert.equal(f.links.verify.length, 1);
  const link = new URL(f.links.verify[0]);
  assert.equal(link.origin, 'https://dvntapp.live');
  assert.equal(link.pathname, '/auth/verify-email');
  assert.equal(f.db.user[0].emailVerified, false);
  const verified = await f.request(`/verify-email?token=${encodeURIComponent(link.searchParams.get('token'))}`);
  assert.equal(verified.status, 200);
  assert.equal(f.db.user[0].emailVerified, true);
});
test('actual signup from a local server is mailed that server once the deployment opts in', async () => {
  const f = await fixture({ realEmailLinks: true, allowLocalhostLinks: true });
  assert.equal(f.links.verify.length, 1);
  const link = new URL(f.links.verify[0]);
  assert.equal(link.origin, origin);
  assert.equal(link.pathname, '/auth/verify-email');
  const verified = await f.request(`/verify-email?token=${encodeURIComponent(link.searchParams.get('token'))}`);
  assert.equal(verified.status, 200);
  assert.equal(f.db.user[0].emailVerified, true);
});
