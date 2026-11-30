import { test } from "node:test";
import assert from "node:assert/strict";
import { executeWorkerJob } from "./worker-pipeline.ts";
import { createFakeStore, makeJobRow, makeAccountRow, makeContentRow, makeSourceRow, makeScheduleRow } from "./test-fakes.ts";
import type { EditorialSourceItemRow } from "./server-supabase.ts";
import type { HoroscopeBatchOutput } from "@dvnt/editorial/schemas";
import { zodiacSignSchema } from "@dvnt/editorial/schemas";
import { sourceRegistryById } from "@dvnt/editorial";
import type { AdapterResult, SanitizedItem, SourceAdapter } from "@dvnt/editorial";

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

function sourceItem(overrides: Partial<EditorialSourceItemRow> = {}): EditorialSourceItemRow {
  const licence = {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
    commercialUse: true,
    requiresAttribution: true,
    shareAlike: false,
    publicDomain: false,
  };
  return {
    id: "src-row-1",
    source_id: "source-1",
    url: "https://example.com/story",
    title: "Verified source story",
    author: null,
    publisher: "Example Publisher",
    published_at: "2026-11-29T10:00:00.000Z",
    fetched_at: "2026-11-29T11:00:00.000Z",
    summary: "A verified source summary.",
    raw: {},
    rights: {
      licence,
      attribution: {
        text: "Example Publisher, CC BY 4.0",
        sourceName: "Example Publisher",
        sourceUrl: "https://example.com/story",
        licence,
      },
      reuseAllowed: true,
      termsUrl: "https://example.com/terms",
      termsCheckedAt: "2026-11-01",
      independent: true,
    },
    status: "verified",
    ...overrides,
  };
}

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

test("global emergency stop blocks generation before any paid model call", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "horoscope_generate", content_id: null })],
    accounts: [makeAccountRow()],
    systemSettings: {
      singleton_key: "global",
      emergency_stop: true,
      production_publishing_enabled: false,
      paid_generation_enabled: true,
    },
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("must never generate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 423);
  assert.equal(result.body.error, "emergency_stop");
  assert.equal(generateCalled, false);
  assert.equal(state.insertedContents.length, 0);
  assert.equal(state.systemSettingsReads, 1);
  assert.equal(state.completedJobs.at(-1)?.outcome, "cancelled");
});

test("paid generation disabled blocks generation before any paid model call", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    systemSettings: {
      singleton_key: "global",
      emergency_stop: false,
      production_publishing_enabled: false,
      paid_generation_enabled: false,
    },
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("must never generate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 423);
  assert.equal(result.body.error, "paid_generation_disabled");
  assert.equal(generateCalled, false);
  assert.equal(state.insertedContents.length, 0);
  assert.equal(state.systemSettingsReads, 1);
  assert.equal(state.completedJobs.at(-1)?.outcome, "cancelled");
});

test("missing system settings fail generation closed before any paid model call", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    systemSettings: null,
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("must never generate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 503);
  assert.equal(result.body.error, "system_settings_unavailable");
  assert.equal(generateCalled, false);
  assert.equal(state.insertedContents.length, 0);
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

test("generation accepts only exact generate job type spelling", async () => {
  const { store } = createFakeStore({
    jobs: [makeJobRow({ job_type: " Generate ", content_id: null })],
    accounts: [makeAccountRow()],
  });
  const result = await executeWorkerJob({ store, env: { OPENAI_API_KEY: "x" } }, baseInput);
  assert.equal(result.status, 422);
  assert.equal(result.body.error, "unsupported_job_type");
});

test("generation rejects linked content owned by another account", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: "content-1" })],
    accounts: [makeAccountRow()],
    contents: [makeContentRow({ account_id: "different-account" })],
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("must never generate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "content_account_mismatch");
  assert.equal(generateCalled, false);
  assert.equal(state.insertedContents.length, 0);
});

test("discovered source rows are never used for generation", async () => {
  const { store } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [sourceItem({ status: "discovered" })],
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("must never generate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 503);
  assert.equal(result.body.error, "unconfigured");
  assert.equal(generateCalled, false);
});

test("verified source rows without explicit reuse permission fail closed", async () => {
  const withoutReuse = sourceItem();
  delete withoutReuse.rights.reuseAllowed;
  const { store } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [withoutReuse],
  });
  let generateCalled = false;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalled = true;
        throw new Error("must never generate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 503);
  assert.equal(result.body.error, "unconfigured");
  assert.equal(generateCalled, false);
});


test("After Dark generation is stored in the followers-only adult editorial lane", async () => {
  const post = {
    headline: "Shadow carries the form",
    caption: "A measured gallery note on figure and shadow.",
    summary: "A public-domain figure study considered through line and light.",
    altText: "Sepia editorial card for a figure study.",
    category: "figurative painting",
    disclosures: ["AI-assisted editorial"],
    hashtags: [],
    claims: [],
    sourceIds: ["src-row-1"],
  };
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow({ handle: "@dvntafterdark", approval_mode: "manual_always" })],
    sourceItems: [sourceItem()],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "x" }, generateStructured: fakeGenerate(post).generate as never },
    baseInput,
  );
  assert.equal(result.status, 200);
  const content = state.insertedContents[0];
  assert.equal(content.kind, "adult_editorial");
  assert.equal(content.classification, "after_dark");
  assert.equal(content.is_nsfw, true);
  assert.equal(content.visibility, "followers");
  assert.equal(content.sensitive, true);
});

function editorialPostFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    headline: "The moon moves into aries tonight",
    caption: "A short original caption about the sky this evening.",
    summary: "A compact summary of the sky this evening.",
    altText: "A violet card with a gold crescent moon",
    category: "daily horoscope",
    disclosures: ["AI-assisted editorial", "Astrology for entertainment"],
    hashtags: [],
    claims: [],
    sourceIds: ["src-row-1"],
    ...overrides,
  };
}

test("explicit adult source signals force non-After-Dark content into review", async () => {
  const adultSource = sourceItem();
  adultSource.rights.nsfw = true;
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [adultSource],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "x" }, generateStructured: fakeGenerate(editorialPostFixture()).generate as never },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "review");
  assert.equal(result.body.moderation, "pass", "the adult signal itself forces review even when deterministic moderation passes");
  const content = state.insertedContents[0];
  assert.equal(content.status, "review");
  assert.equal(content.approval_required, true);
  assert.equal(content.classification, "after_dark");
  assert.equal(content.is_nsfw, true);
  assert.equal(content.visibility, "followers");
  assert.equal(content.sensitive, true);
  assert.equal(state.insertedJobs.length, 0, "adult-signaled content is never auto-chained as public SFW");
});

test("explicit adult content signals force non-After-Dark content into review", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [sourceItem()],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "x" }, generateStructured: fakeGenerate(editorialPostFixture({ hashtags: ["#nsfw"] })).generate as never },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "review");
  const content = state.insertedContents[0];
  assert.equal(content.classification, "after_dark");
  assert.equal(content.visibility, "followers");
  assert.equal(state.insertedJobs.length, 0);
});

test("sexual deterministic moderation categories force non-After-Dark review", async () => {
  const classifiedSource = sourceItem({
    raw: {
      classification: {
        flagged: true,
        categories: { sexual: true },
        provider: "fixture",
        model: "fixture-moderation",
      },
    },
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [classifiedSource],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "x" }, generateStructured: fakeGenerate(editorialPostFixture()).generate as never },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "review");
  const content = state.insertedContents[0];
  assert.equal(content.classification, "after_dark");
  assert.equal(content.is_nsfw, true);
  assert.equal(state.insertedJobs.length, 0);
});

const adapterHash = "a".repeat(64);
const adapterQueryHash = "b".repeat(64);

function adapterCacheFixture() {
  return {
    cacheKey: "publisher-rss:feed:fixture",
    sourceId: "publisher-rss",
    queryHash: adapterQueryHash,
    fetchedAt: "2026-11-29T11:00:00.000Z",
    expiresAt: "2026-11-29T11:15:00.000Z",
    ttlMs: 900_000,
    stale: false,
    rawHash: adapterHash,
    backendKey: "editorial-source-cache/publisher-rss/feed/fixture",
  };
}

function adapterItemFixture(overrides: Partial<SanitizedItem> = {}): SanitizedItem {
  const licence = {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
    shareAlike: false,
    commercialUse: true,
    requiresAttribution: true,
    publicDomain: false,
  };
  const cache = adapterCacheFixture();
  return {
    id: "publisher-rss-story-1",
    sourceId: "publisher-rss",
    sourceUrl: "https://example.com/story",
    title: "Verified adapter story",
    summary: "A rights-checked adapter summary.",
    publishedAt: "2026-11-29T10:30:00.000Z",
    fetchedAt: "2026-11-29T11:00:00.000Z",
    author: "Example Author",
    licence,
    attribution: {
      text: "Example Publisher, CC BY 4.0",
      sourceName: "Example Publisher",
      sourceUrl: "https://example.com/story",
      author: "Example Author",
      licence,
    },
    reuseAllowed: true,
    rawHash: adapterHash,
    cache,
    usageConstraints: ["attribute-source"],
    fallbackUsed: false,
    ...overrides,
  };
}

function adapterResultFixture(items: readonly SanitizedItem[]): AdapterResult {
  return {
    items: [...items],
    cache: adapterCacheFixture(),
    rateLimit: {
      requestCount: 1,
      windowStartedAt: "2026-11-29T11:00:00.000Z",
      inFlight: 0,
      lastRequestAt: "2026-11-29T11:00:00.000Z",
      remaining: 4,
    },
    health: {
      state: "healthy",
      circuit: "closed",
      checkedAt: "2026-11-29T11:00:00.000Z",
    },
    skipped: [],
    fallback: { used: false },
  };
}

function fakeAdapter(input: {
  adapterId: string;
  configured: boolean;
  result?: AdapterResult;
  onFetch?: () => void;
}): SourceAdapter<unknown> {
  const definition = sourceRegistryById.get(input.adapterId);
  if (!definition) throw new Error(`missing fixture definition ${input.adapterId}`);
  return {
    definition,
    authState: () => ({
      requirement: definition.authRequirement,
      configured: input.configured,
      keyEnvVars: [...definition.keyEnvVars],
      missingEnvVars: input.configured ? [] : [...definition.keyEnvVars],
      reason: input.configured ? "configured" : "required-environment-variable-missing",
    }),
    health: async () => ({
      state: input.configured ? "healthy" : "unconfigured",
      circuit: "closed",
      checkedAt: "2026-11-29T11:00:00.000Z",
    }),
    fetchItems: async () => {
      input.onFetch?.();
      if (!input.result) throw new Error("fixture fetch was not expected");
      return input.result;
    },
  };
}

test("ingest auth failure is honest and never fabricates source items", async () => {
  let fetchCalls = 0;
  const adapter = fakeAdapter({
    adapterId: "pexels",
    configured: false,
    onFetch: () => {
      fetchCalls += 1;
    },
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      job_type: "ingest",
      content_id: null,
      payload: { adapterId: "pexels", sourceKey: "pexels", query: { query: "night skyline" } },
    })],
    accounts: [makeAccountRow()],
    sources: [makeSourceRow({ key: "pexels", requires_api_key: true })],
  });
  const result = await executeWorkerJob(
    { store, env: {}, adapterFactory: () => adapter },
    baseInput,
  );
  assert.equal(result.status, 503);
  assert.equal(result.body.error, "unconfigured");
  assert.equal(fetchCalls, 0, "an unconfigured adapter is never called");
  assert.equal(state.upsertedSourceItems.length, 0);
  assert.equal(state.sourceItems.length, 0, "no source item is fabricated");
  assert.equal(state.completedJobs.at(-1)?.outcome, "failed");
});

test("ingest upserts adapter items with rights, provenance, hashes and cache metadata", async () => {
  let fetchCalls = 0;
  const adapter = fakeAdapter({
    adapterId: "publisher-rss",
    configured: true,
    result: adapterResultFixture([adapterItemFixture()]),
    onFetch: () => {
      fetchCalls += 1;
    },
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      job_type: "ingest",
      content_id: null,
      payload: { adapterId: "publisher-rss", sourceKey: "publisher-rss", query: { feedUrl: "https://example.com/rss" } },
    })],
    accounts: [makeAccountRow()],
    sources: [makeSourceRow({ key: "publisher-rss" })],
  });
  const result = await executeWorkerJob(
    { store, env: {}, adapterFactory: () => adapter, now: new Date("2026-11-29T11:05:00.000Z") },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.upsertedCount, 1);
  assert.equal(fetchCalls, 1);
  assert.equal(state.upsertedSourceItems.length, 1);
  const row = state.upsertedSourceItems[0];
  assert.equal(row.status, "verified");
  assert.equal(row.external_id, "publisher-rss-story-1");
  assert.equal(row.publisher, "Example Publisher");
  assert.equal(row.published_at, "2026-11-29T10:30:00.000Z");
  assert.equal(row.fetched_at, "2026-11-29T11:00:00.000Z");
  assert.match(String(row.content_hash), /^[a-f0-9]{64}$/);
  const rights = row.rights as Record<string, unknown>;
  assert.equal(rights.reuseAllowed, true);
  assert.equal(rights.rawHash, adapterHash);
  assert.ok(rights.attribution, "attribution persisted");
  assert.ok(rights.licence, "licence persisted");
  assert.ok(rights.cache, "cache metadata persisted");
  const raw = row.raw as Record<string, unknown>;
  const provenance = raw.provenance as Record<string, unknown>;
  assert.equal(provenance.adapterId, "publisher-rss");
  assert.equal(provenance.ingestedByJobId, "job-1");
  assert.equal(state.completedJobs.at(-1)?.outcome, "succeeded");
});

test("plan enqueues one capped generate job and retries converge on the same idempotency key", async () => {
  const now = new Date("2026-11-29T12:00:00.000Z");
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      job_type: "plan",
      content_id: null,
      payload: { editorialDate: "2026-11-29", generationLeadMinutes: 30 },
    })],
    accounts: [makeAccountRow({ handle: "@dvntwire", max_posts_per_day: 1 })],
    schedules: [makeScheduleRow({
      max_posts_per_day: 1,
      cadence: { type: "fixed_times", times: ["09:00", "10:00"] },
    })],
    sourceItems: [sourceItem()],
  });
  const input = baseInput;
  const first = await executeWorkerJob({ store, env: {}, now }, input);
  const second = await executeWorkerJob({ store, env: {}, now }, input);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(state.insertedJobs.length, 1, "the deterministic key prevents duplicate generation rows");
  const planned = state.insertedJobs[0];
  assert.equal(planned.job_type, "generate");
  assert.match(String(planned.idempotency_key), /^edgen_[a-f0-9]{32}$/);
  assert.equal(planned.publish_at, "2026-11-29T14:00:00.000Z");
  assert.equal(planned.run_at, "2026-11-29T13:30:00.000Z");
  assert.equal(planned.expires_at, "2026-11-29T17:00:00.000Z");
  assert.deepEqual((planned.payload as { sourceItemIds?: string[] }).sourceItemIds, ["src-row-1"]);
  assert.equal((second.body.metadata as { limitations?: string[] }).limitations?.some((entry) => entry.includes("schedule_to_source_assignment_absent")), true);
  assert.equal((second.body.planned as { duplicateCount?: number }).duplicateCount, 1);
});

test("plan excludes paused accounts without blocking other active account planning", async () => {
  const active = makeAccountRow({ id: "acct-active", handle: "@dvntcosmic" });
  const paused = makeAccountRow({ id: "acct-paused", handle: "@dvntwire", status: "paused" });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({
      account_id: active.id,
      job_type: "plan",
      content_id: null,
      payload: { scope: "network", editorialDate: "2026-11-29" },
    })],
    accounts: [active, paused],
    schedules: [makeScheduleRow({ account_id: paused.id })],
    sourceItems: [sourceItem()],
  });
  const result = await executeWorkerJob(
    { store, env: {}, now: new Date("2026-11-29T12:00:00.000Z") },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.insertedJobs.length, 0);
  assert.equal((result.body.skipped as { reason?: string }[])[0]?.reason, "account_not_active");
});

test("global emergency stop blocks planning before any job enqueue", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "plan", content_id: null })],
    accounts: [makeAccountRow()],
    schedules: [makeScheduleRow()],
    sourceItems: [sourceItem()],
    systemSettings: {
      singleton_key: "global",
      emergency_stop: true,
      production_publishing_enabled: false,
      paid_generation_enabled: true,
    },
  });
  const result = await executeWorkerJob({ store, env: {} }, baseInput);
  assert.equal(result.status, 423);
  assert.equal(result.body.error, "emergency_stop");
  assert.equal(state.insertedJobs.length, 0);
});

test("paid generation gate blocks planning before any generation job is enqueued", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "plan", content_id: null })],
    accounts: [makeAccountRow()],
    schedules: [makeScheduleRow()],
    sourceItems: [sourceItem()],
    systemSettings: {
      singleton_key: "global",
      emergency_stop: false,
      production_publishing_enabled: false,
      paid_generation_enabled: false,
    },
  });
  const result = await executeWorkerJob({ store, env: {} }, baseInput);
  assert.equal(result.status, 423);
  assert.equal(result.body.error, "paid_generation_disabled");
  assert.equal(state.insertedJobs.length, 0);
});

test("source generation persists editorial_content_sources and carries source references in metadata", async () => {
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    sourceItems: [sourceItem()],
  });
  const result = await executeWorkerJob(
    { store, env: { OPENAI_API_KEY: "x" }, generateStructured: fakeGenerate(editorialPostFixture()).generate as never },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(state.contentSources.length, 1);
  assert.equal(state.contentSources[0]?.source_item_id, "src-row-1");
  assert.equal(state.contentSources[0]?.usage_type, "primary");
  const metadata = state.insertedContents[0]?.metadata as { sourceReferences?: { id: string }[]; sourceItemIds?: string[] };
  assert.deepEqual(metadata.sourceItemIds, ["src-row-1"]);
  assert.equal(metadata.sourceReferences?.[0]?.id, "src-row-1");
  assert.equal(state.insertedContents[0]?.generation_operation_key, "idem-key-123456");
  assert.equal(state.contents.at(-1)?.generation_operation_key, "idem-key-123456");
});

test("source generation retry heals a missing content-source link before completing", async () => {
  const existing = makeContentRow({
    id: "content-existing",
    metadata: {
      generationIdempotencyKey: "idem-key-123456",
      record: { sources: [{ id: "src-row-1" }] },
    },
  });
  const { store, state } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    contents: [existing],
  });
  let generateCalls = 0;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalls += 1;
        throw new Error("must not regenerate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.reusedContent, true);
  assert.equal(generateCalls, 0);
  assert.equal(state.contentSources.length, 1);
  assert.equal(state.contentSources[0]?.content_id, "content-existing");
  assert.equal(state.contentSources[0]?.source_item_id, "src-row-1");
});

test("source generation retry converges through generation_operation_key without metadata fallback", async () => {
  const existing = makeContentRow({
    id: "content-keyed",
    generation_operation_key: "idem-key-123456",
    metadata: { record: { sources: [] } },
  });
  const { store } = createFakeStore({
    jobs: [makeJobRow({ job_type: "generate", content_id: null })],
    accounts: [makeAccountRow()],
    contents: [existing],
  });
  let generateCalls = 0;
  const result = await executeWorkerJob(
    {
      store,
      env: { OPENAI_API_KEY: "x" },
      generateStructured: async () => {
        generateCalls += 1;
        throw new Error("must not regenerate");
      },
    },
    baseInput,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.reusedContent, true);
  assert.equal(result.body.contentId, "content-keyed");
  assert.equal(generateCalls, 0);
});

test("source_refresh remains fail-closed as an unsupported job type", async () => {
  const { store } = createFakeStore({
    jobs: [makeJobRow({ job_type: "source_refresh", content_id: null })],
    accounts: [makeAccountRow()],
  });
  const result = await executeWorkerJob({ store, env: {} }, baseInput);
  assert.equal(result.status, 422);
  assert.equal(result.body.error, "unsupported_job_type");
});
