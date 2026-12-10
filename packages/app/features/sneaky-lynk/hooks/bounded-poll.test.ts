import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { startBoundedPoll } from "./bounded-poll.ts";
import { useSneakyPurchaseStore } from "../stores/sneaky-purchase-store.ts";

test("an entitlement that never arrives stops being polled at the limit", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  try {
    let polls = 0;
    let expired = 0;
    startBoundedPoll({ intervalMs: 4000, limitMs: 60_000, poll: () => { polls += 1; }, onExpired: () => { expired += 1; } });

    mock.timers.tick(60_000);
    assert.equal(polls, 15);
    assert.equal(expired, 0);

    mock.timers.tick(4000);
    assert.equal(expired, 1);

    mock.timers.tick(60 * 60_000);
    assert.equal(polls, 15, "nothing is requested after the limit");
    assert.equal(expired, 1, "expiry is reported once");
  } finally {
    mock.timers.reset();
  }
});

test("stopping early (the plan arrived, or the sheet closed) ends the poll without expiry", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  try {
    let polls = 0;
    let expired = 0;
    const stop = startBoundedPoll({ intervalMs: 4000, limitMs: 60_000, poll: () => { polls += 1; }, onExpired: () => { expired += 1; } });
    mock.timers.tick(8000);
    stop();
    mock.timers.tick(120_000);
    assert.equal(polls, 2);
    assert.equal(expired, 0);
  } finally {
    mock.timers.reset();
  }
});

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
