import { prepareBrowserVideoFile, type UploadVideoPreparationOptions } from "./prepare-upload-video.web.ts";

/** Event flyers keep their own budget; event moments keep their shorter limit. */
export function prepareEventVideoFile(file: File, { kind = "event-video", ...options }: UploadVideoPreparationOptions & {
  kind?: "event-video" | "event-moment-video";
} = {}): Promise<File> {
  return prepareBrowserVideoFile(file, kind, options);
}
