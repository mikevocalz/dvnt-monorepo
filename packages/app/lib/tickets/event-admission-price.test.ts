import test from "node:test";
import assert from "node:assert/strict";
import { eventAdmissionBadge } from "./event-admission-price.ts";

const ga = { name: "General Admission", tier_type: "ga", price_cents: 3500 };
const vip = { name: "VIP", tier_type: "vip", price_cents: 2000 };

test("a paid public GA is shown exactly, not Free or a cheaper offer", () => {
  assert.equal(eventAdmissionBadge([
    ga, vip,
    { name: "Promotional admission", tier_type: "ga", price_cents: 500 },
    { name: "Staff", tier_visibility: "hidden", tier_type: "comp", price_cents: 0 },
    { name: "Code required", tier_visibility: "locked", tier_type: "ga", price_cents: 0 },
    { name: "Coat check", category: "service", price_cents: 1000 },
  ], 0, true), "$35");
});

test("real public free GA wins; standalone services and comp tickets do not represent entry", () => {
  assert.equal(eventAdmissionBadge([{ ...ga, price_cents: 0 }, vip], 35, true), "Free");
  assert.equal(eventAdmissionBadge([
    { category: "service", price_cents: 1000 },
    { tier_visibility: "hidden", price_cents: 0 },
    { tier_type: "comp", price_cents: 0 },
  ], 0, true), null);
});

test("unloaded paid catalog does not flash Free; legacy non-ticketed RSVP still reads Free", () => {
  assert.equal(eventAdmissionBadge([], 0, true), null);
  assert.equal(eventAdmissionBadge([], 0, false), "Free");
  assert.equal(eventAdmissionBadge([], 35, true), "From $35");
  assert.equal(eventAdmissionBadge([vip], 0, true), "From $20");
});

test("GA uses the current scheduled price and excludes inactive and delayed rows", () => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  assert.equal(eventAdmissionBadge([
    { ...ga, price_schedule: [{ effective_at: "2026-12-16T00:00:00Z", price_cents: 3250 }] },
    { ...ga, is_active: false, price_cents: 0 },
    { ...ga, sale_start: "2026-12-17T00:00:00Z", price_cents: 0 },
    { ...ga, sale_end: "2026-12-15T00:00:00Z", price_cents: 0 },
    vip,
  ], 0, true, now), "$32.50");
});
