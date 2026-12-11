import { videoDurationLimitForKind, sizeLimitForKind } from "./upload-policy.ts";
import { planVideoUpload } from "./video-quality.ts";

// This is an input/processing ceiling, not the upload ceiling. The original
// stays on the device; only a verified copy under the surface's cap is sent.
export const VIDEO_INPUT_MAX_BYTES = 150 * 1024 * 1024;
export const VIDEO_PREPARATION_TIMEOUT_MS = 5 * 60_000;

export interface UploadVideoMetadata {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  audioTrackCount: number;
}

export type PreparedVideoKind = "post-video" | "event-video" | "event-moment-video";
export function videoEncodePlan(sizeBytes: number, metadata: UploadVideoMetadata, kind: PreparedVideoKind) {
  const budgetBytes = sizeLimitForKind(kind);
  const budgetMB = budgetBytes / (1024 * 1024);
  if (sizeBytes > VIDEO_INPUT_MAX_BYTES) {
    throw new Error(`Choose a video up to 150MB to prepare a ${budgetMB}MB copy.`);
  }
  if (![metadata.durationSec, metadata.width, metadata.height, metadata.fps, metadata.frameCount]
    .every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error("Couldn't read this video's timing and resolution. Export an MP4 and try again.");
  }
  const maxSeconds = videoDurationLimitForKind(kind);
  if (Math.round(metadata.durationSec) > maxSeconds) {
    throw new Error(`Videos can be up to ${maxSeconds} seconds.`);
  }
  const plan = planVideoUpload({
    sizeBytes,
    budgetBytes,
    durationSec: metadata.durationSec,
    width: metadata.width,
    height: metadata.height,
    fps: metadata.fps,
  });
  if (plan.action !== "encode" || !plan.videoBitrateBps) {
    throw new Error(plan.action === "too_large"
      ? `This clip cannot fit under ${budgetMB}MB at its original resolution without reducing detail. Trim it, or export a smaller MP4.`
      : "Couldn't prepare a smaller copy of this video.");
  }
  return plan;
}

export function validatePreparedUploadVideo(
  sizeBytes: number,
  source: UploadVideoMetadata,
  output: UploadVideoMetadata,
  kind: PreparedVideoKind,
): void {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > sizeLimitForKind(kind)) {
    throw new Error(`The prepared video is empty or exceeds ${sizeLimitForKind(kind) / (1024 * 1024)}MB. Try a smaller MP4.`);
  }
  if (output.width !== source.width || output.height !== source.height) {
    throw new Error("Video preparation changed the resolution. Your original has been kept; try a smaller MP4 export.");
  }
  if (!Number.isFinite(output.durationSec) || Math.abs(output.durationSec - source.durationSec) > 0.25 ||
    output.frameCount !== source.frameCount || output.audioTrackCount !== source.audioTrackCount) {
    throw new Error("Couldn't preserve the complete video and audio. Your original has been kept; try an MP4 export.");
  }
}
