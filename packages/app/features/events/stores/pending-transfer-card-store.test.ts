import { test } from "node:test";
import assert from "node:assert/strict";
import { createPendingTransferCardStore } from "./pending-transfer-card-store.ts";

test("each pending-transfer card keeps its own busy flag", () => {
  const first = createPendingTransferCardStore();
  const second = createPendingTransferCardStore();
  first.getState().setIsActing(true);
  assert.equal(first.getState().isActing, true);
  assert.equal(second.getState().isActing, false);
  first.getState().setIsActing(false);
  assert.equal(first.getState().isActing, false);
});
