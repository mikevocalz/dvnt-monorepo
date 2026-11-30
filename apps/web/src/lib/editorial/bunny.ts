import { randomUUID } from "node:crypto";

export interface BunnyStorageConfig {
  host: string;
  zone: string;
  accessKey: string;
  pullZoneBaseUrl: string;
}

export interface UploadedMedia {
  key: string;
  url: string;
  bytes: number;
}

export interface MediaUploader {
  upload(input: { key: string; bytes: Buffer; contentType: string }): Promise<UploadedMedia>;
}

// Canonical editorial media key, matching the post-image convention used by
// the media-upload edge function: post-image/<user>/<yyyy>/<mm>/<uuid>.webp
export function editorialMediaKey(userId: number | string, now: Date = new Date(), uuid: string = randomUUID()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `post-image/${userId}/${year}/${month}/${uuid}.webp`;
}

// Never throws with secret material in the message, and never logs the key.
export function bunnyConfigFromEnv(env: Readonly<Record<string, string | undefined>>): BunnyStorageConfig | undefined {
  const zone = env.BUNNY_STORAGE_ZONE;
  const accessKey = env.BUNNY_ACCESS_KEY;
  const pullZoneBaseUrl = env.BUNNY_PULLZONE_BASE_URL;
  if (!zone || !accessKey || !pullZoneBaseUrl) return undefined;
  return {
    host: env.BUNNY_STORAGE_HOST || "storage.bunnycdn.com",
    zone,
    accessKey,
    pullZoneBaseUrl: pullZoneBaseUrl.replace(/\/+$/, ""),
  };
}

type FetchLike = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body: Buffer;
  signal?: AbortSignal;
}) => Promise<{ status: number; text(): Promise<string> }>;

export function createBunnyUploader(config: BunnyStorageConfig, fetchImpl?: FetchLike): MediaUploader {
  const fetcher: FetchLike = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  return {
    async upload({ key, bytes, contentType }) {
      const uploadUrl = `https://${config.host}/${config.zone}/${key}`;
      let lastError = "upload failed";
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetcher(uploadUrl, {
            method: "PUT",
            headers: {
              AccessKey: config.accessKey,
              "Content-Type": contentType,
              "Content-Length": String(bytes.byteLength),
            },
            body: bytes,
            signal: AbortSignal.timeout(30_000),
          });
          if (response.status === 200 || response.status === 201) {
            return { key, url: `${config.pullZoneBaseUrl}/${key}`, bytes: bytes.byteLength };
          }
          if (response.status >= 400 && response.status < 500) {
            throw new Error(`Bunny rejected upload with status ${response.status}`);
          }
          lastError = `Bunny returned status ${response.status}`;
        } catch (error) {
          lastError = error instanceof Error ? error.message : "upload failed";
          if (lastError.includes("rejected")) throw error instanceof Error ? error : new Error(lastError);
        }
      }
      throw new Error(`Bunny upload failed after retries: ${lastError}`);
    },
  };
}
