import test from 'node:test';
import assert from 'node:assert/strict';
import { previewOrganizerBusinessPayout } from './payments/organizer-business-payout-preview.mjs';

const now = Date.parse('2030-01-08T05:00:00Z');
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
test('Friday local close is eligible Tuesday, not one second earlier and with no extra wait', () => {
  const s = fixture(), before = structuredClone(s);
  assert.equal(previewOrganizerBusinessPayout(s,policy,now-1000).status,'scheduled');
  assert.deepEqual(previewOrganizerBusinessPayout(s,policy,now),{
    status:'eligible_for_verified_worker',reason:null,localReleaseDate:'2030-01-08',
    executionAllowed:false,bankArrivalDate:null,
  });
  assert.deepEqual(s,before);
});
test('reviewed holiday removes Monday from the count', () => {
  const p = {...policy,calendar:{...policy.calendar,holidays:['2030-01-07']}};
  const r = previewOrganizerBusinessPayout(fixture(),p,now);
  assert.equal(r.status,'scheduled');
  assert.equal(r.localReleaseDate,'2030-01-09');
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
  [s=>{s.observedAt='2030-01-08T04:54:59Z'},'fresh_evidence_required'],
  [s=>{s.event.startAt='2030-01-02T18:00:00-05:00'},'historical_event_requires_review'],
]) test(reason, () => {
  const s=fixture();mutate(s);
  const r=previewOrganizerBusinessPayout(s,policy,now);
  assert.equal(r.status,'blocked');
  assert.equal(r.reason,reason);
  assert.equal(r.executionAllowed,false);
  assert.equal(r.bankArrivalDate,null);
});
