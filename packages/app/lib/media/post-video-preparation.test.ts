import test from "node:test";
import assert from "node:assert/strict";
import { videoEncodePlan, validatePreparedUploadVideo } from "./video-preparation.ts";

import { VIDEO_INPUT_MAX_BYTES } from "./upload-policy.ts";

const MB = 1024 * 1024;
const source = { width: 1080, height: 1920, durationSec: 60, fps: 30, frameCount: 1800, audioTrackCount: 1 };

test("full 60s portrait posts above budget can be prepared at source resolution", () => {
  const plan = videoEncodePlan(111 * MB, source, "post-video");
  assert.equal(plan.action, "encode");
  assert.equal(plan.maxLongEdge, 1920);
  assert.ok(plan.videoBitrateBps! > 2_500_000);
  assert.ok(plan.bitsPerPixel! >= 0.04);
  assert.ok((plan.videoBitrateBps! + 128_000) * 60 / 8 < 25 * MB);
  assert.doesNotThrow(() => validatePreparedUploadVideo(25 * MB, source, source, "post-video"));
});

test("never upload a truncated, shrunk, oversize, or muted prepared post", () => {
  assert.throws(() => validatePreparedUploadVideo(25 * MB + 1, source, source, "post-video"), /25MB/);
  for (const changed of [{ durationSec: 59 }, { width: 720 }, { frameCount: 1799 }, { audioTrackCount: 0 }]) {
    assert.throws(() => validatePreparedUploadVideo(24 * MB, source, { ...source, ...changed }, "post-video"));
  }
  assert.throws(() => videoEncodePlan(VIDEO_INPUT_MAX_BYTES + 1, source, "post-video"), /150MB/);
  assert.throws(() => videoEncodePlan(111 * MB, { ...source, durationSec: 61 }, "post-video"), /60 seconds/);
  assert.throws(() => videoEncodePlan(111 * MB, { ...source, width: 2160, height: 3840, fps: 60 }, "post-video"), /original resolution/);
});
