import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { executeRenderJob } from "./render-job.ts";
import { extractTemplateFields } from "./render-job.ts";
import { createFakeStore, makeJobRow, makeAccountRow, makeContentRow } from "./test-fakes.ts";
import { loadEditorialFonts } from "./fonts.ts";
import type { MediaUploader } from "./bunny.ts";
import type { EditorialAiImageService, EditorialArtworkGenerationRequest } from "./image-generation.ts";

const fontDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "fonts");

function fakeUploader(): { uploader: MediaUploader; uploads: { key: string; bytes: number; contentType: string }[] } {
  const uploads: { key: string; bytes: number; contentType: string }[] = [];
  return {
    uploads,
    uploader: {
      async upload(input) {
        uploads.push({ key: input.key, bytes: input.bytes.byteLength, contentType: input.contentType });
        return { key: input.key, url: `https://cdn.example.com/${input.key}`, bytes: input.bytes.byteLength };
      },
    },
  };
}

async function makeDeps(store: ReturnType<typeof createFakeStore>["store"]) {
  const fonts = await loadEditorialFonts(fontDir);
  const { uploader, uploads } = fakeUploader();
  return {
    deps: {
      store,
      uploader,
      fonts,
      now: new Date(Date.UTC(2026, 10, 29, 12, 0, 0)),
      convertSvg: async (svg: string) => Buffer.from(svg, "utf8"),
    },
    uploads,
  };
}

const VALID_WEBP_BASE64 = "UklGRiwAAABXRUJQVlA4ICAAAABQAQCdASoIAAoAAUAmJYwABAAAAP77/yn90n6n8oAAAA==";

function fakeAiImageService(): {
  service: EditorialAiImageService;
  generations: EditorialArtworkGenerationRequest[];
  downloads: string[];
} {
  const generations: EditorialArtworkGenerationRequest[] = [];
  const downloads: string[] = [];
  const validWebp = Buffer.from(VALID_WEBP_BASE64, "base64");
  return {
    generations,
    downloads,
    service: {
      provider: "openai",
      model: "gpt-image-2.5-flare",
      quality: "high",
      configured: true,
      async generate(request) {
        generations.push(request);
        return {
          bytes: validWebp,
          mediaType: "image/webp",
          provider: "openai",
          model: "gpt-image-2.5-flare",
          size: request.size,
          quality: request.quality,
          requestId: `req-${generations.length}`,
          usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18 },
          costUsd: null,
        };
      },
      async download(url) {
        downloads.push(url);
        return validWebp;
      },
    },
  };
}

async function makeAiDeps(store: ReturnType<typeof createFakeStore>["store"]) {
  const base = await makeDeps(store);
  const fake = fakeAiImageService();
  return {
    ...base,
    ...fake,
    deps: {
      ...base.deps,
      env: { EDITORIAL_AI_IMAGES_ENABLED: "true" },
      aiImageService: fake.service,
      convertArtwork: async (bytes: Buffer) => bytes,
    },
  };
}


test("extractTemplateFields carries production horoscope details and sign visual tokens", () => {
  const account = makeAccountRow({ handle: "@dvntcosmic" });
  const content = makeContentRow({
    sign: "aries",
    kind: "horoscope",
    metadata: {
      horoscope: {
        sign: "aries",
        todaysEnergy: "Directed spark",
        luckyColour: "Ember red",
        luckyNumber: 1,
        mostCompatibleSign: "leo",
      },
    },
  });
  const fields = extractTemplateFields(content, account);
  assert.equal(fields.horoscope?.signLabel, "Aries");
  assert.equal(fields.horoscope?.element, "fire");
  assert.equal(fields.horoscope?.modality, "cardinal");
  assert.equal(fields.horoscope?.energy, "Directed spark");
  assert.equal(fields.horoscope?.luckyColour, "Ember red");
  assert.equal(fields.horoscope?.luckyNumber, 1);
  assert.equal(fields.horoscope?.compatibleSign, "Leo");
  assert.equal(fields.horoscope?.visualAccent, "#FF6B4A");
  assert.equal(fields.horoscope?.visualSecondary, "#B79CFF");
});

test("rejects an unknown job", async () => {
  const { store } = createFakeStore();
  const fonts = await loadEditorialFonts(fontDir);
  const result = await executeRenderJob(
    { store, uploader: fakeUploader().uploader, fonts, convertSvg: async () => Buffer.from("x") },
    { jobId: "missing", idempotencyKey: "12345678" },
  );
  assert.equal(result.status, 404);
  assert.equal(result.body.error, "job_not_found");
});

test("rejects an idempotency key mismatch with 409", async () => {
  const { store } = createFakeStore({ jobs: [makeJobRow()] });
  const fonts = await loadEditorialFonts(fontDir);
  const result = await executeRenderJob(
    { store, uploader: fakeUploader().uploader, fonts, convertSvg: async () => Buffer.from("x") },
    { jobId: "job-1", idempotencyKey: "wrong-key-999" },
  );
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "idempotency_mismatch");
});

test("global emergency stop blocks render execution before upload", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow()],
    contents: [makeContentRow()],
    systemSettings: {
      singleton_key: "global",
      emergency_stop: true,
      production_publishing_enabled: false,
      paid_generation_enabled: true,
    },
  });
  const { deps, uploads } = await makeDeps(store);
  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(result.status, 423);
  assert.equal(result.body.error, "emergency_stop");
  assert.equal(uploads.length, 0);
  assert.equal(state.mediaAssets.length, 0);
  assert.equal(state.systemSettingsReads, 1);
  assert.equal(state.completedJobs.at(-1)?.outcome, "cancelled");
});

test("per-account emergency stop blocks render execution before upload", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow({ metadata: { emergency_stop: true } })],
    contents: [makeContentRow()],
  });
  const { deps, uploads } = await makeDeps(store);
  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(result.status, 423);
  assert.equal(result.body.error, "emergency_stop");
  assert.equal(uploads.length, 0);
  assert.equal(state.mediaAssets.length, 0);
  assert.equal(state.completedJobs.at(-1)?.outcome, "cancelled");
});

test("renders one content unit, uploads canonical keys and propagates input alt text", async () => {
  const altText = "A purple cosmic card with a gold crescent for the aries horoscope";
  const content = makeContentRow({
    kind: "news",
    metadata: {
      record: {
        post: {
          headline: "Aries, the sky is flirting",
          summary: "A short original reading.",
          altText,
          category: "daily horoscope",
        },
      },
    },
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow({ handle: "@dvntwire" })],
    contents: [content],
  });
  const { deps, uploads } = await makeDeps(store);
  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });

  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.altText, altText, "alt text must come from the content input");

  const assets = result.body.assets as { format: string; altText: string; key: string; width: number; height: number; licence: string; reuse_allowed: boolean }[];
  assert.equal(assets.length, 2, "exactly one feed and one story asset");
  assert.deepEqual(assets.map((asset) => asset.format).sort(), ["feed", "story"]);
  for (const asset of assets) {
    assert.equal(asset.altText, altText, "alt text propagated to every asset");
    assert.equal(asset.reuse_allowed, true);
    assert.ok(asset.licence.length > 0);
  }
  const feed = assets.find((asset) => asset.format === "feed");
  const story = assets.find((asset) => asset.format === "story");
  assert.equal(feed?.width, 1080);
  assert.equal(feed?.height, 1350);
  assert.equal(story?.width, 1080);
  assert.equal(story?.height, 1920);

  assert.equal(uploads.length, 2);
  for (const upload of uploads) {
    assert.equal(upload.contentType, "image/webp");
    assert.match(upload.key, /^post-image\/4242\/2026\/11\/[0-9a-f-]+\.webp$/, "canonical Bunny key shape");
  }

  assert.equal(state.mediaAssets.length, 2);
  for (const row of state.mediaAssets) {
    const rights = row.rights as { altText?: string; licence?: string; reuse_allowed?: boolean };
    assert.equal(rights.altText, altText, "alt text persisted on the media asset row");
    assert.equal(typeof row.licence, "string");
    assert.ok(String(row.licence).length > 0);
    assert.equal(row.reuse_allowed, true);
    assert.equal(rights.licence, row.licence);
    assert.equal(rights.reuse_allowed, true);
  }
  assert.equal(state.updatedContents.length, 1);
  assert.equal(state.updatedContents[0].patch.render_state, "rendered");
  assert.equal(state.updatedContents[0].patch.reuse_allowed, true);
  assert.equal(state.updatedContents[0].patch.licence, state.mediaAssets[0].licence);
  assert.deepEqual(state.completedJobs, [{ jobId: "job-1", outcome: "succeeded", error: undefined }]);
});

test("render accepts only the exact render job type", async () => {
  const { store, state } = createFakeStore({ jobs: [makeJobRow({ job_type: " Render " })] });
  const result = await executeRenderJob(
    { store, uploader: fakeUploader().uploader, fonts: [], convertSvg: async () => Buffer.from("x") },
    { jobId: "job-1", idempotencyKey: "idem-key-123456" },
  );
  assert.equal(result.status, 422);
  assert.equal(result.body.error, "unsupported_job_type");
  assert.equal(state.mediaAssets.length, 0);
});

test("render rejects content owned by another account", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow()],
    contents: [makeContentRow({ account_id: "different-account" })],
  });
  const { deps, uploads } = await makeDeps(store);
  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "content_account_mismatch");
  assert.equal(uploads.length, 0);
  assert.equal(state.mediaAssets.length, 0);
});

test("fallback alt text is deterministic and branded when input has none", () => {
  const content = makeContentRow({ metadata: {}, title: null });
  const fields = extractTemplateFields(content, makeAccountRow());
  assert.ok(fields.altText.includes("DVNT Cosmic"));
  assert.ok(fields.altText.includes("2026-11-29"));
  const again = extractTemplateFields(content, makeAccountRow());
  assert.equal(fields.altText, again.altText);
});

test("AI image generation does not run unless env, account, content or job, and paid-generation gates are all on", async () => {
  const cases = [
    {
      name: "env off",
      env: { EDITORIAL_AI_IMAGES_ENABLED: "false" },
      account: makeAccountRow({ config: { ai_images_enabled: true } }),
      content: makeContentRow({ metadata: { aiImageOptIn: true } }),
      job: makeJobRow(),
      paidGenerationEnabled: true,
    },
    {
      name: "account off",
      env: { EDITORIAL_AI_IMAGES_ENABLED: "true" },
      account: makeAccountRow(),
      content: makeContentRow({ metadata: { aiImageOptIn: true } }),
      job: makeJobRow(),
      paidGenerationEnabled: true,
    },
    {
      name: "content and job opt-in off",
      env: { EDITORIAL_AI_IMAGES_ENABLED: "true" },
      account: makeAccountRow({ config: { ai_images_enabled: true } }),
      content: makeContentRow(),
      job: makeJobRow(),
      paidGenerationEnabled: true,
    },
    {
      name: "paid generation off",
      env: { EDITORIAL_AI_IMAGES_ENABLED: "true" },
      account: makeAccountRow({ config: { ai_images_enabled: true } }),
      content: makeContentRow({ metadata: { aiImageOptIn: true } }),
      job: makeJobRow(),
      paidGenerationEnabled: false,
    },
  ];

  for (const testCase of cases) {
    const { store, state } = createFakeStore({
      jobs: [testCase.job],
      accounts: [testCase.account],
      contents: [testCase.content],
      systemSettings: {
        singleton_key: "global",
        emergency_stop: false,
        production_publishing_enabled: false,
        paid_generation_enabled: testCase.paidGenerationEnabled,
      },
    });
    const { deps, generations } = await makeAiDeps(store);
    deps.env = testCase.env;
    const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
    assert.equal(result.status, 200, testCase.name);
    assert.equal(generations.length, 0, testCase.name);
    assert.equal(state.aiUsage.length, 0, testCase.name);
    assert.equal(state.mediaAssets.filter((row) => row.kind === "reference").length, 0, testCase.name);
  }
});


test("horoscope content generates and publishes only the feed asset", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow({ config: { ai_images_enabled: true } })],
    contents: [makeContentRow({ sign: "aries", metadata: { aiImageOptIn: true } })],
  });
  const { deps, generations, uploads } = await makeAiDeps(store);

  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(result.status, 200);
  assert.equal(generations.length, 1);
  assert.equal(generations[0].format, "feed");
  assert.equal(generations[0].size, "1088x1360");

  const assets = result.body.assets as { format: string }[];
  assert.deepEqual(assets.map((asset) => asset.format), ["feed"]);
  assert.equal(uploads.length, 2, "one reference artwork upload and one final feed render upload");
  assert.equal(state.mediaAssets.filter((row) => row.kind === "reference").length, 1);
  assert.equal(state.mediaAssets.filter((row) => row.kind === "render").length, 1);
  assert.equal(state.aiUsage.length, 1);
});

test("explicit opt-in generates format artwork as approved reference assets and links rendered cards", async () => {
  const content = makeContentRow({
    kind: "news",
    metadata: {
      aiImageOptIn: true,
      record: {
        post: {
          headline: "Aries, the sky is flirting",
          summary: "A short original reading.",
          altText: "Abstract violet celestial artwork for Aries",
          category: "daily horoscope",
        },
      },
    },
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow({ handle: "@dvntwire", config: { ai_images_enabled: true } })],
    contents: [content],
  });
  const { deps, generations, uploads } = await makeAiDeps(store);
  const renderedSvgs: string[] = [];
  deps.convertSvg = async (svg: string) => {
    renderedSvgs.push(svg);
    return Buffer.from(svg, "utf8");
  };

  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(result.status, 200);
  assert.equal(generations.length, 2);
  assert.deepEqual(generations.map((request) => request.format), ["feed", "story"]);
  assert.deepEqual(generations.map((request) => request.size), ["1088x1360", "1088x1920"]);
  for (const request of generations) {
    assert.match(request.prompt, /no typography/);
    assert.equal(request.promptHash.length, 64);
    assert.equal(request.contentHash.length, 64);
  }

  assert.equal(uploads.length, 4, "two reference artwork uploads and two final render uploads");
  const referenceRows = state.mediaAssets.filter((row) => row.kind === "reference");
  const renderRows = state.mediaAssets.filter((row) => row.kind === "render");
  assert.equal(referenceRows.length, 2);
  assert.equal(renderRows.length, 2);

  for (const row of referenceRows) {
    assert.equal(row.status, "approved");
    assert.equal(row.reuse_allowed, true);
    assert.match(String(row.licence), /reference layer only/);
    assert.match(String(row.attribution), /AI-generated artwork/);
    assert.equal(row.mime_type, "image/webp");
    const rights = row.rights as Record<string, unknown>;
    assert.equal(rights.aiGenerated, true);
    assert.equal(rights.directlyPublishable, false);
    assert.equal(rights.notACarouselItem, true);
    assert.equal(rights.operation, "image_generate");
    assert.equal(typeof rights.promptHash, "string");
    assert.equal((rights.optInProvenance as Record<string, unknown>).optIn, "content.metadata.aiImageOptIn");
  }
  assert.deepEqual(referenceRows.map((row) => [row.width, row.height]), [[1088, 1360], [1088, 1920]]);

  assert.equal(state.aiUsage.length, 2);
  for (const usage of state.aiUsage) {
    assert.equal(usage.operation, "image_generate");
    assert.equal(usage.provider, "openai");
    assert.equal(usage.model, "gpt-image-2.5-flare");
    assert.equal(usage.prompt_tokens, 11);
    assert.equal(usage.completion_tokens, 7);
    assert.equal(usage.total_tokens, 18);
    assert.equal(usage.cost_usd, null);
    assert.match(String(usage.request_id), /^req-/);
    const metadata = usage.metadata as Record<string, unknown>;
    assert.equal(typeof metadata.promptHash, "string");
    assert.equal(metadata.quality, "high");
    assert.equal(metadata.customSize, true);
  }

  assert.equal(renderedSvgs.length, 2);
  for (const svg of renderedSvgs) {
    assert.match(svg, /data:image\/jpeg;base64,/);
  }

  for (const row of renderRows) {
    const rights = row.rights as Record<string, unknown>;
    assert.equal(rights.containsAiGeneratedArtwork, true);
    const linkage = rights.aiArtwork as Record<string, unknown>;
    assert.ok(["asset-1", "asset-2"].includes(String(linkage.assetId)), "linkage points at one of the two reference assets");
    assert.equal(linkage.referenceOnly, true);
  }

  const finalMetadata = state.updatedContents.at(-1)?.patch.metadata as Record<string, unknown>;
  const renderedAssets = finalMetadata.renderedAssets as Record<string, unknown>[];
  assert.equal(renderedAssets.length, 2);
  for (const asset of renderedAssets) {
    assert.equal(asset.containsAiGeneratedArtwork, true);
    assert.equal(typeof asset.sourceArtworkAssetId, "string");
  }
});

test("job payload opt-in enables generation when content row opt-in is absent", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ payload: { ai: { images: { optIn: true } } } })],
    accounts: [makeAccountRow({ handle: "@dvntwire", metadata: { ai: { images: { enabled: true } } } })],
    contents: [makeContentRow({ kind: "news" })],
  });
  const { deps, generations } = await makeAiDeps(store);
  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(result.status, 200);
  assert.equal(generations.length, 2);
  assert.equal(state.aiUsage.length, 2);
});

test("retry reuses prompt-hash-matched reference artwork instead of generating duplicate paid images", async () => {
  const content = makeContentRow({ kind: "news", metadata: { aiImageOptIn: true } });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow({ handle: "@dvntwire", config: { ai_images_enabled: true } })],
    contents: [content],
  });
  const { deps, generations, downloads } = await makeAiDeps(store);

  const first = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(first.status, 200);
  assert.equal(generations.length, 2);
  assert.equal(state.mediaAssets.filter((row) => row.kind === "reference").length, 2);

  const second = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(second.status, 200);
  assert.equal(generations.length, 2, "no duplicate paid image generation on retry");
  assert.equal(downloads.length, 2, "existing Bunny artwork is fetched for Satori data URI rendering");
  assert.equal(state.mediaAssets.filter((row) => row.kind === "reference").length, 2, "no duplicate reference assets");
  assert.equal(state.aiUsage.length, 2, "reuse does not create new paid generation usage rows");
});

test("an already succeeded render job returns before any image generation gate work", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ status: "succeeded" })],
    accounts: [makeAccountRow({ config: { ai_images_enabled: true } })],
    contents: [makeContentRow({ metadata: { aiImageOptIn: true } })],
  });
  const { deps, generations } = await makeAiDeps(store);
  const result = await executeRenderJob(deps, { jobId: "job-1", idempotencyKey: "idem-key-123456" });
  assert.equal(result.status, 200);
  assert.equal(result.body.alreadyRendered, true);
  assert.equal(generations.length, 0);
  assert.equal(state.mediaAssets.length, 0);
});
