// canAccessEvent is the gate every checkout and RSVP function calls before it
// reserves inventory, issues a free ticket or talks to Stripe. These run the
// real module against an in-memory query fixture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function load() {
  const source = ts.transpileModule(fs.readFileSync(`${__dirname}/event-access.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function('exports', 'module', 'require', source)(mod.exports, mod, require);
  return mod.exports;
}
const { canAccessEvent, eventLynkCheckoutAdultDenial, linkedLynkAdultDenial, resolveEventRoomAccess } = load();

function db(tables) {
  return {
    async rpc(name, {p_event_ids}) {
      assert.equal(name,"event_lynk_deadlines");
      return {data: p_event_ids.map(event_id=>({event_id,room_uuid:"room",deadline:tables.authoritativeDeadline ?? FUTURE})),error:null};
    },
    from(table) {
      const filters = [];
      const q = {
        select: () => q,
        eq: (k, v) => { filters.push((r) => r[k] === v); return q; },
        in: (k, vs) => { filters.push((r) => vs.includes(r[k])); return q; },
        limit: () => q,
        then: (ok, no) => Promise.resolve({ data: (tables[table] || []).filter((r) => filters.every((f) => f(r))), error: null }).then(ok, no),
        maybeSingle: async () => ({ data: (tables[table] || []).find((r) => filters.every((f) => f(r))) || null, error: null }),
      };
      return q;
    },
  };
}

const FUTURE = new Date(Date.now() + 864e5).toISOString();
const PAST = new Date(Date.now() - 864e5).toISOString();
const event = (over) => ({ id: 7, host_id: 'host', visibility: 'public', status: 'active', is_hidden: false, publish_at: null, ...over });
const related = {
  event_co_organizers: [{ event_id: 7, user_id: 'coorg', accepted: true }],
  tickets: [{ event_id: 7, user_id: 'holder', status: 'active', category: 'admission' }],
  event_invites: [{ event_id: 7, invited_user_id: 'invitee', status: 'pending' }],
};
const can = (ev, user) => canAccessEvent(db({ events: [ev], ...related }), 7, user);

test('a published public event is open to anyone, signed in or not', async () => {
  assert.equal(await can(event(), 'stranger'), true);
  assert.equal(await can(event(), null), true);
  assert.equal(await can(event({ publish_at: PAST }), 'stranger'), true);
});

for (const [label, over] of [['hidden', { is_hidden: true }], ['not yet published', { publish_at: FUTURE }]]) {
  test(`a ${label} event refuses a stranger and a guest checkout`, async () => {
    assert.equal(await can(event(over), 'stranger'), false);
    assert.equal(await can(event(over), null), false);
  });

  test(`a ${label} event stays open to host, co-organizer, invitee and ticket holder`, async () => {
    for (const user of ['host', 'coorg', 'invitee', 'holder']) {
      assert.equal(await can(event(over), user), true, user);
    }
  });
}

test('an unparseable publish_at fails closed', async () => {
  assert.equal(await can(event({ publish_at: 'soon' }), 'stranger'), false);
});

for (const category of ['service','coat_check','product']) test(`${category}-only ownership is not admission for private/hidden events`, async()=>{
  for(const over of [{visibility:'private'},{is_hidden:true},{publish_at:FUTURE}]){
    const tables={events:[event(over)],tickets:[{event_id:7,user_id:'service-buyer',status:'active',category}]};
    assert.equal(await canAccessEvent(db(tables),7,'service-buyer'),false);
    tables.tickets.push({event_id:7,user_id:'service-buyer',status:'active',category:'admission'});
    assert.equal(await canAccessEvent(db(tables),7,'service-buyer'),true,'separate admission still grants access');
  }
});

test('Lynk member checkout is required for virtual linked events only', async () => {
  const policy = { memberOnlyLynkCheckout: true };
  const linked = event({ location_type:'virtual', lynk_room_id:'fixture-room' });
  const check = (ev, actor) => canAccessEvent(db({events:[ev],...related}), 7, actor, policy);
  assert.equal(await check(linked, null), false);
  assert.equal(await check(linked, 'member'), true, 'a signed-in non-holder can get a ticket');
  assert.equal(await check({...linked,visibility:'private'}, 'member'), false);
  assert.equal(await check({...linked,visibility:'private'}, 'invitee'), true, 'invite opens checkout, not the room');
  assert.equal(await check({...linked,location_type:'physical'}, null), true, 'ordinary companion event remains unchanged');
  assert.equal(await check({...linked,lynk_room_id:null}, null), true, 'virtual event without a Lynk remains unchanged');
});

test('an invite alone is not admission to a free Lynk; it still works for a companion room', () => {
  const { hasEventRoomAdmission } = load();
  const viewer = { organizer:false, ticket:false, invited:true };
  const event = { location_type:'virtual', lynk_room_id:'fixture-room', ticketing_enabled:false };
  assert.equal(hasEventRoomAdmission(event, viewer), false);
  assert.equal(hasEventRoomAdmission(event, {...viewer,ticket:true}), true);
  assert.equal(hasEventRoomAdmission(event, {...viewer,organizer:true}), true);
  assert.equal(hasEventRoomAdmission({...event,location_type:'physical'}, viewer), true);
});

const linked = event({location_type:'virtual', lynk_room_id:'room', start_date: PAST, end_date:FUTURE });
const accepted = { user_id:'holder', status:'passed', date_of_birth:'1990-01-01' };
function strictDb(ev, record, policy = {id:1, enforce:false, allowlist:['holder'], denylist:[]}) {
  return db({ ...related, events:[ev], event_lynk_lifecycle:[{event_id:7,state:'live'}],
    identity_verifications: record ? [record] : [], verified_admission_policy: policy ? [policy] : [] });
}
test('linked tickets require passed document age, independent of rollout and payment', async () => {
  const now = new Date('2026-12-15T14:00:00Z');
  for (const enabled of [false,true]) {
    const e = {...linked,ticketing_enabled:enabled};
    assert.equal((await eventLynkCheckoutAdultDenial(strictDb(e, null),7,'holder')).reason,'verification_required');
    assert.equal(await eventLynkCheckoutAdultDenial(strictDb(e,accepted),7,'holder'),null);
  }
  assert.equal((await linkedLynkAdultDenial(strictDb(linked, {...accepted,date_of_birth:'2008-12-16'}),linked,'holder',now)).reason,'underage');
  assert.equal(await linkedLynkAdultDenial(strictDb(linked, {...accepted,date_of_birth:'2008-12-15'}),linked,'holder',now),null);
  const older = {...linked,age_restriction:'21+'};
  assert.equal((await linkedLynkAdultDenial(strictDb(older, {...accepted,date_of_birth:'2006-12-15'}),older,'holder',now)).reason,'underage');
  assert.equal(await linkedLynkAdultDenial(strictDb(older, {...accepted,date_of_birth:'2005-12-15'}),older,'holder',now),null);
  assert.equal((await linkedLynkAdultDenial(strictDb(linked, {...accepted,date_of_birth:'2001-02-29'}),linked,'holder',now)).reason,'verification_required');
  assert.equal((await linkedLynkAdultDenial(strictDb(linked, accepted,{id:1,denylist:['holder']}),linked,'holder',now)).reason,'operator_denied');
  assert.equal((await linkedLynkAdultDenial(strictDb(linked, accepted,null),linked,'holder',now)).reason,'verification_unavailable');
  assert.equal(await eventLynkCheckoutAdultDenial(strictDb(event(),null),7,'holder'),null);
  assert.equal(await eventLynkCheckoutAdultDenial(strictDb({...linked,location_type:'physical'},null),7,'holder'),null);
});

test('guest checkout remains available for ordinary events, not virtual Lynks', async () => {
  assert.equal(await eventLynkCheckoutAdultDenial(strictDb(event(), null), 7, null), null);
  assert.equal(await eventLynkCheckoutAdultDenial(strictDb({...linked, location_type:'physical'}, null), 7, null), null);
  assert.equal((await eventLynkCheckoutAdultDenial(strictDb(linked, null), 7, null)).reason, 'verification_required');
});

test('join and refresh resolver denies unverified ticket holder; age and ticket are separate gates', async () => {
  const room={uuid:'room',status:'open'};
  const result=await resolveEventRoomAccess(strictDb(linked,null),room,'holder');
  assert.equal(result.ok,false);
  assert.equal(result.detail.reason,'verification_required');
  assert.equal((await resolveEventRoomAccess(strictDb(linked,accepted),room,'holder')).ok,true);
  assert.equal((await resolveEventRoomAccess(strictDb(linked,{...accepted,user_id:'stranger'}),room,'stranger')).detail.reason,'event_ticket_required');
});

test('a verified ticket holder is denied past the authoritative deadline, even while the ordinary event remains open', async () => {
  const client=strictDb(linked,accepted);
  const original=client.rpc;
  client.rpc=async (...args)=>{
    const result=await original(...args);
    result.data[0].deadline=PAST;
    return result;
  };
  const room={uuid:'room',status:'open'};
  const result=await resolveEventRoomAccess(client,room,'holder');
  assert.equal(result.ok,false);
  assert.equal(result.detail.reason,'session_expired');
});
