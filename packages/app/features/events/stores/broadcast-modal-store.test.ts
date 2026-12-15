import { test } from "node:test";
import assert from "node:assert/strict";
import { createBroadcastModalStore } from "./broadcast-modal-store.ts";

test("two broadcast modals keep separate drafts and reset back to all attendees", () => {
  const first = createBroadcastModalStore();
  const second = createBroadcastModalStore();
  first.getState().setMessage("Doors at 9");
  first.getState().setAudience("unscanned");
  first.getState().setSending(true);
  const s = second.getState();
  assert.deepEqual([s.message, s.audience, s.sending], ["", "all", false]);
  first.getState().reset();
  const r = first.getState();
  assert.deepEqual([r.message, r.audience, r.sending], ["", "all", false]);
});
