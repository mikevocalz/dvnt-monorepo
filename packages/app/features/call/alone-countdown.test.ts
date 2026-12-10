import { test } from "node:test";
import assert from "node:assert/strict";
import { aloneSecondsRemaining, decideAloneCountdown } from "./alone-countdown.ts";

/** Drives the decisions the way the call screen does, with a fake interval. */
function harness() {
  let hadRemote = false;
  let counting = false;
  let hungUp = false;
  return {
    update(callPhase: string, remoteCount: number) {
      const decision = decideAloneCountdown({ callPhase, remoteCount, hadRemote, counting });
      hadRemote = decision.hadRemote;
      if (decision.action === "start") counting = true;
      if (decision.action === "cancel") counting = false;
      return decision.action;
    },
    /** The grace window elapses. Only a running clock can hang up. */
    expire() { if (counting) { counting = false; hungUp = true; } },
    get counting() { return counting; },
    get hungUp() { return hungUp; },
  };
}

test("a reconnect stops the alone clock, so it cannot hang up the call being restored", () => {
  const call = harness();
  call.update("connected", 1);
  assert.equal(call.update("connected", 0), "start");

  assert.equal(call.update("reconnecting", 0), "cancel");
  call.expire();
  assert.equal(call.hungUp, false);

  call.update("connected", 1);
  call.expire();
  assert.equal(call.hungUp, false);
});

test("coming back from a reconnect still alone starts a fresh grace window", () => {
  const call = harness();
  call.update("connected", 1);
  call.update("connected", 0);
  call.update("reconnecting", 0);
  assert.equal(call.update("connected", 0), "start");
  call.expire();
  assert.equal(call.hungUp, true);
});

test("the last remote leaving a connected call starts the clock and its expiry hangs up", () => {
  const call = harness();
  call.update("connected", 2);
  assert.equal(call.update("connected", 0), "start");
  assert.equal(call.update("connected", 0), "keep", "a re-render does not restart the window");
  call.expire();
  assert.equal(call.hungUp, true);
});

test("a remote rejoining cancels the clock", () => {
  const call = harness();
  call.update("connected", 1);
  call.update("connected", 0);
  assert.equal(call.update("connected", 1), "cancel");
  assert.equal(call.counting, false);
});

test("a call still ringing its first invitees never arms the clock", () => {
  const call = harness();
  assert.equal(call.update("ringing", 0), "keep");
  assert.equal(call.update("connected", 0), "keep");
  call.expire();
  assert.equal(call.hungUp, false);
});

test("seconds remaining round up and stop at zero", () => {
  assert.equal(aloneSecondsRemaining(60_000, 0), 60);
  assert.equal(aloneSecondsRemaining(60_000, 59_001), 1);
  assert.equal(aloneSecondsRemaining(60_000, 60_000), 0);
  assert.equal(aloneSecondsRemaining(60_000, 75_000), 0);
});
