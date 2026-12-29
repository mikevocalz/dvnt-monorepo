import test from "node:test";
import assert from "node:assert/strict";
import { LYNK_PLAN_LIMITS } from "../../../../apps/mobile/supabase/functions/_shared/lynk-subscription.ts";
import { LYNK_PAID_PLANS, LYNK_PLANS, PLANS, lynkPlanByLegacyId, planSneakyBullets } from "./plans.ts";
import { lynkDurationLabel, lynkPeopleLabel, lynkPriceLabel } from "./lynk-plan-copy.ts";

const server = (key: string) => {
  assert.ok(Object.hasOwn(LYNK_PLAN_LIMITS, key), `server has no limits for ${key}`);
  return LYNK_PLAN_LIMITS[key];
};

test("the client Lynk plan table matches the limits the server enforces", () => {
  assert.deepEqual(LYNK_PLANS.map((p) => p.key), ["free", "sneaky_tier_1", "sneaky_tier_2"]);
  for (const plan of LYNK_PLANS) {
    assert.equal("maxParticipants" in plan, false, `${plan.key} carries no room size`);
    assert.equal(plan.sessionMinutes, server(plan.key).sessionMinutes, `${plan.key} minutes`);
    assert.equal(plan.durationLabel, lynkDurationLabel(server(plan.key).sessionMinutes));
  }
});

test("the plan facts are free for 5 minutes, then 30 minutes per session at $15 and $25", () => {
  const [free, tier1, tier2] = LYNK_PLANS;
  assert.deepEqual([free.sessionMinutes, free.priceLabel], [5, "Free"]);
  assert.deepEqual([tier1.sessionMinutes, tier1.priceLabel], [30, "$15 a month"]);
  assert.deepEqual([tier2.sessionMinutes, tier2.priceLabel], [30, "$25 a month"]);
  assert.deepEqual(LYNK_PAID_PLANS.map((p) => p.legacyId), ["host_25", "host_50"]);
  assert.equal(lynkPlanByLegacyId("host_50")?.key, "sneaky_tier_2");
  assert.equal(lynkPlanByLegacyId("sneaky_access"), undefined);
});

test("no plan writes its own room size; every plan shows the one server seat cap", () => {
  for (const plan of Object.values(PLANS)) {
    for (const line of [...plan.bullets.sneaky, ...plan.bullets.events, plan.positioning ?? ""]) {
      assert.doesNotMatch(line, /people|participants|\bppl\b|\b(5|10|12|20|25|50) (people|guests|seats)/i, `${plan.key}: ${line}`);
    }
    const minutes = plan.bullets.sneaky.filter((b) => /minute|time limit/i.test(b));
    for (const line of minutes) {
      assert.equal(line, lynkDurationLabel(server(plan.key).sessionMinutes), `${plan.key}: ${line}`);
    }
    for (const cap of [50, 12]) {
      const shown = planSneakyBullets(plan.bullets.sneaky, cap);
      assert.deepEqual(shown.filter((b) => /people/.test(b)), [lynkPeopleLabel(cap)], `${plan.key} at ${cap}`);
    }
    assert.deepEqual(planSneakyBullets(plan.bullets.sneaky, undefined), plan.bullets.sneaky, "an unread cap is never guessed");
  }
  for (const plan of LYNK_PLANS) assert.equal(JSON.stringify(plan).includes("people"), false, plan.key);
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
