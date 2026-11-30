import type { EditorialAccountConfig } from "@dvnt/editorial/accounts";
import { editorialAccounts } from "@dvnt/editorial/accounts";
import { buildEditorialSystemPrompt, buildJsonOutputInstruction } from "@dvnt/editorial/prompts";
import { computeLocalSkyFacts, validateGeneratedSignOrder } from "@dvnt/editorial/horoscope";
import { editorialDateForInstant } from "@dvnt/editorial/time";
import { exactContentHash } from "@dvnt/editorial/dedupe";
import { selectCandidate, verifyGeneratedPost, sourceReferencesForItem } from "@dvnt/editorial/pipeline";
import type { SourceItem } from "@dvnt/editorial/pipeline";
import { moderateDeterministic } from "@dvnt/editorial/moderation";
import { createEmptyAccountMemory, writeMemoryEntry } from "@dvnt/editorial/memory";
import type { AccountMemoryState } from "@dvnt/editorial/memory";
import type { SourceReference, ModelUsageCost } from "@dvnt/editorial/schemas";
import { generatedPostSchema, horoscopeBatchOutputSchema, sourceReferenceSchema } from "@dvnt/editorial/schemas";
import { generationConfigFromEnv, generateStructuredObject } from "@dvnt/editorial/generation";
import type { GenerationProviderConfig, GenerationSuccess } from "@dvnt/editorial/generation";
import { attributionSchema, licenceSchema, sanitizedItemSchema } from "@dvnt/editorial";
import type { Attribution, Licence } from "@dvnt/editorial";
import type { z } from "zod";
import type { DispatcherBody } from "./body.ts";
import type { EditorialStore, EditorialMemoryRow, EditorialSourceItemRow } from "./server-supabase.ts";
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

export interface WorkerDeps {
  store: EditorialStore;
  env: Readonly<Record<string, string | undefined>>;
  now?: Date;
  generateStructured?: StructuredGenerate;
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
  if (job.job_type !== "horoscope_generate" && job.job_type !== "generate") {
    return { status: 422, body: { ok: false, error: "unsupported_job_type", jobType: job.job_type } };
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
  const providerConfigured = modelProviderConfigured(deps.env);
  if (!providerConfigured) {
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
    return await runSourceGeneration(deps, generate, {
      jobId: job.id,
      accountId: job.account_id,
      account,
      approvalMode: accountRow.approval_mode,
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
  now: Date;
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
          body: [signOutput.dailyReading, `Love: ${signOutput.love}`, `Career and money: ${signOutput.careerAndMoney}`, signOutput.closingLine].join("\n\n"),
          summary: signOutput.todaysEnergy,
          status,
          source_policy: "entertainment",
          approval_required: approvalRequired,
          publish_at: slotPublishAtIso ?? null,
          render_state: "pending",
          metadata: {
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

async function runSourceGeneration(
  deps: WorkerDeps,
  generate: StructuredGenerate,
  context: JobContext,
): Promise<EditorialEndpointResult> {
  const { store } = deps;
  const rows = await store.listRecentSourceItems(25);
  const items = rows.map(sourceItemFromRow).filter((item): item is SourceItem => Boolean(item));
  if (items.length === 0) {
    // No verified input means no post. Fabricating filler is forbidden.
    await safeComplete(store, context.jobId, "failed", "unconfigured: no verified source items available");
    return { status: 503, body: { ok: false, error: "unconfigured", detail: "no verified source items available" } };
  }

  const memoryRows = await store.listMemory(context.accountId);
  const memory = memoryStateFromRows(context.accountId, memoryRows);
  const editorialDate = editorialDateForInstant(context.now);
  const selected = await selectCandidate({ items, memory, now: context.now });
  if (!selected) {
    await safeComplete(store, context.jobId, "failed", "no eligible source item after dedupe");
    return { status: 200, body: { ok: true, jobId: context.jobId, skipped: "no_eligible_source_item" } };
  }

  const slot = {
    key: `${context.accountId}:${editorialDate}:worker`,
    editorialDate,
    localTime: "00:00",
    publishAt: context.now,
    sequence: 0,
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

  const sources = sourceReferencesForItem(selected.item);
  const verification = verifyGeneratedPost(written.output, sources, context.account);
  const moderation = moderateDeterministic({
    account: context.account,
    post: written.output,
    sources,
    media: [],
    factualConsistency: verification.checks,
    now: context.now,
  });

  const manual = context.approvalMode === "manual" || context.approvalMode === "manual_always" || moderation.decision === "manual";
  const dbStatus = moderation.decision === "refuse" ? "rejected" : manual ? "review" : "approved";
  const exactHash = exactContentHash(`${written.output.headline}\n${written.output.caption}\n${written.output.summary}`);
  const contentKind = generatedContentKind(context.account);
  const contentId = await store.insertContent({
    account_id: context.accountId,
    editorial_date: editorialDate,
    sign: null,
    kind: contentKind,
    ...classificationFieldsForKind(contentKind),
    title: written.output.headline,
    body: written.output.caption,
    summary: written.output.summary,
    status: dbStatus,
    source_policy: "verified-sources",
    approval_required: manual,
    render_state: dbStatus === "rejected" ? "failed" : "pending",
    metadata: {
      altText: written.output.altText,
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

