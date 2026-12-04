import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildRenderJobRow, buildRenderJobInsert, enqueueRenderContinuation, buildPublishJobRow, horoscopeSlotForSign, renderJobIdempotencyKey, publishJobIdempotencyKey } from "./job-chaining.ts";
import { executeWorkerJob } from "./worker-pipeline.ts";
import { executeRenderJob } from "./render-job.ts";
import { createFakeStore, makeJobRow, makeAccountRow, makeContentRow } from "./test-fakes.ts";
import { loadEditorialFonts } from "./fonts.ts";
import type { MediaUploader } from "./bunny.ts";
import { zodiacSignSchema } from "@dvnt/editorial/schemas";
import type { HoroscopeBatchOutput } from "@dvnt/editorial/schemas";
import type { EditorialSourceItemRow } from "./server-supabase.ts";

const fontDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "fonts");
const NOW = new Date(Date.UTC(2026, 10, 29, 17, 0, 0)); // 12:00 America/New_York on 2026-11-29

test("render job rows are deterministic, due immediately and fresh for three hours", () => {
  const row = buildRenderJobRow({ accountId: "acct-1", contentId: "content-1", now: NOW });
  assert.equal(row.account_id, "acct-1");
  assert.equal(row.content_id, "content-1");
  assert.equal(row.job_type, "render");
  assert.equal(row.status, "pending");
  assert.equal(row.run_at, NOW.toISOString());
  assert.equal(row.publish_at, NOW.toISOString());
  assert.equal(row.fresh_until, new Date(NOW.getTime() + 3 * 3_600_000).toISOString());
  assert.equal(row.idempotency_key, "render_content-1");
  assert.deepEqual(row.payload, { contentId: "content-1" });
  const again = buildRenderJobRow({ accountId: "acct-1", contentId: "content-1", now: NOW });
  assert.equal(again.idempotency_key, row.idempotency_key, "idempotency key is deterministic");
  assert.match(String(row.idempotency_key), /^[a-zA-Z0-9_-]{8,120}$/, "key satisfies the editorial_jobs safe-character contract");
});

test("studio render continuation insert is deterministic and conflict-idempotent", () => {
  const first = buildRenderJobInsert({ accountId: "acct-1", contentId: "content-1", now: NOW });
  const second = buildRenderJobInsert({ accountId: "acct-1", contentId: "content-1", now: new Date(NOW.getTime() + 60_000) });
  assert.equal(first.row.idempotency_key, "render_content-1");
  assert.equal(second.row.idempotency_key, first.row.idempotency_key, "repeated approval converges on the same render key");
  assert.match(first.text, /on conflict \(idempotency_key\) do nothing/i);
  assert.equal(first.values[7], first.row.idempotency_key);
  assert.equal(JSON.parse(String(first.values[8])).contentId, "content-1");
});

test("repeated approval continuation inserts converge on one render row", async () => {
  const existingKeys = new Set<string>();
  const insertedRows: unknown[][] = [];
  const client = {
    async query(_text: string, values: readonly unknown[]) {
      const key = String(values[7]);
      if (existingKeys.has(key)) return { rowCount: 0 };
      existingKeys.add(key);
      insertedRows.push([...values]);
      return { rowCount: 1 };
    },
  };
  const first = await enqueueRenderContinuation(client, { accountId: "acct-1", contentId: "content-1", now: NOW });
  const second = await enqueueRenderContinuation(client, {
    accountId: "acct-1",
    contentId: "content-1",
    now: new Date(NOW.getTime() + 60_000),
  });
  assert.equal(first.inserted, true);
  assert.equal(second.inserted, false);
  assert.equal(second.idempotencyKey, first.idempotencyKey);
  assert.equal(existingKeys.size, 1, "the database unique key absorbs the repeated approval");
  assert.equal(insertedRows.length, 1, "exactly one render continuation row exists");
});

test("render job rows carry horoscope sign and target publish slot when given", () => {
  const target = new Date("2026-11-29T12:00:00.000Z");
  const row = buildRenderJobRow({ accountId: "acct-1", contentId: "content-1", now: NOW, sign: "aries", targetPublishAt: target });
  const payload = row.payload as { sign?: string; targetPublishAt?: string };
  assert.equal(payload.sign, "aries");
  assert.equal(payload.targetPublishAt, target.toISOString());
});

test("publish job rows use the content schedule and a deterministic key", () => {
  const publishAt = new Date("2026-11-29T12:00:00.000Z");
  const row = buildPublishJobRow({ accountId: "acct-1", contentId: "content-1", publishAt });
  assert.equal(row.job_type, "publish");
  assert.equal(row.publish_at, publishAt.toISOString());
  assert.equal(row.run_at, publishAt.toISOString());
  assert.equal(row.fresh_until, new Date(publishAt.getTime() + 3 * 3_600_000).toISOString());
  assert.equal(row.idempotency_key, "publish_content-1");
  assert.equal(renderJobIdempotencyKey("content-1"), "render_content-1");
  assert.equal(publishJobIdempotencyKey("content-1"), "publish_content-1");
});

test("horoscope slots run aries 05:00 through pisces 13:15 Eastern in forty-five-minute steps", () => {
  // 2026-11-29 is after the November daylight-saving transition, so Eastern is UTC-5.
  const editorialDate = "2026-11-29";
  const signs = zodiacSignSchema.options;
  assert.equal(signs.length, 12);
  const slots = signs.map((sign) => {
    const slot = horoscopeSlotForSign("acct-1", editorialDate, sign);
    assert.ok(slot, `slot exists for ${sign}`);
    return slot;
  });
  assert.equal(slots[0]!.publishAt.toISOString(), "2026-11-29T10:00:00.000Z", "aries publishes 05:00 Eastern");
  assert.equal(slots[11]!.publishAt.toISOString(), "2026-11-29T18:15:00.000Z", "pisces publishes 13:15 Eastern");
  for (let index = 1; index < slots.length; index += 1) {
    const gap = slots[index]!.publishAt.getTime() - slots[index - 1]!.publishAt.getTime();
    assert.equal(gap, 45 * 60_000, `exactly forty-five minutes between ${signs[index - 1]} and ${signs[index]}`);
    assert.equal(slots[index]!.sequence, index);
  }
});

test("horoscope slots respect daylight-saving time rather than a fixed offset", () => {
  // 2026-07-01 is inside daylight-saving time, so Eastern is UTC-4.
  const aries = horoscopeSlotForSign("acct-1", "2026-07-01", "aries");
  assert.equal(aries?.publishAt.toISOString(), "2026-07-01T09:00:00.000Z", "05:00 EDT is 09:00 UTC");
});

function horoscopeFixture(): HoroscopeBatchOutput {
  const signs = zodiacSignSchema.options.map((sign, index) => ({
    sign,
    headline: `${sign} headline ${index}`,
    dailyReading: `Reading for ${sign} on this day with precise sky detail.`,
    love: `Love note for ${sign}.`,
    careerAndMoney: `Career note for ${sign}.`,
    todaysEnergy: `Energy for ${sign}.`,
    luckyColour: "violet",
    luckyNumber: (index % 90) + 1,
    mostCompatibleSign: sign,
    closingLine: `Closing line for ${sign}.`,
    disclosure: "Astrology for entertainment. AI-assisted editorial.",
  }));
  return { editorialDate: "2026-11-29", signs } as HoroscopeBatchOutput;
}

function fakeGenerate(output: unknown) {
  return async () => ({
    output,
    text: "text",
    finishReason: "stop",
    usage: {
      provider: "gateway",
      model: "test-model",
      inputTokens: 100,
      outputTokens: 200,
      totalTokens: 300,
      estimatedCostUsd: null,
      costStatus: "unpriced" as const,
      recordedAt: new Date().toISOString(),
    },
    warnings: [],
  });
}

const baseInput = { jobId: "job-1", idempotencyKey: "idem-key-123456" };

function verifiedSourceItem(): EditorialSourceItemRow {
  const licence = {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
    commercialUse: true,
    requiresAttribution: true,
    shareAlike: false,
    publicDomain: false,
  };
  const url = "https://example.com/sky-tonight";
  return {
    id: "src-row-1",
    source_id: "source-1",
    url,
    title: "The moon moves into aries",
    author: null,
    publisher: "Example Sky Journal",
    published_at: new Date(NOW.getTime() - 2 * 3_600_000).toISOString(),
    fetched_at: NOW.toISOString(),
    summary: "The moon changes signs tonight.",
    raw: {},
    rights: {
      licence,
      attribution: {
        text: "Example Sky Journal, CC BY 4.0",
        sourceName: "Example Sky Journal",
        sourceUrl: url,
        licence,
      },
      reuseAllowed: true,
      termsUrl: "https://example.com/terms",
      termsCheckedAt: "2026-11-01",
      independent: true,
    },
    status: "verified",
  };
}

test("approved horoscope generation sets per-sign publish slots and enqueues twelve render jobs", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      job_type: "horoscope_generate",
      content_id: null,
      payload: { editorialDate: "2026-11-29" },
    })],
    accounts: [makeAccountRow()],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "test-key" }, generateStructured: fakeGenerate(horoscopeFixture()) as never, now: NOW },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedContents.length, 12, "one content row per sign");
  assert.equal(state.insertedJobs.length, 12, "one render job per sign");

  const renderJobsBySign = new Map(state.insertedJobs.map((job) => [(job.payload as { sign?: string }).sign, job]));
  for (const [index, sign] of zodiacSignSchema.options.entries()) {
    const content = state.insertedContents.find((row) => row.sign === sign);
    assert.ok(content, `content row exists for ${sign}`);
    const expectedSlot = new Date(Date.UTC(2026, 10, 29, 10, 0, 0) + index * 45 * 60_000).toISOString();
    assert.equal(content.publish_at, expectedSlot, `${sign} publish_at is the correct Eastern slot`);

    const renderJob = renderJobsBySign.get(sign);
    assert.ok(renderJob, `render job exists for ${sign}`);
    assert.equal(renderJob.job_type, "render");
    assert.equal(renderJob.run_at, NOW.toISOString(), "render is due immediately");
    assert.equal(renderJob.publish_at, NOW.toISOString());
    assert.equal(renderJob.fresh_until, new Date(NOW.getTime() + 3 * 3_600_000).toISOString());
    const payload = renderJob.payload as { sign?: string; targetPublishAt?: string; contentId?: string };
    assert.equal(payload.sign, sign);
    assert.equal(payload.targetPublishAt, expectedSlot);
    assert.equal(typeof renderJob.idempotency_key, "string");
    assert.ok(String(renderJob.idempotency_key).startsWith("render_"));
    assert.equal(renderJob.content_id, payload.contentId);
  }

  const keys = state.insertedJobs.map((job) => job.idempotency_key);
  assert.equal(new Set(keys).size, 12, "render job idempotency keys are unique per sign");
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

test("horoscope generation under manual approval writes review content and no render chain", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      job_type: "horoscope_generate",
      content_id: null,
      payload: { editorialDate: "2026-11-29" },
    })],
    accounts: [makeAccountRow({ approval_mode: "manual" })],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "test-key" }, generateStructured: fakeGenerate(horoscopeFixture()) as never, now: NOW },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedContents.length, 12);
  for (const content of state.insertedContents) {
    assert.equal(content.status, "review");
  }
  assert.equal(state.insertedJobs.length, 0, "approval is never bypassed: no render jobs");
  const renderJobs = result.body.renderJobs as Record<string, { enqueued: boolean; skipped?: string }>;
  for (const sign of zodiacSignSchema.options) {
    assert.equal(renderJobs[sign]?.enqueued, false);
    assert.equal(renderJobs[sign]?.skipped, "review");
  }
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

test("horoscope retry converges on existing content, repairs publish_at and still enqueues render", async () => {
  const existingAries = makeContentRow({
    id: "existing-aries",
    sign: "aries",
    publish_at: null,
    status: "approved",
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      job_type: "horoscope_generate",
      content_id: null,
      payload: { editorialDate: "2026-11-29" },
    })],
    accounts: [makeAccountRow()],
    contents: [existingAries],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "test-key" }, generateStructured: fakeGenerate(horoscopeFixture()) as never, now: NOW },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedContents.length, 11, "no duplicate content for the existing aries row");
  assert.ok(!state.insertedContents.some((row) => row.sign === "aries"), "aries content is never re-inserted");

  const repair = state.updatedContents.find((update) => update.id === "existing-aries");
  assert.equal(repair?.patch.publish_at, "2026-11-29T10:00:00.000Z", "missing publish slot repaired on retry");

  const ariesRender = state.insertedJobs.find((job) => (job.payload as { sign?: string }).sign === "aries");
  assert.ok(ariesRender, "existing content still gets its render job");
  assert.equal(ariesRender.content_id, "existing-aries");
  assert.equal(ariesRender.idempotency_key, "render_existing-aries");
  assert.equal(state.insertedJobs.length, 12);
});

test("approved source generation chains exactly one render job for the content", async () => {
  const post = {
    headline: "The moon moves into aries tonight",
    caption: "A short original caption about the sky this evening.",
    summary: "A compact summary of the sky this evening.",
    altText: "A violet card with a gold crescent moon",
    category: "daily horoscope",
    disclosures: ["AI-assisted editorial", "Astrology for entertainment"],
    hashtags: [],
    claims: [],
    sourceIds: ["src-row-1"],
  };
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [verifiedSourceItem()],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "test-key" }, generateStructured: fakeGenerate(post) as never, now: NOW },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "approved");
  const writtenMetadata = state.insertedContents[0].metadata as {
    generationIdempotencyKey?: string;
    record?: { sources?: { license?: string; attribution?: string; termsUrl?: string; termsCheckedAt?: string; reuseAllowed?: boolean }[] };
  };
  assert.equal(writtenMetadata.generationIdempotencyKey, "idem-key-123456", "content carries the stable generation retry key");
  const source = writtenMetadata.record?.sources?.[0];
  assert.equal(source?.license, "CC BY 4.0");
  assert.equal(source?.attribution, "Example Sky Journal, CC BY 4.0");
  assert.equal(source?.termsUrl, "https://example.com/terms");
  assert.equal(source?.termsCheckedAt, "2026-11-01");
  assert.equal(source?.reuseAllowed, true);
  assert.equal(state.insertedJobs.length, 1, "exactly one chained job");
  const renderJob = state.insertedJobs[0];
  assert.equal(renderJob.job_type, "render");
  assert.equal(renderJob.account_id, "acct-row-1");
  assert.equal(renderJob.content_id, result.body.contentId);
  assert.equal(renderJob.run_at, NOW.toISOString());
  assert.equal(renderJob.publish_at, NOW.toISOString());
  assert.equal(renderJob.fresh_until, new Date(NOW.getTime() + 3 * 3_600_000).toISOString());
  assert.equal(renderJob.idempotency_key, `render_${String(result.body.contentId)}`);
  const renderOutcome = result.body.renderJob as { enqueued: boolean };
  assert.equal(renderOutcome.enqueued, true);
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

test("a repeated source generation job converges after a partial first completion", async () => {
  const post = {
    headline: "The moon moves into aries tonight",
    caption: "A short original caption about the sky this evening.",
    summary: "A compact summary of the sky this evening.",
    altText: "A violet card with a gold crescent moon",
    category: "daily horoscope",
    disclosures: ["AI-assisted editorial", "Astrology for entertainment"],
    hashtags: [],
    claims: [],
    sourceIds: ["src-row-1"],
  };
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [verifiedSourceItem()],
  });
  let generateCalls = 0;
  const generateOnce = fakeGenerate(post);
  const generating = async () => {
    generateCalls += 1;
    return generateOnce();
  };
  const deps = { store, env: { OPENAI_API_KEY: "test-key" }, generateStructured: generating as never, now: NOW };
  const first = await executeWorkerJob(deps, baseInput);
  const second = await executeWorkerJob(deps, baseInput);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.reusedContent, true);
  assert.equal(second.body.contentId, first.body.contentId);
  assert.equal(generateCalls, 1, "the retry does not repeat the paid generation call");
  assert.equal(state.insertedContents.length, 1, "the retry does not insert a duplicate content row");
  assert.equal(state.insertedJobs.length, 1, "the deterministic render key absorbs the repeated continuation");
});

test("source generation retry reuses existing keyed content instead of duplicating it", async () => {
  const existing = makeContentRow({
    id: "existing-source-content",
    kind: "news",
    status: "approved",
    approval_required: false,
    metadata: {
      generationIdempotencyKey: "idem-key-123456",
      record: { moderation: { decision: "pass" } },
    },
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    contents: [existing],
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "test-key" },
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("retry must not pay for generation again");
      },
      now: NOW,
    },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.reusedContent, true);
  assert.equal(result.body.contentId, "existing-source-content");
  assert.equal(generateCalled, false, "the paid model is not called again");
  assert.equal(state.insertedContents.length, 0, "no duplicate content row");
  assert.equal(state.aiUsage.length, 0, "no duplicate usage ledger row");
  assert.equal(state.insertedJobs.length, 1, "the existing approved content still gets its continuation");
  assert.equal(state.insertedJobs[0].content_id, "existing-source-content");
  assert.equal(state.insertedJobs[0].idempotency_key, "render_existing-source-content");
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

test("review-bound source generation completes succeeded without a render chain", async () => {
  const post = {
    headline: "The moon moves into aries tonight",
    caption: "A short original caption about the sky this evening.",
    summary: "A compact summary of the sky this evening.",
    altText: "A violet card with a gold crescent moon",
    category: "daily horoscope",
    disclosures: ["AI-assisted editorial", "Astrology for entertainment"],
    hashtags: [],
    claims: [],
    sourceIds: ["src-row-1"],
  };
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow({ approval_mode: "manual" })],
    sourceItems: [verifiedSourceItem()],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "test-key" }, generateStructured: fakeGenerate(post) as never, now: NOW },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "review");
  assert.equal(state.insertedJobs.length, 0, "review content is never rendered or published");
  const renderOutcome = result.body.renderJob as { enqueued: boolean; skipped?: string };
  assert.equal(renderOutcome.enqueued, false);
  assert.equal(renderOutcome.skipped, "review");
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

function fakeUploader(): MediaUploader {
  return {
    async upload(input) {
      return { key: input.key, url: `https://cdn.example.com/${input.key}`, bytes: input.bytes.byteLength };
    },
  };
}

test("render completion chains one publish job carrying the content schedule", async () => {
  const publishAt = "2026-11-29T12:30:00.000Z";
  const content = makeContentRow({ publish_at: publishAt, status: "approved", approval_required: false });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow()],
    contents: [content],
  });
  const fonts = await loadEditorialFonts(fontDir);
  const result = await executeRenderJob(
    { store, uploader: fakeUploader(), fonts, now: NOW, convertSvg: async (svg) => Buffer.from(svg, "utf8") },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedJobs.length, 1, "exactly one publish job");
  const publishJob = state.insertedJobs[0];
  assert.equal(publishJob.job_type, "publish");
  assert.equal(publishJob.content_id, "content-1");
  assert.equal(publishJob.account_id, "acct-row-1");
  assert.equal(publishJob.publish_at, publishAt, "publish job carries the content publish_at");
  assert.equal(publishJob.fresh_until, new Date(Date.parse(publishAt) + 3 * 3_600_000).toISOString(), "fresh for three hours after the slot");
  assert.equal(publishJob.idempotency_key, "publish_content-1");
  const outcome = result.body.publishJob as { enqueued: boolean; publishAt?: string };
  assert.equal(outcome.enqueued, true);
  assert.equal(outcome.publishAt, publishAt);
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

test("render completion without a content publish_at schedules the publish job for now", async () => {
  const content = makeContentRow({ publish_at: null, status: "approved" });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow()],
    contents: [content],
  });
  const fonts = await loadEditorialFonts(fontDir);
  const result = await executeRenderJob(
    { store, uploader: fakeUploader(), fonts, now: NOW, convertSvg: async (svg) => Buffer.from(svg, "utf8") },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedJobs.length, 1);
  assert.equal(state.insertedJobs[0].publish_at, NOW.toISOString());
  assert.equal(state.insertedJobs[0].fresh_until, new Date(NOW.getTime() + 3 * 3_600_000).toISOString());
});

test("render completion succeeds even when the publish job already exists", async () => {
  const content = makeContentRow({ publish_at: null, status: "approved" });
  const existingPublishJob = makeJobRow({ id: "job-publish", idempotency_key: "publish_content-1", job_type: "publish" });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow(), existingPublishJob],
    accounts: [makeAccountRow()],
    contents: [content],
  });
  const fonts = await loadEditorialFonts(fontDir);
  const result = await executeRenderJob(
    { store, uploader: fakeUploader(), fonts, now: NOW, convertSvg: async (svg) => Buffer.from(svg, "utf8") },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedJobs.length, 0, "the unique idempotency key absorbs the duplicate insert");
  const outcome = result.body.publishJob as { enqueued: boolean; alreadyExists?: boolean };
  assert.equal(outcome.enqueued, true);
  assert.equal(outcome.alreadyExists, true);
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded", "render completes succeeded regardless");
});

test("review content renders nothing further down the chain", async () => {
  const content = makeContentRow({ publish_at: null, status: "review", approval_required: true });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow()],
    accounts: [makeAccountRow()],
    contents: [content],
  });
  const fonts = await loadEditorialFonts(fontDir);
  const result = await executeRenderJob(
    { store, uploader: fakeUploader(), fonts, now: NOW, convertSvg: async (svg) => Buffer.from(svg, "utf8") },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedJobs.length, 0, "review content never reaches the publisher");
  const outcome = result.body.publishJob as { enqueued: boolean; skipped?: string };
  assert.equal(outcome.enqueued, false);
  assert.equal(outcome.skipped, "review");
});
