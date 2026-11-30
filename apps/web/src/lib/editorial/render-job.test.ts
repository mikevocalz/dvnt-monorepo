import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { executeRenderJob } from "./render-job.ts";
import { extractTemplateFields } from "./render-job.ts";
import { createFakeStore, makeJobRow, makeAccountRow, makeContentRow } from "./test-fakes.ts";
import { loadEditorialFonts } from "./fonts.ts";
import type { MediaUploader } from "./bunny.ts";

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
    accounts: [makeAccountRow()],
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
