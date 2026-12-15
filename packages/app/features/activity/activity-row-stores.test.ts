/**
 * node --test packages/app/features/activity/activity-row-stores.test.ts
 *
 * Activity rows each own their thumbnail and invite-button state. A broken
 * thumbnail or an accepted invite on one row must not show on another.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createCoOrgInviteStore,
  createEventInviteAcceptStore,
  createThumbErrorStore,
} from "./activity-row-stores.ts";

test("thumbnail error flags are per row", () => {
  const a = createThumbErrorStore();
  const b = createThumbErrorStore();
  a.getState().markErrored();
  assert.equal(a.getState().errored, true);
  assert.equal(b.getState().errored, false);
});

test("co-organizer invite actions are per row", () => {
  const a = createCoOrgInviteStore();
  const b = createCoOrgInviteStore();
  a.getState().setLoading("accept");
  assert.equal(a.getState().loading, "accept");
  assert.equal(b.getState().loading, null);
  a.getState().setResolved("accepted");
  a.getState().setLoading(null);
  assert.equal(a.getState().resolved, "accepted");
  assert.equal(b.getState().resolved, null);
});

test("event invite accept buttons are per row", () => {
  const a = createEventInviteAcceptStore();
  const b = createEventInviteAcceptStore();
  a.getState().setLoading(true);
  a.getState().setAccepted(true);
  assert.equal(a.getState().accepted, true);
  assert.equal(b.getState().accepted, false);
  assert.equal(b.getState().loading, false);
});
