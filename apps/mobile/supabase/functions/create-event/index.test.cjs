const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function harness({ standing = { state: 'allowed', reason: 'not_enrolled', message: null }, rooms = [{uuid:'00000000-0000-4000-8000-000000000003',created_by:'deviant',is_public:false,status:'open',ends_at:null}], failRoomRead = false, failLinkRead = false, insertError = null } = {}) {
  let handler, nextId = 1;
  const rows = [];
  const client = { from: (table) => {
    let payload, filters = {};
    const query = {
      select: () => query,
      eq: (key, value) => { filters[key] = value; return query; },
      maybeSingle: async () => ((table === 'video_rooms' && failRoomRead) || (table === 'events' && filters.lynk_room_id && failLinkRead)) ? {error:{message:'synthetic read failure'}} : ({ data: (table === 'video_rooms' ? rooms : rows).find(row => Object.entries(filters).every(([k, v]) => row[k] === v)) || null }),
      insert: value => { payload = value; return query; },
      single: async () => {
        if (insertError) return {error:insertError};
        if (payload.client_request_id && rows.some(row => row.host_id === payload.host_id && row.client_request_id === payload.client_request_id)) return { error: { code: '23505' } };
        const data = { ...payload, id: nextId++ }; rows.push(data); return { data };
      },
    };
    return query;
  }};
  const source = ts.transpileModule(fs.readFileSync(`${__dirname}/index.ts`, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }}).outputText;
  vm.runInNewContext(source, {
    // crypto is a global in Deno (share_slug token) but not inside a bare vm context.
    exports: {}, console: { log() {}, error() {} }, Response, crypto,
    Deno: { env: { get: () => 'test' }, serve: fn => { handler = fn; } },
    require: name => name.includes('supabase-js') ? { createClient: () => client }
      : name.includes('verify-session') ? { verifySession: async (_db, req) => req.headers.get('x-test-actor'), corsHeaders: () => ({}), optionsResponse: () => new Response(null, { status: 204 }) }
      : name.includes('creator-standing') ? { resolveCreatorStanding: async () => standing, creatorStandingRefusal: verdict => ({ code: 'creator_hosting_closed', reason: verdict.reason, message: verdict.message }) }
      : name.includes('verified-admission') ? { resolveVerifiedAdmission: async () => ({ state: 'allowed', reason: 'not_enforced', deadline: null, message: null }), admissionRefusal: verdict => ({ code: 'verification_required', reason: verdict.reason, message: verdict.message }) }
      : { checkRateLimit: () => ({ allowed: true }), WRITE_LIMIT: {} },
  });
  const publish = async (body, actor = 'deviant') => {
    const response = await handler(new Request('http://test', { method: 'POST', headers: { 'x-test-actor': actor }, body: JSON.stringify(body) }));
    return response.json();
  };
  return { rows, rooms, publish };
}
const draft = { title: 'DC', date: '2026-10-01T20:00:00Z', location: 'DC', expectedAuthId: 'deviant', clientRequestId: 'event-attempt-123' };

test('a stale Micah token cannot publish a draft displayed as Deviant', async () => {
  const h = harness(); const result = await h.publish(draft, 'micah');
  assert.equal(result.ok, false); assert.equal(result.error.code, 'account_changed'); assert.equal(h.rows.length, 0);
});
test('network retry returns the original event and never another host event', async () => {
  const h = harness(); const first = await h.publish(draft); const retry = await h.publish(draft);
  assert.equal(first.data.event.id, retry.data.event.id); assert.equal(retry.data.replayed, true); assert.equal(h.rows.length, 1);
  const otherHost = await h.publish({ ...draft, expectedAuthId: 'micah' }, 'micah');
  assert.notEqual(otherHost.data.event.id, first.data.event.id); assert.equal(h.rows.length, 2);
});
test('simultaneous submissions resolve their unique-index race to one event', async () => {
  const h = harness(); const results = await Promise.all([h.publish(draft), h.publish(draft)]);
  assert.equal(h.rows.length, 1); assert.ok(results.every(result => result.ok));
  assert.equal(results[0].data.event.id, results[1].data.event.id);
});
test('online event does not require a fabricated physical venue and saves video URL separately', async () => {
  const h = harness(); const result = await h.publish({ ...draft, location: '', isOnline: true, videoFlyerUrl: 'https://cdn.test/event-video/flyer' });
  assert.equal(result.ok, true); assert.equal(result.data.event.location, 'Online');
  assert.equal(result.data.event.video_flyer_url, 'https://cdn.test/event-video/flyer'); assert.equal(result.data.event.image, null);
});
test('an end before the start is refused and nothing is inserted', async () => {
  const h = harness();
  const result = await h.publish({ ...draft, endDate: '2026-10-01T19:00:00Z' });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'validation_error');
  assert.match(result.error.message, /ends before it starts/); assert.equal(h.rows.length, 0);
});
test('an unparseable end date is refused rather than handed to Postgres', async () => {
  const h = harness(); const result = await h.publish({ ...draft, endDate: 'not a date' });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'validation_error'); assert.equal(h.rows.length, 0);
});
test('an end after the start and the picked zone are stored', async () => {
  const h = harness();
  const result = await h.publish({ ...draft, endDate: '2026-10-02T02:00:00Z', eventTz: 'America/Los_Angeles' });
  assert.equal(result.ok, true); assert.equal(result.data.event.end_date, '2026-10-02T02:00:00Z');
  assert.equal(result.data.event.event_tz, 'America/Los_Angeles');
});
test('a zone name Intl does not know is dropped, and the event still publishes', async () => {
  const h = harness(); const result = await h.publish({ ...draft, eventTz: 'Not/AZone' });
  assert.equal(result.ok, true); assert.equal(result.data.event.event_tz, undefined);
});

// E06: hide an event, or schedule when it goes public.
test('a hidden event and a go-public time are stored', async () => {
  const h = harness();
  const result = await h.publish({ ...draft, isHidden: true, publishAt: '2026-09-25T16:00:00Z' });
  assert.equal(result.ok, true);
  assert.equal(result.data.event.is_hidden, true);
  assert.equal(result.data.event.publish_at, '2026-09-25T16:00:00.000Z');
});
test('without either field the event is public now', async () => {
  const h = harness(); const result = await h.publish(draft);
  assert.equal(result.data.event.is_hidden, false); assert.equal(result.data.event.publish_at, null);
});
test('an unparseable go-public time is refused and nothing is inserted', async () => {
  const h = harness(); const result = await h.publish({ ...draft, publishAt: 'next friday' });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'validation_error'); assert.equal(h.rows.length, 0);
});
test('a go-public time after the event starts is refused', async () => {
  const h = harness(); const result = await h.publish({ ...draft, publishAt: '2026-10-01T21:00:00Z' });
  assert.equal(result.ok, false); assert.match(result.error.message, /before the event starts/); assert.equal(h.rows.length, 0);
});
test('isHidden must be a real boolean, not a truthy string', async () => {
  const h = harness(); const result = await h.publish({ ...draft, isHidden: 'false' });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'validation_error'); assert.equal(h.rows.length, 0);
});
test('a creator whose hosting is closed publishes nothing', async () => {
  const h = harness({ standing: { state: 'refused', reason: 'suspended', message: 'Hosting is paused on this account.' } });
  const result = await h.publish(draft);
  assert.equal(result.ok, false); assert.equal(result.error.code, 'creator_hosting_closed'); assert.equal(h.rows.length, 0);
});

// Execute the real handler, not a copy of normalization.
const eventTypeSource = fs.readFileSync(`${__dirname}/../../../../../packages/app/lib/events/event-type.ts`, 'utf8');
const canonicalTypes = [...eventTypeSource.matchAll(/^  (\w+): "/gm)].map(match => match[1]);
test('every canonical Event Type survives create, replay, and storage without collapsing to Other', async () => {
  assert.equal(canonicalTypes.length, 30);
  for (const eventType of canonicalTypes) {
    const h = harness();
    const payload = { ...draft, event_type: eventType, category: 'music' };
    const first = await h.publish(payload);
    assert.equal(first.ok, true, eventType);
    assert.equal(first.data.event.event_type, eventType);
    assert.equal(first.data.event.category, "music");
    const retry = await h.publish(payload);
    assert.equal(retry.data.event.event_type, eventType);
    assert.equal(h.rows.length, 1);
  }
});
test('old category clients remain compatible, unknown values fail without silently saving Other', async () => {
  for (const category of ['music', 'sports', 'art', 'food', 'tech', 'business', 'health', 'other']) {
    const h = harness();
    assert.equal((await h.publish({ ...draft, category })).data.event.category, category);
  }
  const h = harness();
  const result = await h.publish({ ...draft, event_type: 'not_a_real_type' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'validation_error');
  assert.equal(h.rows.length, 0);
});


test('protected event attendance defaults off; only a boolean organizer opt-in enables it', async () => {
  for (const kind of [{event_type:'sex_party'}, {event_type:'virtual_session',lynkRoomId:'00000000-0000-4000-8000-000000000003'}]) {
    for (const showAttendees of [undefined,null,false,true]) {
      const result=await harness().publish({...draft,...kind,showAttendees});
      assert.equal(result.ok,true);
      assert.equal(result.data.event.show_attendees,!kind.lynkRoomId && showAttendees===true);
      assert.equal(result.data.event.host_id,'deviant');
    }
    const h=harness();const result=await h.publish({...draft,...kind,showAttendees:'true'});
    assert.equal(result.ok,false);assert.equal(h.rows.length,0);
  }
});
test('ordinary creation cannot retain a latent attendance opt-in for future type changes',async()=>{
  const result=await harness().publish({...draft,event_type:'party',showAttendees:true});
  assert.equal(result.ok,true);assert.equal(result.data.event.show_attendees,false);
});

const preparedRoom = {uuid:'00000000-0000-4000-8000-000000000003',created_by:'deviant',is_public:false,status:'open',ends_at:'2099-01-01T00:00:00Z'};
test('new event refuses missing, ended, expired, and malformed-deadline prepared rooms', async () => {
  for(const rooms of [[],[{...preparedRoom,status:'ended'}],[{...preparedRoom,ends_at:'2000-01-01T00:00:00Z'}],[{...preparedRoom,ends_at:'invalid'}]]) {
    const h=harness({rooms});const result=await h.publish({...draft,lynkRoomId:preparedRoom.uuid});
    assert.equal(result.ok,false);assert.equal(result.error.code,'room_unavailable');assert.equal(h.rows.length,0);
  }
});
test('new event refuses malformed, public, and cross-host room links without publishing', async () => {
  for(const [room,id,code] of [[preparedRoom,'broken','validation_error'],[{...preparedRoom,is_public:true},preparedRoom.uuid,'validation_error'],[{...preparedRoom,created_by:'micah'},preparedRoom.uuid,'forbidden']]) {
    const h=harness({rooms:[room]});const result=await h.publish({...draft,lynkRoomId:id});
    assert.equal(result.error.code,code);assert.equal(h.rows.length,0);
  }
});
test('prepared room read and event-link read failures fail closed', async () => {
  for(const failure of [{failRoomRead:true},{failLinkRead:true}]) {
    const h=harness({...failure,rooms:[preparedRoom]});const result=await h.publish({...draft,lynkRoomId:preparedRoom.uuid});
    assert.equal(result.error.code,'internal_error');assert.equal(h.rows.length,0);
  }
});
test('published event replay succeeds after room ends, but another draft cannot reuse the room', async () => {
  const h=harness({rooms:[{...preparedRoom}]});const body={...draft,lynkRoomId:preparedRoom.uuid};
  const first=await h.publish(body);assert.equal(first.ok,true);
  const second=await h.publish({...body,clientRequestId:'different-draft-id'});
  assert.equal(second.error.code,'room_already_linked');assert.equal(h.rows.length,1);
  h.rooms[0].status='ended';const replay=await h.publish(body);
  assert.equal(replay.ok,true);assert.equal(replay.data.replayed,true);assert.equal(replay.data.event.id,first.data.event.id);assert.equal(h.rows.length,1);
});

test('authoritative room expiry race clears safely only for the specific trigger refusal', async () => {
  const message='This Sneaky Lynk room is no longer available. Prepare a new room before publishing.';
  for(const [insertError,expected] of [
    [{code:'23514',message},'room_unavailable'],
    [{code:'23514',message:'Unrelated check constraint failed'},'internal_error'],
    [{code:'08006',message},'internal_error'],
  ]) {
    const h=harness({rooms:[preparedRoom],insertError});
    const result=await h.publish({...draft,lynkRoomId:preparedRoom.uuid});
    assert.equal(result.ok,false);assert.equal(result.error.code,expected);assert.equal(h.rows.length,0);
  }
});

test('adult event types cannot publish as Sweet even with explicit nsfw false', async () => {
  for (const event_type of ['bate_session','sex_party','kink_fetish_party','glory_hole','cruising','cum_dump']) {
    for (const nsfw of [false, undefined]) {
      const result = await harness().publish({...draft, event_type, nsfw});
      assert.equal(result.ok, true);
      assert.equal(result.data.event.nsfw, true, event_type);
    }
  }
  assert.equal((await harness().publish({...draft,event_type:'party',nsfw:false})).data.event.nsfw, false);
});

test('ordinary creation saves an explicit hide and rejects malformed hide values', async () => {
  for (const hideAttendees of [undefined, false, true]) {
    const result = await harness().publish({...draft,event_type:'party',hideAttendees});
    assert.equal(result.ok,true);
    assert.equal(result.data.event.hide_attendees === true, hideAttendees === true);
  }
  const h=harness();
  assert.equal((await h.publish({...draft,event_type:'party',hideAttendees:'false'})).ok,false);
  assert.equal(h.rows.length,0);
});

test('linked event privacy and adult age floor override client defaults', async () => {
  for (const ageRestriction of [undefined, 'none', '18+', '21+']) {
    const result = await harness().publish({...draft, lynkRoomId:preparedRoom.uuid, ageRestriction,
      showAttendees:true, hideAttendees:false});
    assert.equal(result.ok, true);
    assert.equal(result.data.event.hide_attendees,true);
    assert.equal(result.data.event.show_attendees,false);
    assert.equal(result.data.event.age_restriction,ageRestriction==='21+'?'21+':'18+');
  }
  const ordinary = await harness().publish({...draft,event_type:'party',ageRestriction:'none'});
  assert.equal(ordinary.data.event.age_restriction,'none');
});
