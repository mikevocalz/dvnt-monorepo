/**
 * node --test packages/app/lib/hooks/fishjam-conference-store.test.ts
 *
 * Each mounted conference owns its capture and runtime stores, so a second
 * room (or a remount after leaving) starts with no published device, no
 * error and no pending retries.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { createCaptureStore, createConferenceRuntimeStore } from "../lynk/fishjam-conference-store.ts";

test("conference capture and retries are per mounted room", () => {
  const camera = createCaptureStore();
  const mic = createCaptureStore();
  camera.getState().setPublished(true);
  camera.getState().setError("Camera blocked");
  assert.deepEqual([mic.getState().published, mic.getState().error], [false, null]);

  const room = createConferenceRuntimeStore(true);
  room.getState().retryCamera();
  room.getState().retryCamera();
  room.getState().retryMic();
  assert.deepEqual([room.getState().cameraRetry, room.getState().micRetry], [2, 1]);
  const hidden = createConferenceRuntimeStore(false);
  assert.deepEqual([hidden.getState().visible, hidden.getState().cameraRetry], [false, 0]);
});
