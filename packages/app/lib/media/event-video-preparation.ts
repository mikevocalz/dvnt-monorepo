import { videoEncodePlan, validatePreparedUploadVideo, type UploadVideoMetadata } from "./video-preparation.ts";
export { VIDEO_INPUT_MAX_BYTES as EVENT_VIDEO_INPUT_MAX_BYTES } from "./upload-policy.ts";
export { VIDEO_PREPARATION_TIMEOUT_MS as EVENT_VIDEO_PREPARATION_TIMEOUT_MS } from "./video-preparation.ts";
export type EventVideoMetadata = UploadVideoMetadata;

type EventVideoKind = "event-video" | "event-moment-video";
export const eventVideoEncodePlan = (size: number, meta: EventVideoMetadata, kind: EventVideoKind = "event-video") =>
  videoEncodePlan(size, meta, kind);
export const validatePreparedEventVideo = (size: number, input: EventVideoMetadata, output: EventVideoMetadata, kind: EventVideoKind = "event-video") =>
  validatePreparedUploadVideo(size, input, output, kind);
