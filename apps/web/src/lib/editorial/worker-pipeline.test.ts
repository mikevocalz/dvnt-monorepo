import { test } from "node:test";
import assert from "node:assert/strict";
import { executeWorkerJob } from "./worker-pipeline.ts";
import { createFakeStore, makeJobRow, makeAccountRow } from "./test-fakes.ts";
import type { HoroscopeBatchOutput } from "@dvnt/editorial/schemas";
import { zodiacSignSchema } from "@dvnt/editorial/schemas";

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
  const calls: { schemaName?: string }[] = [];
  return {
    calls,
    generate: async (input: { options: { schemaName?: string } }) => {
      calls.push({ schemaName: input.options.schemaName });
      return {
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
      };
    },
  };
}

const baseInput = { jobId: "job-1", idempotencyKey: "idem-key-123456" };

test("publish jobs are refused with 409 pointing at editorial-publisher", async () => {
  const { store } = createFakeStore({
    jobs: [makeJobRow({ job_type: "publish" })],
    accounts: [makeAccountRow()],
  });
  const result = await executeWorkerJob({ store, env: { OPENAI_API_KEY: "x" } }, baseInput);
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "use_editorial_publisher");
});

test("missing provider keys fail closed with structured unconfigured and no generation", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "horoscope_generate", content_id: null })],
    accounts: [makeAccountRow()],
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: {},
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("must never be called");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 503);
  assert.equal(result.body.error, "unconfigured");
  assert.equal(generateCalled, false, "generation must never run without provider keys");
  assert.equal(state.insertedContents.length, 0, "no content may be fabricated");
  assert.equal(state.completedJobs.at(-1)?.outcome, "failed");
  assert.match(state.completedJobs.at(-1)?.error ?? "", /unconfigured/);
});

test("paused accounts fail closed before any generation", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "horoscope_generate", content_id: null })],
    accounts: [makeAccountRow({ status: "paused" })],
  });
  const result = await executeWorkerJob({ store, env: { OPENAI_API_KEY: "x" } }, baseInput);
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "account_not_active");
  assert.equal(state.insertedContents.length, 0);
});

test("emergency stop in account metadata blocks generation", async () => {
  const { store } = createFakeStore({
    jobs: [makeJobRow({ job_type: "horoscope_generate", content_id: null })],
    accounts: [makeAccountRow({ metadata: { emergency_stop: true } })],
  });
  const result = await executeWorkerJob({ store, env: { OPENAI_API_KEY: "x" } }, baseInput);
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "emergency_stop");
});

test("horoscope generation writes horoscope rows, content, usage and memory", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      job_type: "horoscope_generate",
      content_id: null,
      payload: { editorialDate: "2026-11-29", sign: "aries" },
    })],
    accounts: [makeAccountRow()],
  });
  const { generate, calls } = fakeGenerate(horoscopeFixture());
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "test-key" },
      generateStructured: generate as never,
      now: new Date(Date.UTC(2026, 10, 29, 12, 0, 0)),
    },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(calls.length, 1, "exactly one batch generation call");
  assert.equal(state.horoscopes.length, 12, "all 12 sign rows written");
  assert.equal(state.insertedContents.length, 1, "only the job sign content row written");
  const content = state.insertedContents[0];
  assert.equal(content.kind, "horoscope");
  assert.equal(content.sign, "aries");
  assert.equal(content.render_state, "pending");
  const metadata = content.metadata as { altText?: string };
  assert.ok(typeof metadata.altText === "string" && metadata.altText.length > 0, "alt text present for rendering");
  assert.equal(state.aiUsage.length, 1, "usage ledger row written");
  assert.equal(state.memory.length, 1, "memory write recorded");
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

test("source generation fails closed when no verified source items exist", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "x" }, generateStructured: fakeGenerate({}).generate as never },
    baseInput,
  );
  assert.equal(result.status, 503);
  assert.equal(result.body.error, "unconfigured");
  assert.equal(state.insertedContents.length, 0, "nothing fabricated without sources");
});
