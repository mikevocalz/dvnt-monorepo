// Runs the real video_join_room handler for a fishjam-webrtc room with a
// synthetic database. The provider call is replaced; nothing leaves the process.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const transpile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const load = (file, extra = {}) => {
  const exports = {};
  vm.runInNewContext(transpile(path.join(__dirname, file)), { exports, Error, Number, String, console: { error() {} }, ...extra });
  return exports;
};
const host = load('../_shared/event-lynk-host.ts');
const seatRecovery = load('../_shared/lynk-seat-recovery.ts');
const rtcMedia = require('../_shared/lynk-rtc-media.ts');

function fixture({ userId = 'event-owner', linked = true, admittedRole = 'host', activeAlias = false, returnedAlias, privacyReady = true, body = {}, transport = 'fishjam-webrtc', hasVideo = true, appOnly = true, oldCapacity = 50, providerRoom = null, paidSeats = null, preparationFails = false, authorization = 'Bearer fixture', sessions = null } = {}) {
  const calls = { provision: 0, start: 0, admit: 0, fetch: 0, steps: [] };
  let handler;
  const room = { id: 7, uuid: '00000000-0000-4000-8000-000000000007', created_by: 'event-owner', status: 'open',
    room_kind: 'lynk', is_public: !linked, has_video: hasVideo, app_only: appOnly, max_participants: oldCapacity, fishjam_room_id: providerRoom,
    media_transport: transport, title: 'Late show' };
  const event = { id: 9, host_id: 'event-owner', lynk_room_id: room.uuid };
  const db = {
    rpc: async (name, args) => {
      if (name === 'check_rate_limit') return { data: true };
      if (name === 'is_user_banned_from_room') return { data: false };
      if (name === 'event_lynk_uses_room_id') return { data: privacyReady };
      if (name === 'lynk_admit_member_atomic') { calls.admit++; calls.requestedAlias = args.p_anonymous; const alias = returnedAlias ?? Boolean(args.p_anonymous); return { data: { ok: true, memberRole: admittedRole, isAnonymous: alias, anonLabel: alias ? "Anon 7" : null } }; }
      return { data: null };
    },
    from: table => {
      const filters = [];
      const rows = table === 'session' ? Object.entries(sessions ?? {}).map(([token, owner]) => ({ token, userId: owner, expiresAt: '2999-01-01T00:00:00Z' }))
        : table === 'video_rooms' ? [room] : table === 'users' ? [{ auth_id: userId, username: 'sam', avatar: null }] : table === 'video_room_members' && activeAlias
        ? [{ room_id: room.id, user_id: userId, status: 'active', role: admittedRole, is_anonymous: true }] : [];
      const result = async () => ({ data: rows.find(row => filters.every(f => f(row))) ?? null, error: null });
      const q = { select: () => q, limit: () => q, order: () => q, insert: async () => ({ error: null }),
        eq: (k, value) => { filters.push(row => !(k in row) || row[k] === value); return q; },
        in: (k, values) => { filters.push(row => !(k in row) || values.includes(row[k])); return q; },
        single: result, maybeSingle: result };
      return q;
    },
  };
  const chain = { uuid() { return this; }, optional() { return this; }, default() { return this; }, max() { return this; } };
  vm.runInNewContext(transpile(path.join(__dirname, 'index.ts')), {
    exports: {}, Date, Error, Response, AbortSignal, fetch: async () => { calls.fetch++; throw new Error('no provider calls'); }, console: { log() {}, warn() {}, error() {} },
    Deno: { env: { get: () => 'fixture' }, serve: fn => { handler = fn; } },
    require: name => {
      if (name.includes('supabase-js')) return { createClient: () => db };
      if (name.includes('/zod@')) return { z: { string: () => chain, boolean: () => chain, literal: () => chain, object: () => ({ safeParse: data => ({ success: true, data }) }) } };
      if (name.includes('verify-session')) return sessions ? load('../_shared/verify-session.ts', { URL, Date })
        : { verifySessionDetailed: async () => ({ ok: true, userId }) };
      if (name === '../_shared/lynk-rtc-media.ts') return {
        ...rtcMedia,
        provisionLynkRtc: async params => {
          calls.provision++;
          calls.steps.push('provider:'+params.maxParticipants);
          return { ok: true, roomId: 'provider-room', peerId: 'provider-peer', token: 'peer-token', role: admittedRole };
        },
      };
      if (name.includes('verified-admission')) return { resolveVerifiedAdmission: async () => ({ state: 'allowed' }) };
      if (name.includes('event-access')) return { eventRoomDeadline: () => null, resolveEventRoomAccess: async () => linked
        ? { ok: true, linked: true, endsAt: null, event }
        : { ok: true, linked: false, endsAt: null, event: null } };
      if (name.includes('event-lynk-host')) return host;
      if (name.includes('event-lynk-start')) return { startEventLynk: async () => { calls.start++; calls.steps.push('start'); return { ok: true }; } };
      if (name.includes('event-lynk-entitlement')) return { applyPaidEventLynkLimits: async () => {
        calls.steps.push('prepare');
        if (preparationFails) throw new Error('inventory could not be verified');
        return paidSeats === null ? { applied: false } : { applied: true, seats: paidSeats };
      } };
      if (name.includes('lynk-seat-recovery')) return seatRecovery;
      if (name.includes('creator-standing')) return { resolveCreatorStanding: async () => ({ state: 'allowed' }), creatorStandingRefusal: () => ({}) };
      return {};
    },
  });
  return { calls, run: async () => (await handler(new Request('http://fixture', { method: 'POST',
    headers: authorization ? { Authorization: authorization } : {}, body: JSON.stringify({ roomId: room.uuid, ...body }) }))).json() };
}

test('the app joins an event room on the conference and the host starts the event', async () => {
  const h = fixture({ body: { platform: 'ios', mediaTransportVersion: 1 } });
  const result = await h.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.token, 'peer-token');
  assert.equal(result.data.peer.id, 'provider-peer');
  assert.equal(result.data.room.mediaTransport, 'fishjam-webrtc');
  assert.equal(result.data.room.hasVideo, true);
  assert.equal(result.data.room.fishjamAppId, 'fixture');
  assert.deepEqual([h.calls.admit, h.calls.provision, h.calls.start], [1, 1, 1]);
});

test('a guest on Android gets a conference grant and never starts the event', async () => {
  const h = fixture({ userId: 'guest', admittedRole: 'participant', returnedAlias: true, body: { platform: 'android', mediaTransportVersion: 1 } });
  const result = await h.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.peer.role, 'participant');
  assert.equal(h.calls.requestedAlias, true);
  assert.equal(result.data.user.displayName, 'Anon 7');
  assert.deepEqual([h.calls.provision, h.calls.start], [1, 0]);
});

test('an audio-only, app-only room that no event links to still runs on the conference', async () => {
  const h = fixture({ linked: false, hasVideo: false, userId: 'event-owner', body: { platform: 'ios', mediaTransportVersion: 1 } });
  const result = await h.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual([h.calls.provision, h.calls.start], [1, 0]);
});

test('standalone host and listener join audio using their verified profile', async () => {
  for (const [userId, admittedRole] of [['event-owner', 'host'], ['guest', 'participant']]) {
    const h = fixture({ userId, admittedRole, linked: false, hasVideo: false, appOnly: false, body: { platform: 'web', mediaTransportVersion: 1 } });
    const result = await h.run();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.room.hasVideo, false, 'the joined snapshot must not turn an audio room into a camera room');
    assert.equal(result.data.user.isAnonymous, false);
    assert.equal(result.data.user.username, "sam");
    assert.deepEqual([h.calls.admit, h.calls.provision, h.calls.start], [1, 1, 0]);
  }
});

test('stale clients cannot join an audio room anonymously or receive a provider grant', async () => {
  for (const platform of ['web', 'ios']) {
    const h = fixture({ linked: false, userId: 'member', admittedRole: 'participant', hasVideo: false, appOnly: false, body: { platform, mediaTransportVersion: 1, anonymous: true } });
    const result = await h.run();
    assert.equal(result.error.detail.reason, 'audio_profile_required');
    assert.equal(result.data, undefined);
    assert.deepEqual([h.calls.admit, h.calls.provision, h.calls.start], [0, 0, 0]);
  }
});

test('an existing anonymous audio seat cannot be silently unmasked or renewed', async () => {
  for (const activeAlias of [true, false]) {
    const h = fixture({ linked: false, userId: 'member', admittedRole: 'participant', hasVideo: false, appOnly: false,
      activeAlias, returnedAlias: true, body: { platform: 'web', mediaTransportVersion: 1, anonymous: false } });
    const result = await h.run();
    assert.equal(result.error.detail.reason, 'audio_existing_alias');
    assert.equal(result.data, undefined);
    assert.deepEqual([h.calls.admit, h.calls.provision, h.calls.start], [activeAlias ? 0 : 1, 0, 0]);
  }
});

test('existing video Lynk anonymity is unchanged', async () => {
  const h = fixture({ userId: 'member', admittedRole: 'participant', hasVideo: true, appOnly: false,
    returnedAlias: true, body: { platform: 'web', mediaTransportVersion: 1, anonymous: true } });
  const result = await h.run();
  assert.equal(result.ok, true);
  assert.equal(result.data.user.displayName, 'Anon 7');
  assert.equal(result.data.user.avatar, null);
  assert.equal(result.data.user.isAnonymous, true);
  assert.deepEqual([h.calls.admit, h.calls.provision], [1, 1]);
});

test('event audio privately admits verified listeners even when the caller requests a named profile', async () => {
  const h = fixture({ userId:'guest', admittedRole:'participant', hasVideo:false, appOnly:false, returnedAlias:true,
    body:{ platform:'web', mediaTransportVersion:1, anonymous:false } });
  const result = await h.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(h.calls.requestedAlias, true);
  assert.equal(result.data.room.eventLinked, true);
  assert.equal(result.data.user.username, 'Anon 7');
  assert.equal(result.data.user.avatar, null);
  assert.equal(result.data.peer.role, 'participant');

  const legacyDb = fixture({ userId:'guest', admittedRole:'participant', returnedAlias:false, activeAlias:false,
    body:{ platform:'ios', mediaTransportVersion:1 } });
  assert.equal((await legacyDb.run()).ok, false);
  assert.equal(legacyDb.calls.provision, 0, 'a backend that cannot seal identity must not mint media');
  const noPrivacyMigration = fixture({ userId:'guest', admittedRole:'participant', privacyReady:false,
    body:{ platform:'ios', mediaTransportVersion:1 } });
  assert.equal((await noPrivacyMigration.run()).ok, false);
  assert.equal(noPrivacyMigration.calls.admit, 0, 'legacy server must not create an attendee without event masking');
});

test('direct-link paid host prepares ticket capacity before provisioning and starting', async () => {
  const body = { platform: 'web', mediaTransportVersion: 1 };
  const paid = fixture({ appOnly: false, oldCapacity: 5, paidSeats: 10, body });
  const result = await paid.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(paid.calls.steps, ['prepare', 'provider:10', 'start']);
  const blocked = fixture({ appOnly: false, oldCapacity: 5, preparationFails: true, body });
  assert.equal((await blocked.run()).ok, false);
  assert.deepEqual(blocked.calls.steps, ['prepare']);
  assert.equal(blocked.calls.admit, 0, 'never take a seat before verified event capacity');
  for (const [config, expected] of [
    [{ providerRoom: 'bound-room' }, ['provider:5', 'start']],
    [{ linked: false }, ['provider:5']],
    [{ userId: 'guest', admittedRole: 'participant' }, ['provider:5']],
    [{ paidSeats: null }, ['prepare', 'provider:5', 'start']],
  ]) {
    const noResize = fixture({ appOnly: false, oldCapacity: 5, paidSeats: 10, body, ...config });
    const result = await noResize.run();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(noResize.calls.steps, expected);
  }
});

test('a build without the conference path is refused before it takes a seat or a token', async () => {
  for (const body of [{ platform: 'ios' }, { platform: 'android' }, {}]) {
    const h = fixture({ body });
    const result = await h.run();
    assert.equal(result.error.detail.reason, 'room_media_upgrade');
    assert.deepEqual([h.calls.admit, h.calls.provision, h.calls.start], [0, 0, 0]);
  }
});

test('a room on the retired MoQ transport has ended for every client, before any seat', async () => {
  for (const body of [{ platform: 'ios', mediaTransportVersion: 1 }, { platform: 'ios' }, { platform: 'web' }]) {
    const h = fixture({ transport: 'moq', userId: 'guest', admittedRole: 'participant', appOnly: false, body });
    const result = await h.run();
    assert.equal(result.ok, false, JSON.stringify(body));
    assert.equal(result.error.detail.reason, 'room_ended');
    assert.deepEqual([h.calls.admit, h.calls.provision, h.calls.fetch, h.calls.start], [0, 0, 0, 0]);
  }
});

test('a request with no session, or a session token DVNT never issued, gets no seat and no peer token', async () => {
  for (const authorization of [null, 'Bearer token-from-another-service']) {
    const h = fixture({ userId: 'guest', admittedRole: 'participant', authorization, sessions: { 'guest-session': 'guest' },
      body: { platform: 'ios', mediaTransportVersion: 1 } });
    const result = await h.run();
    assert.equal(result.ok, false, String(authorization));
    assert.equal(result.error.code, 'unauthorized');
    assert.equal(result.data, undefined);
    assert.deepEqual([h.calls.admit, h.calls.provision, h.calls.fetch], [0, 0, 0]);
  }
});

test('the same request with the member\'s own session is admitted and gets the one peer token', async () => {
  const h = fixture({ userId: 'guest', admittedRole: 'participant', authorization: 'Bearer guest-session', sessions: { 'guest-session': 'guest' },
    body: { platform: 'android', mediaTransportVersion: 1 } });
  const result = await h.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.token, 'peer-token');
  assert.deepEqual([h.calls.admit, h.calls.provision], [1, 1]);
});
