import test from 'node:test';
import assert from 'node:assert/strict';
import { previewOrganizerBusinessPayout, previewOrganizerOrders } from './payments/organizer-business-payout-preview.mjs';
import { evaluateFuturePayoutSchedule, evaluateFuturePromoterSchedule } from './payments/promoter-preflight.mjs';

const now = Date.parse('2030-01-09T05:00:00Z');
const policy = {
  effectiveAt: '2030-01-03T00:00:00Z',
  calendar: {from:'2030-01-01',through:'2030-02-01',timeZone:'America/New_York',holidays:[]},
};
const observedAt = new Date(now).toISOString();
function fixture() {
  return {
    observedAt,
    event: {id:21,status:'active',payoutStatus:'pending',disputesClear:true,
      startAt:'2030-01-04T20:00:00-05:00',endAt:'2030-01-05T03:00:00Z',
      timeZone:policy.calendar.timeZone,organizerBusinessId:'business-fixture'},
    business: {businessId:'business-fixture',connectedAccountId:'acct_business_fixture',
      ownershipVerified:true,transferCapabilityActive:true,bankPayoutDetailsReady:true},
    source: {eventId:21,state:'platform_funded',reconciled:true,priorOperationResolved:true,
      availableForOrganizerNet:true},
    promoterOrder: {eventId:21,payoutStatus:'pending',disputesClear:true,observedAt,
      completePromoterLedger:true,obligations:[]},
  };
}
test('Friday local close is eligible Wednesday, not one second earlier and with no extra wait', () => {
  const s = fixture(), before = structuredClone(s);
  assert.equal(previewOrganizerBusinessPayout(s,policy,now-1000).status,'scheduled');
  assert.deepEqual(previewOrganizerBusinessPayout(s,policy,now),{
    status:'eligible_for_verified_worker',reason:null,localReleaseDate:'2030-01-09',
    executionAllowed:false,bankArrivalDate:null,
  });
  assert.deepEqual(s,before);
});
test('reviewed holiday removes Monday from the count', () => {
  const p = {...policy,calendar:{...policy.calendar,holidays:['2030-01-07']}};
  const r = previewOrganizerBusinessPayout(fixture(),p,now);
  assert.equal(r.status,'scheduled');
  assert.equal(r.localReleaseDate,'2030-01-10');
});
test('already allocated to the same business is never sent again', () => {
  const s = fixture();
  Object.assign(s.source,{state:'already_allocated',allocatedAccountId:s.business.connectedAccountId});
  assert.equal(previewOrganizerBusinessPayout(s,policy,now).status,'already_allocated_check_stripe');
  s.source.allocatedAccountId = 'acct_other_fixture';
  assert.equal(previewOrganizerBusinessPayout(s,policy,now).reason,'prior_allocation_destination_mismatch');
});
test('verified zero balance does not invent an obligation', () => {
  const s = fixture();
  s.source.state = 'no_net_due';
  assert.equal(previewOrganizerBusinessPayout(s,policy,now).status,'nothing_due');
});
for (const [mutate,reason] of [
  [s=>{s.business.businessId='wrong'},'organizer_business_destination_unverified'],
  [s=>{s.business.ownershipVerified=false},'organizer_business_destination_unverified'],
  [s=>{s.business.connectedAccountId=' '},'organizer_business_destination_unverified'],
  [s=>{s.business.transferCapabilityActive=false},'business_stripe_not_ready'],
  [s=>{s.business.bankPayoutDetailsReady=false},'business_stripe_not_ready'],
  [s=>{s.source.eventId=22},'source_or_prior_operation_unverified'],
  [s=>{s.source.priorOperationResolved=false},'source_or_prior_operation_unverified'],
  [s=>{s.source.reconciled=false},'source_or_prior_operation_unverified'],
  [s=>{s.source.availableForOrganizerNet=false},'available_source_funds_unverified'],
  [s=>{s.event.disputesClear=false},'dispute_review_required'],
  [s=>{s.event.payoutStatus='on_hold'},'event_not_pending'],
  [s=>{s.promoterOrder.completePromoterLedger=false},'complete_event_ledger_required'],
  [s=>{s.promoterOrder.obligations=[{eventId:21,promoterId:'promoter-fixture',
    accountingCurrency:'usd',netCents:1000,status:'pending'}]},'promoter_settlement_unresolved'],
  [s=>{s.observedAt='2030-01-09T04:54:59Z'},'fresh_evidence_required'],
  [s=>{s.event.startAt='2030-01-02T18:00:00-05:00'},'historical_event_requires_review'],
]) test(reason, () => {
  const s=fixture();mutate(s);
  const r=previewOrganizerBusinessPayout(s,policy,now);
  assert.equal(r.status,'blocked');
  assert.equal(r.reason,reason);
  assert.equal(r.executionAllowed,false);
  assert.equal(r.bankArrivalDate,null);
});

function withOrders() {
  const s = fixture();
  s.event.disputesClear = false;
  s.completeOrderScope = true;
  s.disputeScopeVerified = true;
  s.disputedOrderIds = ['open-dispute'];
  s.orders = ['clean', 'open-dispute'].map(orderId => ({
    orderId, eventId: s.event.id, source: { ...s.source, orderId },
  }));
  return s;
}
test('one dispute does not freeze the clean order, and confirmed credit cannot be sent again', () => {
  const s=withOrders();
  assert.equal(previewOrganizerOrders(s,policy,now-1000).status,'scheduled');
  const first=previewOrganizerOrders(s,policy,now);
  assert.equal(first.executionAllowed,false);
  assert.equal(first.localReleaseDate,'2030-01-09');
  assert.deepEqual(first.entries.map(x=>x.status),['eligible_for_verified_worker','excluded_dispute']);
  const clean=s.orders[0].source;
  Object.assign(clean,{state:'already_allocated',allocatedAccountId:s.business.connectedAccountId});
  assert.equal(previewOrganizerOrders(s,policy,now).entries[0].status,'already_allocated_check_stripe');
  clean.priorOperationResolved=false;
  assert.equal(previewOrganizerOrders(s,policy,now).entries[0].reason,'source_or_prior_operation_unverified');
});
test('open disputes without an exact reconciled order never qualify the rest', () => {
  for (const patch of [{disputeScopeVerified:false},{disputedOrderIds:['other']},{completeOrderScope:false}]) {
    assert.equal(previewOrganizerOrders({...withOrders(),...patch},policy,now).status,'blocked');
  }
  const s=withOrders();
  s.orders[0].source.orderId='other';
  assert.equal(previewOrganizerOrders(s,policy,now).reason,'order_scope_mismatch');
  s.orders[0].source.orderId='clean';
  s.event.payoutStatus='on_hold';
  assert.equal(previewOrganizerOrders(s,policy,now).reason,'event_not_pending');
});
test('a clean order cannot be redirected to another business', () => {
  const s=withOrders();
  s.business.businessId='different-business';
  assert.equal(previewOrganizerOrders(s,policy,now).entries[0].reason,'organizer_business_destination_unverified');
});

test('organizer release is the third business day while the promoter calendar stays at two', () => {
  const { event } = fixture();
  const promoter = evaluateFuturePromoterSchedule(event, policy, now);
  const organizer = previewOrganizerBusinessPayout(fixture(), policy, now);
  assert.equal(promoter.localReleaseDate, '2030-01-08');
  assert.equal(promoter.status, 'due_for_checks');
  assert.equal(organizer.localReleaseDate, '2030-01-09');
});
test('the shared evaluator refuses any business-day count other than two or three', () => {
  const { event } = fixture();
  for (const days of [0, 1, 4, 5, undefined]) {
    const r = evaluateFuturePayoutSchedule(event, policy, now, days);
    assert.equal(r.status, 'blocked');
    assert.equal(r.blocker, 'schedule_policy_not_configured');
    assert.equal(r.executionAllowed, false);
  }
});
