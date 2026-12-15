import { test } from "node:test";
import assert from "node:assert/strict";
import { createMapSharingPromptStore } from "./map-sharing-prompt-store.ts";

test("each map sharing prompt caller keeps its own open and success flags", () => {
  const consent = createMapSharingPromptStore();
  const settings = createMapSharingPromptStore();
  consent.getState().setOpen(true);
  settings.getState().setSuccess(true);
  assert.deepEqual(
    { open: consent.getState().open, success: consent.getState().success },
    { open: true, success: false },
  );
  assert.deepEqual(
    { open: settings.getState().open, success: settings.getState().success },
    { open: false, success: true },
  );
});
