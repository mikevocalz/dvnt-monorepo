import { test } from "node:test";
import assert from "node:assert/strict";
import { createRefundConfirmModalStore } from "./refund-confirm-modal-store.ts";

test("two refund modals keep separate reasons and reset clears one", () => {
  const first = createRefundConfirmModalStore();
  const second = createRefundConfirmModalStore();
  first.getState().setReason("Event moved");
  first.getState().setSending(true);
  assert.deepEqual([second.getState().reason, second.getState().sending], ["", false]);
  first.getState().reset();
  const s = first.getState();
  assert.deepEqual([s.reason, s.sending, s.result], ["", false, null]);
});
