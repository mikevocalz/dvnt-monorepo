// Kept apart from hooks/bounded-poll.test.ts: that file runs in an isolated
// fixture job that resolves no packages for ES imports, and the poll it covers
// needs none. This one needs the real store, so it runs with the workspace
// install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { useSneakyPurchaseStore } from "./sneaky-purchase-store.ts";

test("a stalled activation keeps the purchased plan, so a late entitlement still completes it", () => {
  const store = useSneakyPurchaseStore;
  store.getState().purchaseSucceeded("sneaky_tier_1");
  store.getState().markActivationOverdue();
  assert.equal(store.getState().activationOverdue, true);
  assert.equal(store.getState().activatingPlanKey, "sneaky_tier_1");

  store.getState().activationConfirmed();
  assert.equal(store.getState().activatingPlanKey, null);
  assert.equal(store.getState().activationOverdue, false);
});

test("a new purchase starts with a fresh activation wait", () => {
  const store = useSneakyPurchaseStore;
  store.getState().purchaseSucceeded("sneaky_tier_1");
  store.getState().markActivationOverdue();
  store.getState().purchaseSucceeded("sneaky_tier_2");
  assert.equal(store.getState().activationOverdue, false);
});
