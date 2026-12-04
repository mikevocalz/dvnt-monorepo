import type { EditorialAccountConfig } from "@dvnt/editorial/accounts";
import { editorialAccounts } from "@dvnt/editorial/accounts";
import { buildEditorialSystemPrompt, buildJsonOutputInstruction } from "@dvnt/editorial/prompts";
import { computeLocalSkyFacts, validateGeneratedSignOrder } from "@dvnt/editorial/horoscope";
import { editorialDateForInstant, parseEditorialDate, zonedTimeToUtc } from "@dvnt/editorial/time";
import { exactContentHash } from "@dvnt/editorial/dedupe";
import { selectCandidate, verifyGeneratedPost, sourceReferencesForItem } from "@dvnt/editorial/pipeline";
import type { SourceItem } from "@dvnt/editorial/pipeline";
import { moderateDeterministic } from "@dvnt/editorial/moderation";
import type { ContentClassification } from "@dvnt/editorial/moderation";
import { createEmptyAccountMemory, writeMemoryEntry } from "@dvnt/editorial/memory";
import type { AccountMemoryState } from "@dvnt/editorial/memory";
import type { SourceReference, ModelUsageCost, GeneratedPost, ModerationResult } from "@dvnt/editorial/schemas";
import { generatedPostSchema, horoscopeBatchOutputSchema, sourceReferenceSchema } from "@dvnt/editorial/schemas";
import { generationConfigFromEnv, generateStructuredObject } from "@dvnt/editorial/generation";
import type { GenerationProviderConfig, GenerationSuccess } from "@dvnt/editorial/generation";
import { attributionSchema, licenceSchema, sanitizedItemSchema, adapterResultSchema, createSourceAdapter, sourceRegistryById, AdapterConfigurationError } from "@dvnt/editorial";
import type { AdapterRuntime, Attribution, Licence, RegistryAdapterId, SanitizedItem, SourceAdapter } from "@dvnt/editorial";
import type { z } from "zod";
import type { DispatcherBody } from "./body.ts";
import type { EditorialStore, EditorialMemoryRow, EditorialSourceItemRow, EditorialSystemSettingsRow, EditorialScheduleRow, EditorialAccountRow } from "./server-supabase.ts";
import type { EditorialEndpointResult } from "./render-job.ts";
import { buildRenderJobRow, horoscopeSlotForSign } from "./job-chaining.ts";

// Chained-job inserts are best-effort at the edge of a succeeded unit of work:
// the structured response reports the enqueue outcome honestly and the
// deterministic idempotency key lets a later retry converge.
async function tryEnqueueJob(
  store: EditorialStore,
  row: Record<string, unknown>,
): Promise<{ enqueued: boolean; error?: string }> {
  try {
    await store.insertJob(row);
    return { enqueued: true };
  } catch (error) {
    return { enqueued: false, error: error instanceof Error ? error.message : "job insert failed" };
  }
}

type StructuredGenerate = <T>(input: {
  config: GenerationProviderConfig;
  schema: z.ZodType<T>;
  options: { system: string; prompt: string; temperature?: number; maxOutputTokens?: number; schemaName?: string };
}) => Promise<GenerationSuccess<T>>;

export type SourceAdapterFactory = (adapterId: string, runtime: AdapterRuntime) => SourceAdapter<unknown>;

export interface WorkerDeps {
  store: EditorialStore;
  env: Readonly<Record<string, string | undefined>>;
  now?: Date;
  generateStructured?: StructuredGenerate;
  adapterFactory?: SourceAdapterFactory;
  fetch?: typeof fetch;
}

function packageAccountForHandle(handle: string): EditorialAccountConfig | undefined {
  return editorialAccounts.find((candidate) => candidate.handle === handle);
}

export function modelProviderConfigured(env: Readonly<Record<string, string | undefined>>): boolean {
  return Boolean(env.OPENAI_API_KEY || env.AI_GATEWAY_API_KEY);
}

function emergencyStopped(metadata: Record<string, unknown>, config: Record<string, unknown>): boolean {
  return metadata.emergency_stop === true || metadata.emergencyStop === true
    || config.emergency_stop === true || config.emergencyStop === true;
}

function memoryStateFromRows(accountId: string, rows: readonly EditorialMemoryRow[]): AccountMemoryState {
  let state = createEmptyAccountMemory(accountId);
  for (const row of rows) {
    const value = typeof row.value?.text === "string" ? row.value.text : row.key;
    state = writeMemoryEntry(state, {
      accountId,
      kind: (row.memory_kind as never) ?? "topic",
      key: row.key,
      value,
      occurredAt: new Date().toISOString(),
    });
  }
  return state;
}

interface ValidatedSourceRights {
  licence: Licence;
  attribution: Attribution;
  termsUrl: string;
  termsCheckedAt: string;
  independent: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function validHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function validDateString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function parseLicence(...candidates: unknown[]): Licence | undefined {
  for (const candidate of candidates) {
    const parsed = licenceSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}

function parseAttributionObject(candidate: unknown): Attribution | undefined {
  const parsed = attributionSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

function parseAttribution(row: EditorialSourceItemRow, rights: Record<string, unknown>, raw: Record<string, unknown>, licence: Licence): Attribution | undefined {
  const direct = parseAttributionObject(rights.attribution) ?? parseAttributionObject(raw.attribution);
  if (direct) return direct;

  const text = nonEmptyString(rights.attributionText) ?? nonEmptyString(rights.attribution_text)
    ?? (typeof rights.attribution === "string" ? nonEmptyString(rights.attribution) : undefined);
  const sourceName = nonEmptyString(rights.sourceName) ?? nonEmptyString(rights.source_name)
    ?? nonEmptyString(row.publisher) ?? nonEmptyString(row.author);
  const sourceUrl = nonEmptyString(rights.sourceUrl) ?? nonEmptyString(rights.source_url) ?? nonEmptyString(row.url);
  if (!text || !sourceName || !sourceUrl) return undefined;
  return parseAttributionObject({
    text,
    sourceName,
    sourceUrl,
    author: nonEmptyString(rights.author) ?? nonEmptyString(row.author),
    licence,
  });
}

function explicitBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function validatedSourceRights(row: EditorialSourceItemRow): ValidatedSourceRights | undefined {
  const rights = asRecord(row.rights);
  const raw = asRecord(row.raw);
  const sanitizedItem = sanitizedItemSchema.safeParse(raw);
  const item = sanitizedItem.success ? sanitizedItem.data : undefined;

  const licence = item?.licence ?? parseLicence(rights.licence, rights.license, raw.licence, raw.license);
  if (!licence) return undefined;
  const attribution = item?.attribution ?? parseAttribution(row, rights, raw, licence);
  if (!attribution) return undefined;

  const reuseValues = [
    explicitBoolean(rights.reuseAllowed),
    explicitBoolean(rights.reuse_allowed),
    explicitBoolean(rights.allowed),
    explicitBoolean(raw.reuseAllowed),
    explicitBoolean(raw.reuse_allowed),
    item?.reuseAllowed,
  ].filter((value): value is boolean => typeof value === "boolean");
  if (reuseValues.length === 0 || reuseValues.some((value) => value !== true)) return undefined;

  const termsUrl = [rights.termsUrl, rights.terms_url, licence.url].find(validHttpUrl);
  if (!termsUrl) return undefined;
  const explicitCheckedAt = [rights.termsCheckedAt, rights.terms_checked_at, rights.dateChecked].find(validDateString);
  const fetchedDate = row.fetched_at.slice(0, 10);
  const termsCheckedAt = explicitCheckedAt ?? (validDateString(fetchedDate) ? fetchedDate : undefined);
  if (!termsCheckedAt) return undefined;

  return {
    licence,
    attribution,
    termsUrl,
    termsCheckedAt,
    independent: rights.independent === true || raw.independent === true,
  };
}

function generatedContentKind(account: EditorialAccountConfig): "news" | "adult_editorial" {
  return account.handle === "@dvntafterdark" ? "adult_editorial" : "news";
}

function classificationFieldsForKind(kind: string): Record<string, unknown> {
  if (kind === "adult_editorial") {
    return {
      classification: "after_dark",
      is_nsfw: true,
      visibility: "followers",
      sensitive: true,
    };
  }
  return {
    classification: "sfw",
    is_nsfw: false,
    visibility: "public",
    sensitive: false,
  };
}

const ADULT_BOOLEAN_KEYS = [
  "adult",
  "adultContent",
  "adult_content",
  "nsfw",
  "isNsfw",
  "is_nsfw",
  "sexual",
  "sexualContent",
  "sexual_content",
] as const;

const ADULT_STRING_KEYS = [
  "classification",
  "contentRating",
  "content_rating",
  "ageRating",
  "age_rating",
  "rating",
  "spicyContentClassification",
  "spicy_content_classification",
] as const;

const ADULT_LIST_KEYS = [
  "usageConstraints",
  "usage_constraints",
  "contentWarnings",
  "content_warnings",
  "labels",
  "tags",
] as const;

function normalizedAdultSignal(value: string): string {
  return value.trim().toLowerCase().replace(/^#/, "").replace(/[\s_]+/g, "-");
}

function adultStringSignal(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const normalized = normalizedAdultSignal(value);
  return ["adult", "nsfw", "sexual", "sexual-content", "adult-content", "explicit", "18+", "mature", "after-dark", "after_dark"].includes(normalized);
}

function adultListSignal(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((entry) => {
    if (typeof entry !== "string") return false;
    if (adultStringSignal(entry)) return true;
    return /\b(adult content|sexual content|sexually explicit|nsfw)\b/i.test(entry);
  });
}

function explicitAdultSignalIn(record: Record<string, unknown>): boolean {
  for (const key of ADULT_BOOLEAN_KEYS) {
    if (record[key] === true) return true;
  }
  for (const key of ADULT_STRING_KEYS) {
    if (adultStringSignal(record[key])) return true;
  }
  for (const key of ADULT_LIST_KEYS) {
    if (adultListSignal(record[key])) return true;
  }
  return false;
}

function parseClassificationCandidate(value: unknown): ContentClassification | undefined {
  const record = asRecord(value);
  if (typeof record.flagged !== "boolean") return undefined;
  const rawCategories = asRecord(record.categories);
  const categories: Record<string, boolean> = {};
  for (const [key, flagged] of Object.entries(rawCategories)) {
    if (typeof flagged === "boolean") categories[key] = flagged;
  }
  return {
    flagged: record.flagged,
    categories,
    ...(typeof record.provider === "string" ? { provider: record.provider } : {}),
    ...(typeof record.model === "string" ? { model: record.model } : {}),
  };
}

function classificationFromSourceRow(row: EditorialSourceItemRow | undefined): ContentClassification | undefined {
  if (!row) return undefined;
  const raw = asRecord(row.raw);
  const rights = asRecord(row.rights);
  for (const candidate of [raw.classification, raw.moderation, rights.classification, rights.moderation, rights.contentClassification]) {
    const parsed = parseClassificationCandidate(candidate);
    if (parsed) return parsed;
  }
  return undefined;
}

function sourceHasExplicitAdultSignal(row: EditorialSourceItemRow | undefined): boolean {
  if (!row) return false;
  return explicitAdultSignalIn(asRecord(row.raw)) || explicitAdultSignalIn(asRecord(row.rights));
}

function generatedPostHasExplicitAdultSignal(post: GeneratedPost): boolean {
  if (adultStringSignal(post.category) || (post.series && adultStringSignal(post.series))) return true;
  return post.hashtags.some((tag) => {
    const normalized = normalizedAdultSignal(tag).replace(/-/g, "");
    return ["adult", "nsfw", "adultcontent", "sexualcontent", "explicit"].includes(normalized);
  });
}

function moderationIndicatesSexualContent(moderation: ModerationResult): boolean {
  const categories = moderation.classifier?.categories ?? {};
  return Object.entries(categories).some(([category, flagged]) => flagged === true && /sexual|adult|nsfw/i.test(category));
}

interface AdultSafetyAssessment {
  required: boolean;
  sourceSignal: boolean;
  contentSignal: boolean;
  moderationSignal: boolean;
}

function assessAdultSafety(input: {
  account: EditorialAccountConfig;
  post: GeneratedPost;
  moderation: ModerationResult;
  sourceRow?: EditorialSourceItemRow;
}): AdultSafetyAssessment {
  const sourceSignal = sourceHasExplicitAdultSignal(input.sourceRow);
  const contentSignal = generatedPostHasExplicitAdultSignal(input.post);
  const moderationSignal = moderationIndicatesSexualContent(input.moderation);
  const nonAfterDark = input.account.handle !== "@dvntafterdark";
  return {
    required: nonAfterDark && (sourceSignal || contentSignal || moderationSignal),
    sourceSignal,
    contentSignal,
    moderationSignal,
  };
}

function sourceItemFromRow(row: EditorialSourceItemRow): SourceItem | undefined {
  if (row.status !== "verified" || !row.url || !row.title) return undefined;
  const rights = validatedSourceRights(row);
  if (!rights) return undefined;

  const parsed = sourceReferenceSchema.safeParse({
    id: row.id,
    provider: (row.publisher ?? row.author ?? rights.attribution.sourceName).slice(0, 120),
    title: row.title.slice(0, 300),
    url: row.url,
    publishedAt: row.published_at ?? undefined,
    fetchedAt: row.fetched_at,
    license: rights.licence.name,
    attribution: rights.attribution.text,
    termsUrl: rights.termsUrl,
    termsCheckedAt: rights.termsCheckedAt,
    reuseAllowed: true,
    independent: rights.independent,
  } satisfies SourceReference);
  if (!parsed.success) return undefined;

  const raw = asRecord(row.raw);
  const text = nonEmptyString(row.summary) ?? nonEmptyString(raw.summary) ?? row.title;
  return {
    source: parsed.data,
    text: text.slice(0, 4000),
    publishedAt: row.published_at ?? undefined,
  };
}

async function recordUsage(
  store: EditorialStore,
  input: { accountId: string; jobId: string; contentId?: string; usage: readonly ModelUsageCost[] },
): Promise<void> {
  for (const entry of input.usage) {
    await store.insertAiUsage({
      account_id: input.accountId,
      job_id: input.jobId,
      content_id: input.contentId ?? null,
      provider: entry.provider,
      model: entry.model,
      operation: "generate",
      status: entry.costStatus === "estimated" ? "estimated" : "succeeded",
      prompt_tokens: entry.inputTokens ?? 0,
      completion_tokens: entry.outputTokens ?? 0,
      total_tokens: entry.totalTokens ?? 0,
      cost_usd: entry.estimatedCostUsd,
    });
  }
}

async function safeComplete(
  store: EditorialStore,
  jobId: string,
  outcome: "succeeded" | "failed" | "dead" | "cancelled",
  error?: string,
): Promise<void> {
  try {
    await store.completeJob(jobId, outcome, error);
  } catch {
    // Lease state can prevent completion writes; the structured response
    // carries the outcome regardless.
  }
}

const SECRET_ENV_NAME = /key|token|secret|password|credential/i;
const SECRET_QUERY_PARAM = /([?&](?:api_?key|key|token|access_?token|client_?secret|password|signature)=)[^&\s]+/gi;

function redactSecretMaterial(message: string, env: Readonly<Record<string, string | undefined>>): string {
  let redacted = message.replace(SECRET_QUERY_PARAM, "$1[redacted]");
  for (const [name, value] of Object.entries(env)) {
    if (!SECRET_ENV_NAME.test(name) || !value || value.length < 4) continue;
    redacted = redacted.split(value).join("[redacted]");
    redacted = redacted.split(encodeURIComponent(value)).join("[redacted]");
  }
  return redacted.slice(0, 500);
}

function metadataSafeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (typeof value === "string") return value.replace(SECRET_QUERY_PARAM, "$1[redacted]").slice(0, 500);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((entry) => metadataSafeValue(entry, depth + 1));
  if (!value || typeof value !== "object") return undefined;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_ENV_NAME.test(key)) {
      output[key] = "[redacted]";
      continue;
    }
    const safe = metadataSafeValue(entry, depth + 1);
    if (safe !== undefined) output[key] = safe;
  }
  return output;
}

function firstText(...values: unknown[]): string | undefined {
  for (const value of values) {
    const text = nonEmptyString(value);
    if (text) return text;
  }
  return undefined;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

interface IngestIdentifiers {
  adapterId?: string;
  sourceKey?: string;
  sourceRowId?: string;
}

function ingestIdentifiers(payload: Record<string, unknown>, input: Record<string, unknown>): IngestIdentifiers {
  const merged = { ...input, ...payload };
  const nested = asRecord(merged.source);
  const generic = firstText(
    merged.sourceId,
    merged.source_id,
    nested.id,
    nested.key,
    typeof merged.source === "string" ? merged.source : undefined,
  );
  let adapterId = firstText(
    merged.adapterId,
    merged.adapter_id,
    merged.registrySourceId,
    merged.registry_source_id,
    nested.adapterId,
    nested.adapter_id,
    nested.registryId,
    nested.registry_id,
  );
  let sourceKey = firstText(
    merged.editorialSourceKey,
    merged.editorial_source_key,
    merged.sourceKey,
    merged.source_key,
    nested.sourceKey,
    nested.source_key,
    nested.key,
  );
  let sourceRowId = firstText(
    merged.editorialSourceId,
    merged.editorial_source_id,
    merged.sourceRowId,
    merged.source_row_id,
    nested.sourceRowId,
    nested.source_row_id,
  );

  if (!adapterId && generic && sourceRegistryById.has(generic)) adapterId = generic;
  if (!sourceKey && generic && !sourceRegistryById.has(generic) && !isUuid(generic)) sourceKey = generic;
  if (!sourceRowId && generic && isUuid(generic)) sourceRowId = generic;
  if (!adapterId && sourceKey && sourceRegistryById.has(sourceKey)) adapterId = sourceKey;
  if (!sourceKey && adapterId) sourceKey = adapterId;
  return { adapterId, sourceKey, sourceRowId };
}

function validTimestamp(value: string | undefined): string | undefined {
  if (!value || Number.isNaN(Date.parse(value))) return undefined;
  return new Date(value).toISOString();
}

function provenanceForIngest(input: {
  adapterId: string;
  sourceKey?: string;
  sourceRowId: string;
  jobId: string;
  accountId: string;
  query: unknown;
  now: Date;
}): Record<string, unknown> {
  return {
    adapterId: input.adapterId,
    registrySourceId: input.adapterId,
    editorialSourceKey: input.sourceKey ?? null,
    editorialSourceId: input.sourceRowId,
    ingestedByJobId: input.jobId,
    accountId: input.accountId,
    ingestedAt: input.now.toISOString(),
    query: metadataSafeValue(input.query) ?? {},
  };
}

function sourceItemDatabaseRow(input: {
  item: SanitizedItem;
  sourceRowId: string;
  sourceKey?: string;
  adapterId: string;
  jobId: string;
  accountId: string;
  query: unknown;
  now: Date;
  termsUrl?: string | null;
  termsCheckedAt: string;
}): Record<string, unknown> {
  const provenance = provenanceForIngest(input);
  const raw: Record<string, unknown> = { ...input.item, provenance };
  const contentHash = exactContentHash([
    input.item.sourceId,
    input.item.id,
    input.item.sourceUrl,
    input.item.title,
    input.item.summary,
    input.item.publishedAt ?? "",
  ].join("\n"));
  return {
    source_id: input.sourceRowId,
    external_id: input.item.id,
    url: input.item.sourceUrl,
    title: input.item.title,
    author: input.item.author ?? null,
    publisher: input.item.attribution.sourceName,
    published_at: validTimestamp(input.item.publishedAt) ?? null,
    fetched_at: validTimestamp(input.item.fetchedAt) ?? input.now.toISOString(),
    summary: input.item.summary,
    raw,
    rights: {
      licence: input.item.licence,
      license: input.item.licence,
      attribution: input.item.attribution,
      reuseAllowed: input.item.reuseAllowed,
      reuse_allowed: input.item.reuseAllowed,
      usageConstraints: input.item.usageConstraints,
      termsUrl: input.termsUrl ?? input.item.licence.url ?? null,
      termsCheckedAt: input.termsCheckedAt,
      rawHash: input.item.rawHash,
      cache: input.item.cache ?? null,
      provenance,
    },
    content_hash: contentHash,
    status: "verified",
  };
}

interface IngestContext {
  jobId: string;
  accountId: string;
  payload: Record<string, unknown>;
  input: Record<string, unknown>;
  now: Date;
}

async function ingestFailure(
  deps: WorkerDeps,
  context: IngestContext,
  httpStatus: number,
  code: string,
  detail: string,
): Promise<EditorialEndpointResult> {
  const safeDetail = redactSecretMaterial(detail, deps.env);
  await safeComplete(deps.store, context.jobId, "failed", `${code}: ${safeDetail}`);
  return { status: httpStatus, body: { ok: false, error: code, detail: safeDetail } };
}

async function runIngestion(deps: WorkerDeps, context: IngestContext): Promise<EditorialEndpointResult> {
  const { store } = deps;
  const identifiers = ingestIdentifiers(context.payload, context.input);
  if (!identifiers.adapterId) {
    return ingestFailure(deps, context, 422, "invalid_ingest_source", "payload must identify a registry adapter with adapterId, registrySourceId, sourceId or source");
  }
  const definition = sourceRegistryById.get(identifiers.adapterId);
  if (!definition) {
    return ingestFailure(deps, context, 422, "unknown_source_adapter", `no registry adapter exists for ${identifiers.adapterId}`);
  }

  try {
    const sourceRow = identifiers.sourceRowId
      ? await store.getEditorialSourceById(identifiers.sourceRowId)
      : identifiers.sourceKey
        ? await store.getEditorialSourceByKey(identifiers.sourceKey)
        : undefined;
    if (!sourceRow) {
      return ingestFailure(deps, context, 404, "editorial_source_not_found", "the editorial_sources row identified by the ingest payload does not exist");
    }
    if (sourceRow.enabled !== true || sourceRow.state !== "configured") {
      return ingestFailure(deps, context, 503, "unconfigured", `editorial source ${sourceRow.key} is not enabled in a configured state`);
    }

    const runtimeEnv = { ...deps.env };
    const runtime: AdapterRuntime = {
      env: runtimeEnv,
      now: () => context.now,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    };
    const adapter = deps.adapterFactory
      ? deps.adapterFactory(identifiers.adapterId, runtime)
      : createSourceAdapter(identifiers.adapterId as RegistryAdapterId, runtime) as unknown as SourceAdapter<unknown>;
    const auth = adapter.authState(runtimeEnv);
    if (!auth.configured) {
      return ingestFailure(deps, context, 503, "unconfigured", `${identifiers.adapterId} adapter is unconfigured: ${auth.reason ?? "missing configuration"}`);
    }

    const merged = { ...context.input, ...context.payload };
    const queryRecord = asRecord(merged.query);
    const query = Object.keys(queryRecord).length > 0 ? queryRecord : undefined;
    const editorialDate = validDateString(merged.editorialDate) ? String(merged.editorialDate) : editorialDateForInstant(context.now);
    const fetched = adapterResultSchema.parse(await adapter.fetchItems(query, {
      now: context.now.toISOString(),
      editorialDate,
      env: runtimeEnv,
    }));

    const upserted: { id: string; externalId: string; inserted: boolean; reuseAllowed: boolean }[] = [];
    const validationSkipped: { id: string; reason: string }[] = [];
    for (const item of fetched.items) {
      if (!validTimestamp(item.fetchedAt)) {
        validationSkipped.push({ id: item.id, reason: "invalid fetchedAt timestamp" });
        continue;
      }
      const row = sourceItemDatabaseRow({
        item,
        sourceRowId: sourceRow.id,
        sourceKey: sourceRow.key,
        adapterId: identifiers.adapterId,
        jobId: context.jobId,
        accountId: context.accountId,
        query,
        now: context.now,
        termsUrl: sourceRow.terms_url ?? definition.termsUrl,
        termsCheckedAt: definition.dateChecked,
      });
      const outcome = await store.upsertSourceItem(row);
      upserted.push({ id: outcome.id, externalId: item.id, inserted: outcome.inserted, reuseAllowed: item.reuseAllowed });
    }

    await safeComplete(store, context.jobId, "succeeded");
    return {
      status: 200,
      body: {
        ok: true,
        jobId: context.jobId,
        source: {
          adapterId: identifiers.adapterId,
          editorialSourceId: sourceRow.id,
          editorialSourceKey: sourceRow.key,
        },
        upsertedCount: upserted.length,
        insertedCount: upserted.filter((item) => item.inserted).length,
        updatedCount: upserted.filter((item) => !item.inserted).length,
        items: upserted,
        skipped: [...fetched.skipped, ...validationSkipped],
        fallback: fetched.fallback,
        cache: fetched.cache ?? null,
        rateLimit: fetched.rateLimit,
        health: fetched.health,
        metadata: {
          editorialDate,
          query: metadataSafeValue(query) ?? {},
          rightsRejectedCount: fetched.skipped.length,
        },
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "source ingestion failed";
    const code = error instanceof AdapterConfigurationError ? "unconfigured" : "ingest_failed";
    return ingestFailure(deps, context, error instanceof AdapterConfigurationError ? 503 : 502, code, message);
  }
}

function positiveIntegerValue(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseClock(value: unknown): { hour: number; minute: number } | undefined {
  if (typeof value === "string") {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return undefined;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? { hour, minute } : undefined;
  }
  const record = asRecord(value);
  const hour = positiveIntegerValue(record.hour) ?? (record.hour === 0 ? 0 : undefined);
  const minute = positiveIntegerValue(record.minute) ?? (record.minute === 0 ? 0 : undefined);
  if (hour === undefined || minute === undefined || hour > 23 || minute > 59) return undefined;
  return { hour, minute };
}

function clockMinutes(clock: { hour: number; minute: number }): number {
  return clock.hour * 60 + clock.minute;
}

function clockFromMinutes(minutes: number): { hour: number; minute: number } {
  return { hour: Math.floor(minutes / 60) % 24, minute: minutes % 60 };
}

function scheduleCadenceTimes(cadence: Record<string, unknown>): { hour: number; minute: number }[] {
  const kind = firstText(cadence.kind, cadence.type) ?? "fixed_times";
  if (kind === "interval" || kind === "windowed_series") {
    const rawTimes = Array.isArray(cadence.times) ? cadence.times : [];
    const start = parseClock(cadence.start) ?? parseClock(rawTimes[0]);
    const interval = positiveIntegerValue(cadence.intervalMinutes) ?? positiveIntegerValue(cadence.interval_minutes);
    if (!start || !interval) throw new Error("interval cadence requires start and interval minutes");
    const end = parseClock(cadence.end);
    const requested = positiveIntegerValue(cadence.occurrences)
      ?? positiveIntegerValue(cadence.count)
      ?? positiveIntegerValue(cadence.posts_per_day)
      ?? positiveIntegerValue(cadence.posts_per_day_max)
      ?? 24;
    const times: { hour: number; minute: number }[] = [];
    const startMinutes = clockMinutes(start);
    const endMinutes = end ? clockMinutes(end) : undefined;
    for (let index = 0; index < Math.min(24, requested); index += 1) {
      const minutes = startMinutes + index * interval;
      if (endMinutes !== undefined && minutes > endMinutes) break;
      if (minutes >= 24 * 60) break;
      times.push(clockFromMinutes(minutes));
    }
    if (times.length === 0) throw new Error("interval cadence produced no times");
    return times;
  }

  if (Array.isArray(cadence.times)) {
    const times = cadence.times.map(parseClock).filter((time): time is { hour: number; minute: number } => Boolean(time));
    if (times.length > 0) return [...new Map(times.map((time) => [`${time.hour}:${time.minute}`, time])).values()];
  }
  const single = parseClock(cadence.time) ?? parseClock(cadence.start);
  if (single) return [single];
  throw new Error("fixed-time cadence requires time or times");
}

interface PlannedSlot {
  editorialDate: string;
  localTime: string;
  publishAt: Date;
  sequence: number;
}

function isoDayOfWeekForEditorialDate(editorialDate: string): number {
  const parts = parseEditorialDate(editorialDate);
  const day = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12)).getUTCDay();
  return day === 0 ? 7 : day;
}

function slotsForSchedule(schedule: EditorialScheduleRow, account: EditorialAccountRow, editorialDate: string): PlannedSlot[] {
  if (schedule.days_of_week && schedule.days_of_week.length > 0 && !schedule.days_of_week.includes(isoDayOfWeekForEditorialDate(editorialDate))) {
    return [];
  }
  const cadence = Object.keys(schedule.cadence).length > 0 ? schedule.cadence : account.cadence;
  const timezone = nonEmptyString(schedule.timezone) ?? nonEmptyString(account.timezone) ?? "America/New_York";
  const date = parseEditorialDate(editorialDate);
  return scheduleCadenceTimes(cadence).map((time, index) => ({
    editorialDate,
    localTime: `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`,
    publishAt: zonedTimeToUtc({ ...date, hour: time.hour, minute: time.minute }, timezone),
    sequence: index,
  }));
}

function scheduleWindowActive(schedule: EditorialScheduleRow, now: Date): boolean {
  const validFrom = Date.parse(schedule.valid_from);
  if (!Number.isNaN(validFrom) && validFrom > now.getTime()) return false;
  const validUntil = schedule.valid_until ? Date.parse(schedule.valid_until) : Number.NaN;
  if (!Number.isNaN(validUntil) && validUntil <= now.getTime()) return false;
  return true;
}

function plannedKey(prefix: "edgen" | "edhor", parts: readonly string[]): string {
  const unambiguous = parts.map((part) => `${String(part.length).padStart(4, "0")}${part}`).join("");
  return `${prefix}_${exactContentHash(unambiguous).slice(0, 32)}`;
}

function plannedJobFreshness(publishAt: Date): Date {
  return new Date(publishAt.getTime() + 3 * 3_600_000);
}

function plannedRunAt(publishAt: Date, now: Date, leadMinutes: number): Date {
  const lead = Math.max(0, leadMinutes) * 60_000;
  const planned = new Date(publishAt.getTime() - lead);
  return planned.getTime() < now.getTime() ? now : planned;
}

interface PlanContext {
  jobId: string;
  accountId: string;
  payload: Record<string, unknown>;
  input: Record<string, unknown>;
  now: Date;
}

async function runPlanning(deps: WorkerDeps, context: PlanContext): Promise<EditorialEndpointResult> {
  const { store } = deps;
  const merged = { ...context.input, ...context.payload };
  const scopeText = (firstText(merged.scope, merged.planScope, merged.plan_scope) ?? "account").toLowerCase();
  const networkScope = scopeText === "network" || scopeText === "all" || merged.network === true;
  const [schedules, accounts, sourceRows] = await Promise.all([
    store.listActiveSchedules(),
    store.listAccounts(),
    store.listRecentSourceItems(100),
  ]);
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const verifiedItems = sourceRows.filter((row) => row.status === "verified");
  const sourceItemIds = verifiedItems.map((row) => row.id).slice(0, 20);
  const enqueued: Record<string, unknown>[] = [];
  const duplicates: Record<string, unknown>[] = [];
  const failures: Record<string, unknown>[] = [];
  const skipped: Record<string, unknown>[] = [];

  for (const schedule of schedules) {
    if (!networkScope && schedule.account_id !== context.accountId) continue;
    const account = accountById.get(schedule.account_id);
    if (!account) {
      skipped.push({ scheduleId: schedule.id, accountId: schedule.account_id, reason: "account_missing" });
      continue;
    }
    if (account.status !== "active") {
      skipped.push({ scheduleId: schedule.id, accountId: account.id, reason: "account_not_active", accountStatus: account.status });
      continue;
    }
    if (emergencyStopped(account.metadata, account.config)) {
      skipped.push({ scheduleId: schedule.id, accountId: account.id, reason: "emergency_stop" });
      continue;
    }
    if (!scheduleWindowActive(schedule, context.now)) {
      skipped.push({ scheduleId: schedule.id, accountId: account.id, reason: "outside_valid_window" });
      continue;
    }

    const timezone = nonEmptyString(schedule.timezone) ?? nonEmptyString(account.timezone) ?? "America/New_York";
    const editorialDate = validDateString(merged.editorialDate) ? String(merged.editorialDate) : editorialDateForInstant(context.now, timezone);
    let slots: PlannedSlot[];
    try {
      slots = slotsForSchedule(schedule, account, editorialDate);
    } catch (error) {
      skipped.push({
        scheduleId: schedule.id,
        accountId: account.id,
        reason: "invalid_cadence",
        detail: error instanceof Error ? error.message.slice(0, 200) : "invalid cadence",
      });
      continue;
    }
    if (slots.length === 0) {
      skipped.push({ scheduleId: schedule.id, accountId: account.id, editorialDate, reason: "no_slot_for_day" });
      continue;
    }

    const cadenceCap = positiveIntegerValue(schedule.cadence.posts_per_day) ?? positiveIntegerValue(schedule.cadence.posts_per_day_max);
    const cap = Math.min(
      positiveIntegerValue(schedule.max_posts_per_day) ?? 1,
      positiveIntegerValue(account.max_posts_per_day) ?? 24,
      cadenceCap ?? 24,
      24,
    );
    const cappedSlots = slots.slice(0, cap);
    const packageAccount = packageAccountForHandle(account.handle);
    if (!packageAccount) {
      skipped.push({ scheduleId: schedule.id, accountId: account.id, reason: "unknown_account_handle" });
      continue;
    }
    const isHoroscope = packageAccount.handle === "@dvntcosmic";
    if (!isHoroscope && verifiedItems.length === 0) {
      skipped.push({ scheduleId: schedule.id, accountId: account.id, editorialDate, reason: "no_verified_source_items" });
      continue;
    }

    const slotsToPlan = isHoroscope ? cappedSlots.slice(0, 1) : cappedSlots;
    for (const slot of slotsToPlan) {
      const freshUntil = plannedJobFreshness(slot.publishAt);
      if (freshUntil.getTime() <= context.now.getTime()) {
        skipped.push({ scheduleId: schedule.id, accountId: account.id, editorialDate, localTime: slot.localTime, reason: "publish_at_expired" });
        continue;
      }
      const leadDefault = isHoroscope ? 60 : 15;
      const leadMinutes = positiveIntegerValue(merged.generationLeadMinutes) ?? positiveIntegerValue(merged.generation_lead_minutes) ?? leadDefault;
      const runAt = plannedRunAt(slot.publishAt, context.now, leadMinutes);
      const keyParts = [account.id, schedule.id, editorialDate, slot.localTime, String(slot.sequence), isHoroscope ? "horoscope" : "generate"];
      const idempotencyKey = plannedKey(isHoroscope ? "edhor" : "edgen", keyParts);
      const jobPayload = {
        editorialDate,
        scheduleId: schedule.id,
        slotKey: `${schedule.id}:${editorialDate}:${slot.localTime}:${slot.sequence}`,
        localTime: slot.localTime,
        sequence: slot.sequence,
        targetPublishAt: slot.publishAt.toISOString(),
        plannedByJobId: context.jobId,
        sourceItemIds: isHoroscope ? [] : sourceItemIds,
        planning: {
          scope: networkScope ? "network" : "account",
          sourceAssignment: "unassigned_global_verified_items",
        },
      };
      const row = {
        account_id: account.id,
        content_id: null,
        schedule_id: schedule.id,
        job_type: isHoroscope ? "horoscope_generate" : "generate",
        status: "pending",
        run_at: runAt.toISOString(),
        publish_at: slot.publishAt.toISOString(),
        fresh_until: freshUntil.toISOString(),
        expires_at: freshUntil.toISOString(),
        idempotency_key: idempotencyKey,
        payload: jobPayload,
        input: {
          editorialDate,
          scheduleId: schedule.id,
          targetPublishAt: slot.publishAt.toISOString(),
        },
        priority: 100,
      };
      try {
        const outcome = await store.insertJob(row);
        const summary = {
          jobType: row.job_type,
          idempotencyKey,
          accountId: account.id,
          scheduleId: schedule.id,
          editorialDate,
          localTime: slot.localTime,
          runAt: row.run_at,
          publishAt: row.publish_at,
          freshUntil: row.fresh_until,
        };
        if (outcome.inserted) enqueued.push(summary);
        else duplicates.push(summary);
      } catch (error) {
        failures.push({
          accountId: account.id,
          scheduleId: schedule.id,
          editorialDate,
          localTime: slot.localTime,
          error: error instanceof Error ? error.message.slice(0, 200) : "job insert failed",
        });
      }
    }
  }

  await safeComplete(store, context.jobId, failures.length > 0 ? "failed" : "succeeded");
  return {
    status: failures.length > 0 ? 502 : 200,
    body: {
      ok: failures.length === 0,
      jobId: context.jobId,
      planned: {
        enqueuedCount: enqueued.length,
        duplicateCount: duplicates.length,
        failureCount: failures.length,
        enqueued,
        duplicates,
        failures,
      },
      skipped,
      metadata: {
        scope: networkScope ? "network" : "account",
        verifiedSourceItemCount: verifiedItems.length,
        sourceItemIds,
        limitations: [
          "schedule_to_source_assignment_absent: generation jobs are planned from globally verified source items rather than account-assigned sources",
          "horoscope_generate jobs use computed local sky facts and do not require verified source items",
        ],
      },
    },
  };
}

export async function executeWorkerJob(deps: WorkerDeps, input: DispatcherBody): Promise<EditorialEndpointResult> {
  const { store } = deps;
  const now = deps.now ?? new Date();

  const job = await store.getJob(input.jobId);
  if (!job) return { status: 404, body: { ok: false, error: "job_not_found" } };
  if (job.idempotency_key !== input.idempotencyKey) {
    return { status: 409, body: { ok: false, error: "idempotency_mismatch" } };
  }
  if (job.job_type === "publish") {
    return { status: 409, body: { ok: false, error: "use_editorial_publisher", detail: "publish jobs must run through the editorial-publisher endpoint" } };
  }
  if (job.status === "succeeded") {
    return { status: 200, body: { ok: true, alreadyProcessed: true, jobId: job.id } };
  }
  if (!["horoscope_generate", "generate", "ingest", "plan"].includes(job.job_type)) {
    return { status: 422, body: { ok: false, error: "unsupported_job_type", jobType: job.job_type } };
  }

  let systemSettings: EditorialSystemSettingsRow | undefined;
  try {
    systemSettings = await store.getSystemSettings();
  } catch {
    await safeComplete(store, job.id, "failed", "editorial system settings unavailable");
    return { status: 503, body: { ok: false, error: "system_settings_unavailable" } };
  }
  if (!systemSettings) {
    await safeComplete(store, job.id, "failed", "editorial system settings row missing");
    return { status: 503, body: { ok: false, error: "system_settings_unavailable" } };
  }
  if (systemSettings.emergency_stop === true) {
    await safeComplete(store, job.id, "cancelled", "global emergency stop engaged");
    return { status: 423, body: { ok: false, error: "emergency_stop" } };
  }
  const paidGenerationJob = job.job_type === "horoscope_generate" || job.job_type === "generate" || job.job_type === "plan";
  if (paidGenerationJob && systemSettings.paid_generation_enabled !== true) {
    await safeComplete(store, job.id, "cancelled", "paid generation disabled");
    return { status: 423, body: { ok: false, error: "paid_generation_disabled" } };
  }

  if (job.content_id) {
    const linkedContent = await store.getContent(job.content_id);
    if (!linkedContent) {
      await safeComplete(store, job.id, "failed", "linked content row missing");
      return { status: 404, body: { ok: false, error: "content_not_found" } };
    }
    if (linkedContent.account_id !== job.account_id) {
      await safeComplete(store, job.id, "failed", "linked content belongs to a different account");
      return { status: 409, body: { ok: false, error: "content_account_mismatch" } };
    }
  }

  const accountRow = await store.getAccount(job.account_id);
  if (!accountRow) {
    await safeComplete(store, job.id, "failed", "account row missing");
    return { status: 404, body: { ok: false, error: "account_not_found" } };
  }
  if (accountRow.status !== "active") {
    await safeComplete(store, job.id, "cancelled", `account ${accountRow.status}`);
    return { status: 409, body: { ok: false, error: "account_not_active", accountStatus: accountRow.status } };
  }
  if (emergencyStopped(accountRow.metadata, accountRow.config)) {
    await safeComplete(store, job.id, "cancelled", "emergency stop engaged");
    return { status: 409, body: { ok: false, error: "emergency_stop" } };
  }
  const account = packageAccountForHandle(accountRow.handle);
  if (!account) {
    await safeComplete(store, job.id, "failed", "no package account config for handle");
    return { status: 422, body: { ok: false, error: "unknown_account_handle" } };
  }

  const generate = deps.generateStructured ?? (generateStructuredObject as unknown as StructuredGenerate);
  const generationJob = job.job_type === "horoscope_generate" || job.job_type === "generate";
  const providerConfigured = modelProviderConfigured(deps.env);
  if (generationJob && !providerConfigured) {
    // Fail closed. Missing keys mean no generation, ever, and no fabricated filler.
    await safeComplete(store, job.id, "failed", "unconfigured: model provider keys missing");
    return { status: 503, body: { ok: false, error: "unconfigured", detail: "model provider keys are not configured" } };
  }

  try {
    await store.markJobRunning(job.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "job could not be marked running";
    await safeComplete(store, job.id, "failed", message.slice(0, 500));
    return { status: 409, body: { ok: false, error: "job_not_runnable", detail: message.slice(0, 200) } };
  }

  try {
    if (job.job_type === "horoscope_generate") {
      return await runHoroscopeGeneration(deps, generate, {
        jobId: job.id,
        accountId: job.account_id,
        payload: job.payload,
        account,
        approvalMode: accountRow.approval_mode,
        now,
      });
    }
    if (job.job_type === "ingest") {
      return await runIngestion(deps, {
        jobId: job.id,
        accountId: job.account_id,
        payload: job.payload,
        input: job.input,
        now,
      });
    }
    if (job.job_type === "plan") {
      return await runPlanning(deps, {
        jobId: job.id,
        accountId: job.account_id,
        payload: job.payload,
        input: job.input,
        now,
      });
    }
    return await runSourceGeneration(deps, generate, {
      jobId: job.id,
      accountId: job.account_id,
      account,
      approvalMode: accountRow.approval_mode,
      generationIdempotencyKey: job.idempotency_key,
      linkedContentId: job.content_id,
      generationPayload: job.payload,
      jobPublishAt: job.publish_at,
      now,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "generation failed";
    await safeComplete(store, job.id, "failed", message.slice(0, 500));
    return { status: 500, body: { ok: false, error: "generation_failed" } };
  }
}

interface JobContext {
  jobId: string;
  accountId: string;
  account: EditorialAccountConfig;
  approvalMode: string;
  generationIdempotencyKey?: string;
  linkedContentId?: string | null;
  generationPayload?: Record<string, unknown>;
  jobPublishAt?: string | null;
  now: Date;
}

function horoscopeHashtags(sign: string): string {
  const label = sign.slice(0, 1).toUpperCase() + sign.slice(1).toLowerCase();
  return `#${label} #DailyHoroscope #Horoscope #DVNTCosmic`;
}

async function runHoroscopeGeneration(
  deps: WorkerDeps,
  generate: StructuredGenerate,
  context: JobContext & { payload: Record<string, unknown> },
): Promise<EditorialEndpointResult> {
  const { store } = deps;
  const editorialDate = typeof context.payload.editorialDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(context.payload.editorialDate)
    ? context.payload.editorialDate
    : editorialDateForInstant(context.now);
  const requestedSign = typeof context.payload.sign === "string" ? context.payload.sign.toLowerCase() : undefined;

  const skyFacts = computeLocalSkyFacts(editorialDate);
  const retrogrades = skyFacts.retrogradeBodies.length > 0 ? skyFacts.retrogradeBodies.join(", ") : "none";
  const config = generationConfigFromEnv(deps.env);
  const system = buildEditorialSystemPrompt({
    account: context.account,
    task: [
      `Write the complete daily horoscope batch for all 12 zodiac signs for ${editorialDate}.`,
      `Computed sky facts, which are authoritative: moon phase ${skyFacts.moonPhaseDegrees.toFixed(1)} degrees; retrograde bodies: ${retrogrades}.`,
      "Never contradict these computed facts. Label astrology as entertainment in every disclosure.",
      buildJsonOutputInstruction("horoscope_batch"),
    ].join(" "),
    editorialDate,
    memoryNotes: [],
  });

  const generated = await generate({
    config,
    schema: horoscopeBatchOutputSchema,
    options: { system, prompt: "Produce the 12 sign horoscope batch now.", temperature: 0.9, maxOutputTokens: 8000, schemaName: "horoscope_batch" },
  });

  const orderCheck = validateGeneratedSignOrder(generated.output.signs);
  if (!orderCheck.valid) throw new Error(`horoscope sign order invalid: ${orderCheck.failures.join("; ")}`);

  const batchHash = exactContentHash(`${editorialDate}|${generated.output.signs.map((sign) => sign.dailyReading).join("|")}`);

  const contentIdBySign = new Map<string, string>();
  const renderJobsBySign = new Map<string, { enqueued: boolean; error?: string; skipped?: string }>();
  for (const signOutput of generated.output.signs) {
    const shouldWriteContent = requestedSign ? signOutput.sign === requestedSign : true;
    let contentId: string | undefined;
    if (shouldWriteContent) {
      const manual = context.approvalMode === "manual" || context.approvalMode === "manual_always";
      const slot = horoscopeSlotForSign(context.accountId, editorialDate, signOutput.sign);
      const slotPublishAtIso = slot ? slot.publishAt.toISOString() : undefined;
      let status = manual ? "review" : "approved";
      let approvalRequired = manual;
      const existing = await store.findContentByDateSign(context.accountId, editorialDate, signOutput.sign);
      if (existing) {
        // Retry convergence: never duplicate the content row. If the row
        // exists without its publish slot, repair the schedule; the render
        // job insert below is idempotent on the same deterministic key.
        contentId = existing;
        const existingRow = await store.getContent(existing);
        if (existingRow) {
          if (existingRow.account_id !== context.accountId) {
            throw new Error("existing horoscope content belongs to a different account");
          }
          status = existingRow.status;
          approvalRequired = existingRow.approval_required;
          if (!existingRow.publish_at && slotPublishAtIso) {
            await store.updateContent(existing, { publish_at: slotPublishAtIso });
          }
        }
      } else {
        contentId = await store.insertContent({
          account_id: context.accountId,
          editorial_date: editorialDate,
          sign: signOutput.sign,
          kind: "horoscope",
          title: signOutput.headline,
          body: [
            signOutput.dailyReading,
            `Love: ${signOutput.love}`,
            `Career and money: ${signOutput.careerAndMoney}`,
            signOutput.closingLine,
            horoscopeHashtags(signOutput.sign),
          ].join("\n\n"),
          summary: signOutput.todaysEnergy,
          status,
          source_policy: "entertainment",
          approval_required: approvalRequired,
          publish_at: slotPublishAtIso ?? null,
          render_state: "pending",
          metadata: {
            aiImageOptIn: true,
            altText: `${signOutput.sign} daily horoscope card for ${editorialDate}: ${signOutput.headline}`,
            horoscope: signOutput,
            model: generated.usage.model,
          },
        });
      }
      contentIdBySign.set(signOutput.sign, contentId);

      // Approval is never bypassed: review or rejected content renders nothing.
      if (status === "approved" && !approvalRequired) {
        const renderRow = buildRenderJobRow({
          accountId: context.accountId,
          contentId,
          now: context.now,
          sign: signOutput.sign,
          targetPublishAt: slot?.publishAt,
        });
        const outcome = await tryEnqueueJob(store, renderRow);
        renderJobsBySign.set(signOutput.sign, outcome);
      } else {
        renderJobsBySign.set(signOutput.sign, { enqueued: false, skipped: status });
      }
    }

    await store.upsertHoroscope({
      account_id: context.accountId,
      content_id: contentId ?? null,
      editorial_date: editorialDate,
      sign: signOutput.sign,
      status: "generated",
      sky_facts: skyFacts as unknown as Record<string, unknown>,
      source_crosscheck: { batchHash },
      model: generated.usage.model,
      fact_hash: batchHash,
    });
  }

  await recordUsage(store, { accountId: context.accountId, jobId: context.jobId, usage: [generated.usage] });
  // memory_kind is constrained by the editorial schema to fact, style,
  // preference, incident, source or correction.
  await store.writeMemory({
    account_id: context.accountId,
    memory_kind: "fact",
    key: `horoscope batch ${editorialDate}`,
    value: { text: `Horoscope batch written for ${editorialDate}`, batchHash },
    confidence: 1,
    status: "active",
  });
  await safeComplete(store, context.jobId, "succeeded");

  return {
    status: 200,
    body: {
      ok: true,
      jobId: context.jobId,
      editorialDate,
      signs: generated.output.signs.map((sign) => sign.sign),
      contentIds: Object.fromEntries(contentIdBySign),
      renderJobs: Object.fromEntries(renderJobsBySign),
      batchHash,
    },
  };
}

async function existingSourceGenerationResult(
  deps: WorkerDeps,
  context: JobContext,
): Promise<EditorialEndpointResult | undefined> {
  const { store } = deps;
  const keyedContentId = context.generationIdempotencyKey
    ? await store.findContentByGenerationKey(context.accountId, context.generationIdempotencyKey)
    : undefined;
  const contentId = keyedContentId ?? context.linkedContentId ?? undefined;
  if (!contentId) return undefined;

  const content = await store.getContent(contentId);
  if (!content) return undefined;
  if (content.account_id !== context.accountId) {
    throw new Error("existing generation content belongs to a different account");
  }

  const metadataRecord = asRecord(content.metadata.record);
  const embeddedSources = Array.isArray(metadataRecord.sources) ? metadataRecord.sources : [];
  const metadataSourceIds = Array.isArray(content.metadata.sourceItemIds) ? content.metadata.sourceItemIds : [];
  const sourceIds = [...new Set([
    ...metadataSourceIds.filter((value): value is string => typeof value === "string" && value.length > 0),
    ...embeddedSources.map((value) => {
      const source = asRecord(value);
      return typeof source.id === "string" && source.id.length > 0 ? source.id : undefined;
    }).filter((value): value is string => Boolean(value)),
  ])];
  for (const [index, sourceId] of sourceIds.entries()) {
    await store.insertContentSource({
      content_id: content.id,
      source_item_id: sourceId,
      usage_type: index === 0 ? "primary" : "cross_check",
      position: index + 1,
    });
  }

  let renderOutcome: { enqueued: boolean; error?: string; skipped?: string; alreadyExists?: boolean };
  if (content.status === "approved" && !content.approval_required) {
    const inserted = await tryEnqueueJob(store, buildRenderJobRow({
      accountId: context.accountId,
      contentId: content.id,
      now: context.now,
    }));
    renderOutcome = inserted;
  } else {
    renderOutcome = { enqueued: false, skipped: content.status };
  }

  await safeComplete(store, context.jobId, "succeeded");
  const record = asRecord(content.metadata.record);
  const moderation = asRecord(record.moderation);
  return {
    status: 200,
    body: {
      ok: true,
      jobId: context.jobId,
      contentId: content.id,
      status: content.status,
      ...(typeof moderation.decision === "string" ? { moderation: moderation.decision } : {}),
      renderJob: renderOutcome,
      reusedContent: true,
    },
  };
}

async function runSourceGeneration(
  deps: WorkerDeps,
  generate: StructuredGenerate,
  context: JobContext,
): Promise<EditorialEndpointResult> {
  const { store } = deps;
  const existing = await existingSourceGenerationResult(deps, context);
  if (existing) return existing;

  const rows = await store.listRecentSourceItems(25);
  const items = rows.map(sourceItemFromRow).filter((item): item is SourceItem => Boolean(item));
  if (items.length === 0) {
    // No verified input means no post. Fabricating filler is forbidden.
    await safeComplete(store, context.jobId, "failed", "unconfigured: no verified source items available");
    return { status: 503, body: { ok: false, error: "unconfigured", detail: "no verified source items available" } };
  }

  const memoryRows = await store.listMemory(context.accountId);
  const memory = memoryStateFromRows(context.accountId, memoryRows);
  const generationPayload = asRecord(context.generationPayload);
  const editorialDate = validDateString(generationPayload.editorialDate) ? String(generationPayload.editorialDate) : editorialDateForInstant(context.now);
  const selected = await selectCandidate({ items, memory, now: context.now });
  if (!selected) {
    await safeComplete(store, context.jobId, "failed", "no eligible source item after dedupe");
    return { status: 200, body: { ok: true, jobId: context.jobId, skipped: "no_eligible_source_item" } };
  }

  const targetPublishAt = validTimestamp(nonEmptyString(generationPayload.targetPublishAt))
    ?? validTimestamp(nonEmptyString(context.jobPublishAt));
  const slot = {
    key: nonEmptyString(generationPayload.slotKey) ?? `${context.accountId}:${editorialDate}:worker`,
    editorialDate,
    localTime: nonEmptyString(generationPayload.localTime) ?? "00:00",
    publishAt: targetPublishAt ? new Date(targetPublishAt) : context.now,
    sequence: positiveIntegerValue(generationPayload.sequence) ?? 0,
  };
  const system = buildEditorialSystemPrompt({
    account: context.account,
    task: `Write one original post. ${buildJsonOutputInstruction("generated_post")}`,
    editorialDate,
    memoryNotes: memory.topics.slice(0, 10).map((entry) => entry.value),
    sources: [{ reference: selected.item.source, text: selected.item.text }],
  });

  const written = await generate({
    config: generationConfigFromEnv(deps.env),
    schema: generatedPostSchema,
    options: { system, prompt: "Produce the structured editorial post now.", temperature: 0.8, maxOutputTokens: 4000, schemaName: "generated_post" },
  });

  const selectedRow = rows.find((row) => row.id === selected.item.source.id);
  const sources = sourceReferencesForItem(selected.item);
  const verification = verifyGeneratedPost(written.output, sources, context.account);
  const moderation = moderateDeterministic({
    account: context.account,
    post: written.output,
    sources,
    media: [],
    factualConsistency: verification.checks,
    classification: classificationFromSourceRow(selectedRow),
    now: context.now,
  });
  const adultSafety = assessAdultSafety({
    account: context.account,
    post: written.output,
    moderation,
    sourceRow: selectedRow,
  });

  const manual = context.approvalMode === "manual" || context.approvalMode === "manual_always" || moderation.decision === "manual" || adultSafety.required;
  const dbStatus = moderation.decision === "refuse" ? "rejected" : manual ? "review" : "approved";
  const exactHash = exactContentHash(`${written.output.headline}\n${written.output.caption}\n${written.output.summary}`);
  const contentKind = generatedContentKind(context.account);
  const classificationFields = adultSafety.required
    ? {
        classification: "after_dark",
        is_nsfw: true,
        visibility: "followers",
        sensitive: true,
      }
    : classificationFieldsForKind(contentKind);
  const contentId = await store.insertContent({
    account_id: context.accountId,
    editorial_date: editorialDate,
    sign: null,
    kind: contentKind,
    ...classificationFields,
    title: written.output.headline,
    body: written.output.caption,
    summary: written.output.summary,
    status: dbStatus,
    source_policy: "verified-sources",
    approval_required: manual,
    publish_at: targetPublishAt ?? null,
    render_state: dbStatus === "rejected" ? "failed" : "pending",
    generation_operation_key: context.generationIdempotencyKey ?? null,
    metadata: {
      altText: written.output.altText,
      generationIdempotencyKey: context.generationIdempotencyKey ?? null,
      generationJobId: context.jobId,
      plannedSlot: {
        key: slot.key,
        localTime: slot.localTime,
        publishAt: slot.publishAt.toISOString(),
        sequence: slot.sequence,
      },
      adultSafety,
      sourceReferences: sources,
      sourceItemIds: sources.map((source) => source.id),
      record: {
        post: written.output,
        sources,
        usage: [written.usage],
        exactHash,
        verification: { valid: verification.valid, failures: verification.failures },
        moderation,
      },
    },
  });

  for (const [index, source] of sources.entries()) {
    await store.insertContentSource({
      content_id: contentId,
      source_item_id: source.id,
      usage_type: index === 0 ? "primary" : "cross_check",
      position: index + 1,
    });
  }

  await recordUsage(store, { accountId: context.accountId, jobId: context.jobId, contentId, usage: [written.usage] });
  await store.writeMemory({
    account_id: context.accountId,
    memory_kind: "fact",
    key: written.output.headline.toLowerCase().slice(0, 120),
    value: { text: written.output.headline },
    confidence: 1,
    status: "active",
    source_content_id: contentId,
  });

  // Chain exactly one render job for approved content. Review or rejected
  // content stops here; approval is never bypassed by automation.
  let renderOutcome: { enqueued: boolean; error?: string; skipped?: string };
  if (dbStatus === "approved" && !manual) {
    renderOutcome = await tryEnqueueJob(store, buildRenderJobRow({
      accountId: context.accountId,
      contentId,
      now: context.now,
    }));
  } else {
    renderOutcome = { enqueued: false, skipped: dbStatus };
  }

  await safeComplete(store, context.jobId, "succeeded");

  return {
    status: 200,
    body: {
      ok: true,
      jobId: context.jobId,
      contentId,
      status: dbStatus,
      moderation: moderation.decision,
      renderJob: renderOutcome,
    },
  };
}

