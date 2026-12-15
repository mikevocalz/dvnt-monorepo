import { test } from "node:test";
import assert from "node:assert/strict";
import { createCapabilityTierStore } from "./capability-tier-store.ts";

test("each useCapabilityTier caller keeps its own probe result", () => {
  const a = createCapabilityTierStore({ tier: "gradient", reduceMotion: false, ready: false });
  const b = createCapabilityTierStore({ tier: "gradient", reduceMotion: false, ready: false });

  a.getState().setCapability({ tier: "gradient", reduceMotion: true, ready: true });
  assert.deepEqual(a.getState().capability, { tier: "gradient", reduceMotion: true, ready: true });
  assert.deepEqual(b.getState().capability, { tier: "gradient", reduceMotion: false, ready: false });

  const before = a.getState().capability;
  a.getState().setReduceMotion(false);
  assert.deepEqual(a.getState().capability, { tier: "gradient", reduceMotion: false, ready: true });
  assert.notEqual(a.getState().capability, before);
  b.getState().setReduceMotion(true);
  assert.equal(b.getState().capability.ready, false);
  assert.equal(a.getState().capability.reduceMotion, false);
});
