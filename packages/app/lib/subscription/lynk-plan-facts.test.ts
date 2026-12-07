import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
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

test("plan screens read the shared table instead of writing their own numbers", () => {
  const files = [
    "../../features/sneaky-lynk/components/SneakySubscriptionModal.tsx",
    "../../features/sneaky-lynk/screens/billing.web.tsx",
    "../../features/routes/screens/(protected)/sneaky-lynk/billing.tsx",
    "../../features/sneaky-lynk/ui/web/room-stage.tsx",
  ];
  for (const rel of files) {
    const source = readFileSync(new URL(rel, import.meta.url), "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.doesNotMatch(code, /Unlimited/, rel);
    assert.doesNotMatch(code, /\$(?:2\.99|9\.99|14\.99|15|24\.99|25)\b/, rel);
    assert.doesNotMatch(code, /\b(?:5|7|10|15|25|50|999) (?:people|participants|screens)\b/, rel);
    assert.doesNotMatch(code, /\b5[- ]minute/, rel);
    assert.match(code, /LYNK_(?:PAID_)?PLANS|lynkPeopleLabel|PLANS\.free\.entitlements/, rel);
  }
});
