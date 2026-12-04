import assert from "node:assert/strict";
import { test } from "node:test";
import { ageRestrictedGuestAdmission } from "./verified-guest-event-admission.ts";

const now = Date.parse("2026-12-04T16:00:00Z");
const event = { eventId: 133, visibility: "public", hidden: false, published: true, active: true, minimumAge: 21 };
const config = { eventId: 133, enabled: true };
const proof = { eventId: 133, checkoutId: "fixture-only", providerDecision: "approved" as const, verifiedAgeFloor: 21, expiresAt: "2026-12-04T16:10:00Z" };

test("approved age proof only opens the exact opted-in event and checkout", () => {
  assert.equal(ageRestrictedGuestAdmission(event, config, "fixture-only", proof, now), "verified-guest");
  assert.equal(ageRestrictedGuestAdmission(event, config, "new-checkout", proof, now), "verify-age");
  assert.equal(ageRestrictedGuestAdmission(event, config, "fixture-only", { ...proof, eventId: 132 }, now), "verify-age");
  assert.equal(ageRestrictedGuestAdmission(event, { ...config, eventId: 132 }, "fixture-only", proof, now), "guest-disabled");
  assert.equal(ageRestrictedGuestAdmission(event, null, "fixture-only", proof, now), "guest-disabled");
});

test("a paid guest flow does not change guest visibility or excuse 21+ verification", () => {
  for (const unavailable of [{ visibility: "private" }, { hidden: true }, { published: false }, { active: false }]) {
    assert.equal(ageRestrictedGuestAdmission({ ...event, ...unavailable }, config, "fixture-only", proof, now), "event-unavailable");
  }
  for (const invalid of [null, { ...proof, verifiedAgeFloor: 20 }, { ...proof, providerDecision: "pending" as const }, { ...proof, expiresAt: "2026-12-04T16:00:00Z" }]) {
    assert.equal(ageRestrictedGuestAdmission(event, config, "fixture-only", invalid, now), "verify-age");
  }
});
