import test from "node:test";
import assert from "node:assert/strict";
import { LYNK_PLAN_LIMITS } from "../../../../apps/mobile/supabase/functions/_shared/lynk-subscription.ts";
import { LYNK_PAID_PLANS, LYNK_PLANS, PLANS, lynkPlanByLegacyId } from "./plans.ts";
import { lynkDurationLabel, lynkPeopleLabel, lynkPriceLabel } from "./lynk-plan-copy.ts";

const server = (key: string) => {
  assert.ok(Object.hasOwn(LYNK_PLAN_LIMITS, key), `server has no limits for ${key}`);
  return LYNK_PLAN_LIMITS[key];
};

test("the client Lynk plan table matches the limits the server enforces", () => {
  assert.deepEqual(LYNK_PLANS.map((p) => p.key), ["free", "sneaky_tier_1", "sneaky_tier_2"]);
  for (const plan of LYNK_PLANS) {
    assert.equal(plan.maxParticipants, server(plan.key).maxParticipants, `${plan.key} people`);
    assert.equal(plan.sessionMinutes, server(plan.key).sessionMinutes, `${plan.key} minutes`);
    assert.equal(plan.peopleLabel, lynkPeopleLabel(server(plan.key).maxParticipants));
    assert.equal(plan.durationLabel, lynkDurationLabel(server(plan.key).sessionMinutes));
  }
});

test("the plan facts are free 5 people for 5 minutes, then 25 and 50 people at $15 and $25", () => {
  const [free, tier1, tier2] = LYNK_PLANS;
  assert.deepEqual([free.maxParticipants, free.sessionMinutes, free.priceLabel], [5, 5, "Free"]);
  assert.deepEqual([tier1.maxParticipants, tier1.sessionMinutes, tier1.priceLabel], [25, null, "$15 a month"]);
  assert.deepEqual([tier2.maxParticipants, tier2.sessionMinutes, tier2.priceLabel], [50, null, "$25 a month"]);
  assert.deepEqual(LYNK_PAID_PLANS.map((p) => p.legacyId), ["host_25", "host_50"]);
  assert.equal(lynkPlanByLegacyId("host_50")?.key, "sneaky_tier_2");
  assert.equal(lynkPlanByLegacyId("sneaky_access"), undefined);
});

test("every people line in the catalogue quotes the server's limit for that plan", () => {
  for (const plan of Object.values(PLANS)) {
    const people = plan.bullets.sneaky.filter((b) => /people/.test(b));
    for (const line of people) {
      assert.equal(line, lynkPeopleLabel(server(plan.key).maxParticipants), `${plan.key}: ${line}`);
    }
    const minutes = plan.bullets.sneaky.filter((b) => /minute|time limit/i.test(b));
    for (const line of minutes) {
      assert.equal(line, lynkDurationLabel(server(plan.key).sessionMinutes), `${plan.key}: ${line}`);
    }
  }
});

test("no Lynk plan copy calls a capped plan unlimited", () => {
  for (const plan of LYNK_PLANS) {
    const copy = JSON.stringify([plan, PLANS[plan.key].positioning]);
    assert.doesNotMatch(copy, /unlimited/i, plan.key);
    assert.doesNotMatch(copy, /\b7\b/, plan.key);
  }
  assert.equal(lynkPriceLabel(1499), "$14.99 a month");
});

// Web and native billing, the subscription modal on both rails and the web
// room's time-limit dialog are rendered with this catalogue and with a changed
// one (scripts/test-lynk-plan-screens-dom.cjs, scripts/test-lynk-room-wiring-dom.cjs):
// their prices, limits and minutes follow the module and none is written in.
