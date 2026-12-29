import test from "node:test";
import assert from "node:assert/strict";
import { lynkCreateSummary } from "./lynk-create-summary.ts";
import { resolveEntitlementsForUser } from "./entitlements.ts";
import { PLANS } from "./plans.ts";
import { lynkDurationLabel, lynkPeopleLabel } from "./lynk-plan-copy.ts";
import type { RailedSubscriptionRecord } from "./subscription-records.ts";
const now=new Date('2026-10-14T00:00:00Z');
function present(records: RailedSubscriptionRecord[], isLoading=false,isError=false,seatCap:number|null=50){return lynkCreateSummary({entitlements:resolveEntitlementsForUser(records,now),isLoading,isError},seatCap??undefined);}
function vip(extra:Partial<RailedSubscriptionRecord>={}):RailedSubscriptionRecord{return {rail:null,productFamily:'dvnt_membership',planKey:'dvnt_vip',status:'active',currentPeriodEnd:null,source:'complimentary',...extra};}
test('permanent comp VIP shows included benefits without an upsell',()=>{
 const value=present([vip()]);assert.equal(value.title,'VIP · Lynk included');assert.match(value.description,/No additional Lynk subscription/);assert.deepEqual(value.benefits,['30 minutes per Lynk','Up to 50 people per Lynk','No monthly hosting limit']);assert.doesNotMatch(JSON.stringify(value),/\$|Upgrade|Unlimited/);
});
test('paid Stripe, iOS and Play memberships use the same coverage',()=>{
 for(const rail of ['web_stripe','ios_iap','play_iap'] as const){assert.equal(present([vip({source:undefined,rail})]).title,'VIP · Lynk included');}
});
test('every active plan shows the server room size and its own duration limit',()=>{
 for(const plan of Object.values(PLANS)){const value=present([{rail:null,productFamily:plan.family,planKey:plan.key,status:'active'}]);assert.ok(value.benefits.includes(lynkPeopleLabel(50)));assert.ok(value.benefits.includes(lynkDurationLabel(plan.entitlements.sessionMinutes)));assert.doesNotMatch(JSON.stringify(value),/\$15|\$25|Unlimited screens|Unlimited session/);}
});
test('the room size line follows the server cap and is left out while it is unknown',()=>{
 assert.ok(present([vip()],false,false,12).benefits.includes('Up to 12 people per Lynk'));
 const unknown=present([vip()],false,false,null);assert.deepEqual(unknown.benefits,['30 minutes per Lynk','No monthly hosting limit']);
});
test('pending and failed reads never advertise a free downgrade or upgrade',()=>{
 for(const value of [present([],true),present([],false,true)]){assert.equal(value.title,'Your Lynk benefits');assert.deepEqual(value.benefits,[]);assert.doesNotMatch(JSON.stringify(value),/Free Lynk|subscription is needed|\$/);}
});
test('expired grants fall back to free while paid Founders wins over VIP',()=>{
 assert.equal(present([vip({currentPeriodEnd:'2026-10-01T00:00:00Z'})]).title,'Free Lynk access');
 assert.match(present([vip(),vip({planKey:'dvnt_founders_circle',source:undefined,rail:'web_stripe'})]).title,/Founders/);
});
// The web and native create screens are rendered with a fake useEntitlements in
// scripts/test-lynk-plan-screens-dom.cjs: they show this summary (with the real
// and a changed plan catalogue), no legacy prices, and Retry calls refetch.
