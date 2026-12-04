import { mkdir, readFile, rename, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { editorialAccounts, type AccountHandle } from "@dvnt/editorial/accounts";
import type { EditorialContentRow } from "./server-supabase.ts";
import {
  artworkTargetForFormat,
  buildEditorialArtworkPrompt,
  convertArtworkToWebp,
  createOpenAiEditorialImageService,
  promptHash,
  artworkBytesToSvgDataUri,
  type EditorialAiImageService,
} from "./image-generation.ts";
import type { TemplateFormat } from "../../components/editorial/templates/index.ts";
import type { ZodiacSign } from "./cosmic-signs.ts";

export interface CosmicPreviewArtwork {
  dataUri: string;
  width: number;
  height: number;
  provider: string;
  model: string;
  promptHash: string;
  costUsd: number | null;
  cachePath: string;
}

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(moduleDir, "../../..");
const cacheDir = path.join(webRoot, ".cache", "editorial-artwork");
const usageLogPath = path.join(cacheDir, "usage.jsonl");
const MAX_PARALLEL_GENERATIONS = 2;

let activeGenerations = 0;
const generationWaiters: Array<() => void> = [];

async function acquireGenerationSlot(): Promise<void> {
  if (activeGenerations < MAX_PARALLEL_GENERATIONS) {
    activeGenerations += 1;
    return;
  }
  await new Promise<void>((resolve) => generationWaiters.push(resolve));
  activeGenerations += 1;
}

function releaseGenerationSlot(): void {
  activeGenerations = Math.max(0, activeGenerations - 1);
  const next = generationWaiters.shift();
  if (next) next();
}

function fixtureContent(handle: AccountHandle, sign?: ZodiacSign): EditorialContentRow {
  return {
    id: `editorial-preview-${handle.replace("@", "")}-${sign ?? "default"}`,
    account_id: "cosmic-preview",
    editorial_date: "2026-12-01",
    sign: sign ?? null,
    kind: "daily horoscope",
    title: null,
    body: "",
    summary: null,
    status: "review",
    source_policy: "fixture",
    approval_required: true,
    publish_at: null,
    render_state: "pending",
    metadata: { previewOnly: true },
  };
}

function cacheFileFor(promptDigest: string): string {
  return path.join(cacheDir, `${promptDigest}.webp`);
}

async function readCachedArtwork(pathname: string): Promise<Buffer | undefined> {
  try {
    const bytes = await readFile(pathname);
    return bytes.byteLength > 0 ? bytes : undefined;
  } catch {
    return undefined;
  }
}

async function writeCachedArtwork(pathname: string, bytes: Buffer): Promise<void> {
  await mkdir(cacheDir, { recursive: true });
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, pathname);
}

async function appendUsageRecord(record: Record<string, unknown>): Promise<void> {
  await mkdir(cacheDir, { recursive: true });
  await appendFile(usageLogPath, `${JSON.stringify(record)}\n`, "utf8");
}

export async function generateEditorialPreviewArtwork(input: {
  handle: AccountHandle;
  sign?: ZodiacSign;
  format: TemplateFormat;
  headline: string;
  summary: string;
  kicker: string;
  dateLabel: string;
  env?: Readonly<Record<string, string | undefined>>;
  service?: EditorialAiImageService;
  convertToWebp?: (bytes: Buffer) => Promise<Buffer>;
}): Promise<CosmicPreviewArtwork | undefined> {
  const env = input.env ?? process.env;
  const service = input.service ?? createOpenAiEditorialImageService({ env });
  if (!service.configured) return undefined;

  const account = editorialAccounts.find((candidate) => candidate.handle === input.handle);
  if (!account) throw new Error(`editorial account config missing for ${input.handle}`);

  const target = artworkTargetForFormat(input.format, service.model);
  const prompt = buildEditorialArtworkPrompt({
    account,
    content: fixtureContent(input.handle, input.sign),
    format: input.format,
    headline: input.headline,
    summary: input.summary,
    kicker: input.kicker,
    dateLabel: input.dateLabel,
  });
  const promptDigest = promptHash(prompt);
  const cachePath = cacheFileFor(promptDigest);
  const convert = input.convertToWebp ?? convertArtworkToWebp;

  const cached = await readCachedArtwork(cachePath);
  if (cached) {
    return {
      dataUri: await artworkBytesToSvgDataUri(cached),
      width: target.width,
      height: target.height,
      provider: service.provider,
      model: service.model,
      promptHash: promptDigest,
      costUsd: null,
      cachePath,
    };
  }

  await acquireGenerationSlot();
  try {
    const generated = await service.generate({
      prompt,
      format: input.format,
      size: target.size,
      quality: service.quality,
      promptHash: promptDigest,
      contentHash: promptDigest,
    });
    const webp = await convert(generated.bytes);
    await writeCachedArtwork(cachePath, webp);
    await appendUsageRecord({
      at: new Date().toISOString(),
      previewOnly: true,
      handle: input.handle,
      sign: input.sign ?? null,
      format: input.format,
      provider: generated.provider,
      model: generated.model,
      operation: "image_generate",
      size: generated.size,
      quality: generated.quality,
      requestId: generated.requestId ?? null,
      usage: generated.usage,
      costUsd: generated.costUsd,
      promptHash: promptDigest,
    }).catch(() => undefined);

    return {
      dataUri: await artworkBytesToSvgDataUri(webp),
      width: target.width,
      height: target.height,
      provider: generated.provider,
      model: generated.model,
      promptHash: promptDigest,
      costUsd: generated.costUsd,
      cachePath,
    };
  } finally {
    releaseGenerationSlot();
  }
}

export async function generateCosmicPreviewArtwork(input: Omit<Parameters<typeof generateEditorialPreviewArtwork>[0], "handle"> & { sign: ZodiacSign }) {
  return generateEditorialPreviewArtwork({ ...input, handle: "@dvntcosmic" });
}
