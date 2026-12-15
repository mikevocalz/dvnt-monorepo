import { test } from "node:test";
import assert from "node:assert/strict";
import { createStillPreviewStore, initialStillPreviewState } from "./still-preview-store.ts";

test("each media card keeps its own preview state", () => {
  const first = createStillPreviewStore();
  const second = createStillPreviewStore();
  first.getState().setNeedsDecode(true);
  first.getState().setDecoded("blob:first");
  assert.equal(first.getState().needsDecode, true);
  assert.equal(first.getState().decoded, "blob:first");
  assert.deepEqual(
    { decoded: second.getState().decoded, failed: second.getState().failed, needsDecode: second.getState().needsDecode },
    initialStillPreviewState,
  );
  second.getState().setFailed(true);
  assert.equal(first.getState().failed, false);
  assert.equal(second.getState().failed, true);
});

test("reset restores one card without touching another", () => {
  const first = createStillPreviewStore();
  const second = createStillPreviewStore();
  first.getState().setFailed(true);
  second.getState().setFailed(true);
  first.getState().reset();
  assert.equal(first.getState().failed, false);
  assert.equal(first.getState().decoded, null);
  assert.equal(second.getState().failed, true);
});
