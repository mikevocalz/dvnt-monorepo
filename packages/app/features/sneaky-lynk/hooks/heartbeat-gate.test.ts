/**
 * node --test packages/app/features/sneaky-lynk/hooks/heartbeat-gate.test.ts
 *
 * Heartbeats follow the session, except that a guest refused with room_full
 * sends none while the full-room sheet is up (WS-7a question 5).
 */
import test from "node:test";
import assert from "node:assert/strict";

import { createSession, transition } from "../session/machine.ts";
import { shouldSendHeartbeat } from "./heartbeat-gate.ts";

const joining = transition(createSession(), { type: "JOIN" });
const live = transition(joining, { type: "JOIN_GRANTED" });

test("an idle session sends no heartbeat", () => {
  assert.equal(shouldSendHeartbeat(createSession(), null, false), false);
});

test("a live member heartbeats", () => {
  assert.equal(shouldSendHeartbeat(live, null, true), true);
});

test("a guest refused with room_full stops heartbeating although the session is still joining", () => {
  assert.equal(joining.state, "joining");
  assert.equal(shouldSendHeartbeat(joining, null, false), true);
  assert.equal(shouldSendHeartbeat(joining, { reason: "room_full" }, false), false);
});

test("other join errors leave the session in charge", () => {
  assert.equal(shouldSendHeartbeat(live, { reason: "network" }, false), true);
});

test("an automatic retry that gets in heartbeats even before the refusal is cleared", () => {
  assert.equal(shouldSendHeartbeat(live, { reason: "room_full" }, false), false);
  assert.equal(shouldSendHeartbeat(live, { reason: "room_full" }, true), true);
  assert.equal(shouldSendHeartbeat(live, null, true), true);
});
