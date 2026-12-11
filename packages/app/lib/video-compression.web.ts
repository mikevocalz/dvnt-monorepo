/** Browser media validation and scoped, on-device preparation for ordinary posts. */
import { browserFileMime, isGenericMime } from "./media/browser-file-mime.ts";
import { sizeLimitForKind } from "./media/upload-policy.ts";
import { isWithinVideoLimit } from "./media/video-duration.web.ts";
import { VIDEO_INPUT_MAX_BYTES } from "./media/video-preparation.ts";
export interface VideoMetadata { duration: number; width: number; height: number; bitrate: number; codec: string; fileSize: number; fps: number; }
export interface ValidationResult { valid: boolean; errors: string[]; metadata?: VideoMetadata; }
export interface CompressionResult { success: boolean; outputPath?: string; originalSize?: number; compressedSize?: number; compressionRatio?: number; error?: string;
  /** True only for a separately prepared upload copy. */
  reencoded?: boolean;
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
}
export interface CompressionProgress { percentage: number; timeElapsed: number; estimatedTimeRemaining?: number; }

function readMetadata(uri: string, fileSize: number): Promise<VideoMetadata | null> {
  return new Promise((resolve) => {
      const video = document.createElement("video");
      const finish = (metadata: VideoMetadata | null) => {
        clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute("src");
        video.load();
        resolve(metadata);
      };
      const timer = setTimeout(() => finish(null), 15_000);
      video.preload = "metadata";
      video.onloadedmetadata = () => finish(Number.isFinite(video.duration) && video.duration > 0 && video.videoWidth > 0 && video.videoHeight > 0 ? {
        duration: video.duration, width: video.videoWidth, height: video.videoHeight,
        bitrate: 0, codec: "browser-supported", fileSize, fps: 0,
      } : null);
      video.onerror = () => finish(null);
      video.src = uri;
  });
}
export async function getVideoMetadata(uri: string): Promise<VideoMetadata | null> {
  try {
    const response = await fetch(uri, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return null;
    return await readMetadata(uri, (await response.blob()).size);
  } catch { return null; }
}
export async function validateVideo(uri: string): Promise<ValidationResult> {
  const metadata = await getVideoMetadata(uri);
  if (!metadata) return { valid: false, errors: ["This browser cannot read that video. Export an MP4 (H.264) and try again."] };
  const errors: string[] = [];
  if (metadata.duration > 60) errors.push("Videos must be 60 seconds or shorter.");
  if (metadata.fileSize > 150 * 1024 * 1024) errors.push("Video exceeds 150MB. Trim or export a smaller MP4.");
  return { valid: !errors.length, errors, metadata };
}
export async function compressVideo(uri: string, onProgress?: (progress: CompressionProgress) => void, budgetBytes?: number): Promise<CompressionResult> {
  const validation = await validateVideo(uri);
  if (!validation.valid) return { success: false, error: validation.errors.join(" ") };
  onProgress?.({ percentage: 100, timeElapsed: 0 });
  // The browser has no encoder here, so a file over the surface's budget is
  // reported rather than shipped to be refused by the server. react-native-
  // compressor is native-only; adding a WASM/MediaRecorder encode on web is a
  // separate decision, not something to fake with a size check.
  const size = validation.metadata!.fileSize;
  if (budgetBytes && size > budgetBytes) {
    return {
      success: false,
      error: `That video is ${(size / 1048576).toFixed(1)}MB — the limit here is ${(budgetBytes / 1048576).toFixed(0)}MB. Trim it, or export a smaller file.`,
    };
  }
  // The upload transport enforces the actual server limit before sending bytes.
  // Do not pretend this browser has transcoded the file or shrunk it.
  return { success: true, outputPath: uri, originalSize: validation.metadata!.fileSize,
    compressedSize: validation.metadata!.fileSize, compressionRatio: 0,
    // The legacy, non-post path uploads the selected file as-is and
    // reports the dimensions the browser measured so the stored row has them.
    reencoded: false,
    width: validation.metadata?.width ?? null,
    height: validation.metadata?.height ?? null };
}
const uploadCopies = new Set<string>();

/** Never replace the draft's original. Only the bytes sent to upload may change. */
export async function prepareRegularPostVideo(
  uri: string,
  onProgress?: (progress: CompressionProgress) => void,
  sourceMime?: string,
): Promise<CompressionResult> {
  const start = performance.now();
  let lastPercentage = -1;
  const progress = (percentage: number) => {
    if (percentage <= lastPercentage) return;
    lastPercentage = percentage;
    onProgress?.({ percentage, timeElapsed: performance.now() - start });
  };
  try {
    const response = await fetch(uri, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error("Couldn’t read the selected video. Please choose it again.");
    const blob = await response.blob();
    if (!blob.size || blob.size > VIDEO_INPUT_MAX_BYTES) throw new Error("Choose a nonempty video up to 150MB.");
    const metadata = await readMetadata(uri, blob.size);
    if (!metadata) throw new Error("DVNT couldn’t read this video. Try exporting it as an MP4.");
    if (!isWithinVideoLimit(metadata.duration)) throw new Error("Post videos can be up to 60 seconds.");
    const media = { durationSec: metadata.duration, width: metadata.width, height: metadata.height, originalSize: blob.size };
    if (blob.size <= sizeLimitForKind("post-video")) {
      progress(100);
      return { ...media, success: true, outputPath: uri, compressedSize: blob.size, compressionRatio: 0, reencoded: false };
    }
    const { prepareBrowserVideoFile } = await import("./media/prepare-upload-video.web.ts");
    const reported = isGenericMime(sourceMime) ? blob.type : sourceMime!;
    const name = /\.mov(?:[?#]|$)/i.test(uri) ? "post.mov" : "post.mp4";
    const mime = browserFileMime(new File([], name, { type: reported }));
    const prepared = await prepareBrowserVideoFile(new File([blob],
      mime === "video/quicktime" || mime === "video/mov" ? "post.mov" : "post.mp4", { type: mime }),
      "post-video", { onProgress: value => progress(Math.min(99, value)) });
    progress(100);
    const url = URL.createObjectURL(prepared);
    uploadCopies.add(url);
    return { ...media, success: true, outputPath: url, compressedSize: prepared.size,
      compressionRatio: Math.round((1 - prepared.size / blob.size) * 100), reencoded: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Couldn’t prepare this video. Try a smaller MP4." };
  }
}

export async function cleanupCompressedVideo(uri: string): Promise<void> {
  // Draft URLs are owned by the composer/publish queue, not by this encoder.
  if (uploadCopies.delete(uri)) URL.revokeObjectURL(uri);
}
export function shouldCompress(_metadata: VideoMetadata): boolean { return false; }
export function estimateCompressedSize(metadata: VideoMetadata): number { return metadata.fileSize; }
