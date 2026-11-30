import type { EditorialAccountConfig } from "./accounts.ts";
import { exactContentHash, type EmbeddingVectorStore, type StoredEmbeddingRecord, detectCrossAccountCollision } from "./dedupe.ts";
import type { ModelUsageCost, GeneratedPost, EditorialContentRecord, SourceReference, ModerationResult } from "./schemas.ts";
import { editorialContentRecordSchema } from "./schemas.ts";
import { buildEditorialSystemPrompt, buildJsonOutputInstruction } from "./prompts.ts";
import { computeEditorialSlots, isExpiredForFreshness, type EditorialSlot } from "./time.ts";
import { hasMemoryValue, type AccountMemoryState } from "./memory.ts";
import { moderateDeterministic, type MediaQualityMetadata, type FactualConsistencyHookResult, type ContentClassification } from "./moderation.ts";

export type PipelineStageName =
  | "plan"
  | "ingest"
  | "select"
  | "write"
  | "verify"
  | "render"
  | "moderate"
  | "schedule"
  | "publish"
  | "measure";

export interface PipelineStage<Input, Output, Context = PipelineRunContext> {
  name: PipelineStageName;
  run(input: Input, context: Context): Promise<Output>;
}

export interface PipelineRunContext {
  account: EditorialAccountConfig;
  editorialDate: string;
  memory: AccountMemoryState;
  now: Date;
}

export interface SourceItem {
  source: SourceReference;
  supporting?: readonly { source: SourceReference; text: string }[];
  text: string;
  publishedAt?: string;
  categories?: readonly string[];
}

export function sourceReferencesForItem(item: SourceItem): readonly SourceReference[] {
  const byId = new Map<string, SourceReference>();
  for (const source of [item.source, ...(item.supporting ?? []).map((entry) => entry.source)]) {
    byId.set(source.id, source);
  }
  return [...byId.values()];
}

export function sourceTextsForItem(item: SourceItem): readonly { reference: SourceReference; text: string }[] {
  return [
    { reference: item.source, text: item.text },
    ...(item.supporting ?? []).map((entry) => ({ reference: entry.source, text: entry.text })),
  ];
}

export interface SourceRegistry {
  fetchForSlot(input: { account: EditorialAccountConfig; slot: EditorialSlot; editorialDate: string }): Promise<readonly SourceItem[]>;
}

export interface SelectedSourceItem {
  item: SourceItem;
  exactHash: string;
  rank: number;
  rejectionReasons: readonly string[];
}

export interface WriteResult {
  post: GeneratedPost;
  usage: readonly ModelUsageCost[];
}

export interface StructuredWriter {
  write(input: { system: string; prompt: string; account: EditorialAccountConfig; slot: EditorialSlot; item: SourceItem }): Promise<WriteResult>;
}

export interface VerificationResult {
  valid: boolean;
  checks: readonly FactualConsistencyHookResult[];
  failures: readonly string[];
}

export interface RenderedAssetResult {
  assetIds: readonly string[];
  media: readonly MediaQualityMetadata[];
}

export interface EditorialRenderer {
  render(input: { account: EditorialAccountConfig; record: EditorialContentRecord; item: SourceItem }): Promise<RenderedAssetResult>;
}

export type EditorialJobState = "pending" | "claimed" | "running" | "succeeded" | "failed" | "dead" | "cancelled" | "expired";

export interface EditorialJob {
  id: string;
  accountId: string;
  contentId: string;
  publishAt: Date;
  expiresAt?: Date;
  state: EditorialJobState;
  idempotencyKey: string;
  attempts: number;
  lastError?: string;
}

export interface PublisherResult {
  externalPostId: string;
  publishedAt: Date;
}

export interface EditorialPublisher {
  publish(input: { account: EditorialAccountConfig; record: EditorialContentRecord; job: EditorialJob }): Promise<PublisherResult>;
}

export interface EditorialDatabase {
  saveContent(record: EditorialContentRecord): Promise<void>;
  getContent(contentId: string): Promise<EditorialContentRecord | undefined>;
  insertJob(job: EditorialJob): Promise<void>;
  claimDueJobs(input: { now: Date; limit: number }): Promise<readonly EditorialJob[]>;
  updateJob(job: EditorialJob): Promise<void>;
}

export interface MeasurementEvent {
  name: string;
  accountId: string;
  contentId?: string;
  jobId?: string;
  occurredAt: string;
  properties: Readonly<Record<string, string | number | boolean>>;
}

export interface MeasurementSink {
  record(event: MeasurementEvent): Promise<void>;
}

export function createStage<Input, Output>(name: PipelineStageName, run: (input: Input, context: PipelineRunContext) => Promise<Output>): PipelineStage<Input, Output> {
  return { name, run };
}

export const planStage = createStage<{ account: EditorialAccountConfig; editorialDate: string }, readonly EditorialSlot[]>("plan", async (input) => {
  return computeEditorialSlots(input.account.id, input.editorialDate, input.account.cadence).slice(0, input.account.dailyCap);
});

export const ingestStage = createStage<{ registry: SourceRegistry; account: EditorialAccountConfig; slot: EditorialSlot; editorialDate: string }, readonly SourceItem[]>("ingest", async (input) => {
  const items = await input.registry.fetchForSlot({ account: input.account, slot: input.slot, editorialDate: input.editorialDate });
  return items.filter((item) => item.text.trim().length > 0 && item.source.reuseAllowed);
});

function freshnessRank(item: SourceItem, now: Date): number {
  if (!item.publishedAt) return 50;
  const ageHours = Math.max(0, now.getTime() - Date.parse(item.publishedAt)) / 3_600_000;
  return Math.max(0, 100 - ageHours);
}

export async function selectCandidate(input: {
  items: readonly SourceItem[];
  memory: AccountMemoryState;
  now: Date;
  embeddingStore?: EmbeddingVectorStore;
  embeddingFor?: (item: SourceItem) => Promise<readonly number[] | undefined>;
  crossAccountSemanticThreshold?: number;
}): Promise<SelectedSourceItem | undefined> {
  const ranked: SelectedSourceItem[] = [];
  for (const item of input.items) {
    const exactHash = exactContentHash(`${item.source.title}\n${item.text}`);
    const rejectionReasons: string[] = [];
    if (hasMemoryValue(input.memory, "headline", item.source.title)) rejectionReasons.push("headline already covered by account memory");
    if (hasMemoryValue(input.memory, "topic", item.source.title)) rejectionReasons.push("topic already covered by account memory");

    if (input.embeddingStore && input.embeddingFor) {
      const embedding = await input.embeddingFor(item);
      if (embedding) {
        const record: StoredEmbeddingRecord = {
          accountId: input.memory.accountId,
          contentKey: exactHash,
          exactHash,
          embedding,
        };
        const collisions = await detectCrossAccountCollision({
          candidate: record,
          store: input.embeddingStore,
          threshold: input.crossAccountSemanticThreshold ?? 0.9,
        });
        if (collisions.length > 0) rejectionReasons.push("cross-account semantic collision");
      }
    }

    ranked.push({ item, exactHash, rank: freshnessRank(item, input.now), rejectionReasons });
  }

  return ranked
    .filter((candidate) => candidate.rejectionReasons.length === 0)
    .sort((left, right) => right.rank - left.rank || left.item.source.id.localeCompare(right.item.source.id))[0];
}

export const selectStage = createStage<Parameters<typeof selectCandidate>[0], SelectedSourceItem | undefined>("select", async (input) => selectCandidate(input));

export const writeStage = createStage<{
  writer: StructuredWriter;
  account: EditorialAccountConfig;
  slot: EditorialSlot;
  selected: SelectedSourceItem;
  memoryNotes: readonly string[];
}, WriteResult>("write", async (input) => {
  const system = buildEditorialSystemPrompt({
    account: input.account,
    task: `Write one original post for the ${input.slot.localTime} slot. ${buildJsonOutputInstruction("generated_post")}`,
    editorialDate: input.slot.editorialDate,
    memoryNotes: input.memoryNotes,
    sources: sourceTextsForItem(input.selected.item),
  });
  return input.writer.write({ system, prompt: "Produce the structured editorial post now.", account: input.account, slot: input.slot, item: input.selected.item });
});

export function verifyGeneratedPost(post: GeneratedPost, sources: readonly SourceReference[], account: EditorialAccountConfig): VerificationResult {
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const checks: FactualConsistencyHookResult[] = [];
  const failures: string[] = [];

  for (const sourceId of post.sourceIds) {
    if (!sourceById.has(sourceId)) failures.push(`Post references unavailable source ${sourceId}`);
  }

  for (const claim of post.claims) {
    const claimSources = claim.sourceIds.map((id) => sourceById.get(id)).filter((source): source is SourceReference => Boolean(source));
    const supported = !claim.material || claimSources.length > 0;
    checks.push({ claimText: claim.text, supported, detail: supported ? undefined : "Material claim has no attached source" });
    if (!supported) failures.push(`Unsupported material claim: ${claim.text}`);

    if (account.handle === "@dvntwire" && claim.material) {
      const hosts = new Set(claimSources.map((source) => {
        try {
          return new URL(source.url).hostname;
        } catch {
          return "";
        }
      }).filter(Boolean));
      if (hosts.size < 2) failures.push(`Wire material claim lacks two independent sources: ${claim.text}`);
    }
  }

  return { valid: failures.length === 0, checks, failures };
}

export const verifyStage = createStage<{
  post: GeneratedPost;
  sources: readonly SourceReference[];
  account: EditorialAccountConfig;
}, VerificationResult>("verify", async (input) => verifyGeneratedPost(input.post, input.sources, input.account));

export function makeContentRecord(input: {
  account: EditorialAccountConfig;
  slot: EditorialSlot;
  post: GeneratedPost;
  sources: readonly SourceReference[];
  usage: readonly ModelUsageCost[];
  exactHash: string;
  now: Date;
}): EditorialContentRecord {
  const timestamp = input.now.toISOString();
  return editorialContentRecordSchema.parse({
    id: `content_${exactContentHash(`${input.exactHash}|${input.slot.key}`).slice(0, 24)}`,
    accountId: input.account.id,
    editorialDate: input.slot.editorialDate,
    slotKey: input.slot.key,
    status: "draft",
    post: input.post,
    sources: input.sources,
    usage: [...input.usage],
    exactHash: input.exactHash,
    renderAssetIds: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export async function renderContent(input: {
  renderer: EditorialRenderer;
  account: EditorialAccountConfig;
  record: EditorialContentRecord;
  item: SourceItem;
  now: Date;
}): Promise<{ record: EditorialContentRecord; media: readonly MediaQualityMetadata[] }> {
  const rendered = await input.renderer.render({ account: input.account, record: input.record, item: input.item });
  const record = editorialContentRecordSchema.parse({
    ...input.record,
    status: "rendered",
    renderAssetIds: [...rendered.assetIds],
    updatedAt: input.now.toISOString(),
  });
  return { record, media: rendered.media };
}

export const renderStage = createStage<Parameters<typeof renderContent>[0], Awaited<ReturnType<typeof renderContent>>>("render", async (input) => renderContent(input));

export async function moderateContent(input: {
  account: EditorialAccountConfig;
  record: EditorialContentRecord;
  media: readonly MediaQualityMetadata[];
  factualConsistency: readonly FactualConsistencyHookResult[];
  classification?: ContentClassification;
  exactDuplicate?: boolean;
  semanticDuplicateScore?: number;
  crossAccountCollision?: boolean;
  ageVerificationPassed?: boolean;
  spicyContentClassification?: "safe" | "review" | "adult" | "blocked";
  now: Date;
}): Promise<{ record: EditorialContentRecord; moderation: ModerationResult }> {
  const moderation = moderateDeterministic({
    account: input.account,
    post: input.record.post,
    sources: input.record.sources,
    media: input.media,
    factualConsistency: input.factualConsistency,
    classification: input.classification,
    ageVerificationPassed: input.ageVerificationPassed,
    spicyContentClassification: input.spicyContentClassification,
    exactDuplicate: input.exactDuplicate,
    semanticDuplicateScore: input.semanticDuplicateScore,
    crossAccountCollision: input.crossAccountCollision,
    now: input.now,
  });
  const status = moderation.decision === "refuse" ? "refused" : moderation.decision === "manual" ? "manual_review" : "approved";
  const record = editorialContentRecordSchema.parse({ ...input.record, moderation, status, updatedAt: input.now.toISOString() });
  return { record, moderation };
}

export const moderateStage = createStage<Parameters<typeof moderateContent>[0], Awaited<ReturnType<typeof moderateContent>>>("moderate", async (input) => moderateContent(input));

export function approvalRequired(account: EditorialAccountConfig, moderation: ModerationResult): boolean {
  if (account.approvalPolicy.mode === "manual") return true;
  if (moderation.decision === "manual") return true;
  if (account.approvalPolicy.mode === "conditional" && moderation.reasons.some((item) => account.approvalPolicy.manualWhen.some((code) => item.code.includes(code)))) return true;
  return false;
}

export async function scheduleContent(input: {
  database: EditorialDatabase;
  account: EditorialAccountConfig;
  record: EditorialContentRecord;
  slot: EditorialSlot;
  moderation: ModerationResult;
  now: Date;
}): Promise<{ record: EditorialContentRecord; job?: EditorialJob }> {
  await input.database.saveContent(input.record);
  if (approvalRequired(input.account, input.moderation) || input.moderation.decision === "refuse") {
    return { record: input.record };
  }

  const job: EditorialJob = {
    id: `job_${input.record.id}`,
    accountId: input.account.id,
    contentId: input.record.id,
    publishAt: input.slot.publishAt,
    expiresAt: new Date(input.slot.publishAt.getTime() + 3 * 3_600_000),
    state: "pending",
    idempotencyKey: exactContentHash(`${input.record.id}|${input.slot.key}`),
    attempts: 0,
  };
  await input.database.insertJob(job);
  const record = editorialContentRecordSchema.parse({ ...input.record, status: "scheduled", updatedAt: input.now.toISOString() });
  await input.database.saveContent(record);
  return { record, job };
}

export const scheduleStage = createStage<Parameters<typeof scheduleContent>[0], Awaited<ReturnType<typeof scheduleContent>>>("schedule", async (input) => scheduleContent(input));

export interface PrepublishResult {
  slot: EditorialSlot;
  selected?: SelectedSourceItem;
  record?: EditorialContentRecord;
  moderation?: ModerationResult;
  job?: EditorialJob;
  skippedReason?: string;
}

export interface PrepublishDependencies {
  sourceRegistry: SourceRegistry;
  writer: StructuredWriter;
  renderer: EditorialRenderer;
  database: EditorialDatabase;
  embeddingStore?: EmbeddingVectorStore;
  embeddingFor?: (item: SourceItem) => Promise<readonly number[] | undefined>;
  classification?: ContentClassification;
  ageVerificationPassed?: boolean;
  spicyContentClassification?: "safe" | "review" | "adult" | "blocked";
}

export async function runPrepublishPipeline(context: PipelineRunContext, dependencies: PrepublishDependencies): Promise<readonly PrepublishResult[]> {
  const slots = await planStage.run({ account: context.account, editorialDate: context.editorialDate }, context);
  const results: PrepublishResult[] = [];

  for (const slot of slots) {
    const items = await ingestStage.run({ registry: dependencies.sourceRegistry, account: context.account, slot, editorialDate: context.editorialDate }, context);
    const selected = await selectCandidate({
      items,
      memory: context.memory,
      now: context.now,
      embeddingStore: dependencies.embeddingStore,
      embeddingFor: dependencies.embeddingFor,
    });
    if (!selected) {
      results.push({ slot, skippedReason: "no eligible source item" });
      continue;
    }

    const written = await writeStage.run({
      writer: dependencies.writer,
      account: context.account,
      slot,
      selected,
      memoryNotes: context.memory.topics.slice(0, 10).map((entry) => entry.value),
    }, context);

    const selectedSources = sourceReferencesForItem(selected.item);
    const verification = verifyGeneratedPost(written.post, selectedSources, context.account);
    let record = makeContentRecord({
      account: context.account,
      slot,
      post: written.post,
      sources: selectedSources,
      usage: written.usage,
      exactHash: exactContentHash(`${written.post.headline}\n${written.post.caption}\n${written.post.summary}`),
      now: context.now,
    });

    const rendered = await renderContent({ renderer: dependencies.renderer, account: context.account, record, item: selected.item, now: context.now });
    record = rendered.record;
    const moderated = await moderateContent({
      account: context.account,
      record,
      media: rendered.media,
      factualConsistency: verification.checks,
      classification: dependencies.classification,
      ageVerificationPassed: dependencies.ageVerificationPassed,
      spicyContentClassification: dependencies.spicyContentClassification,
      now: context.now,
    });
    const scheduled = await scheduleContent({
      database: dependencies.database,
      account: context.account,
      record: moderated.record,
      slot,
      moderation: moderated.moderation,
      now: context.now,
    });

    results.push({ slot, selected, record: scheduled.record, moderation: moderated.moderation, job: scheduled.job });
  }

  return results;
}

export interface PublishRunResult {
  claimed: number;
  published: number;
  expired: number;
  failed: number;
  failures: readonly { jobId: string; error: string }[];
}

export async function runPublicationPipeline(input: {
  database: EditorialDatabase;
  publisher: EditorialPublisher;
  accountsById: ReadonlyMap<string, EditorialAccountConfig>;
  now: Date;
  limit?: number;
}): Promise<PublishRunResult> {
  const jobs = await input.database.claimDueJobs({ now: input.now, limit: input.limit ?? 1 });
  const failures: { jobId: string; error: string }[] = [];
  let published = 0;
  let expired = 0;
  let failed = 0;

  for (const claimed of jobs) {
    const job: EditorialJob = { ...claimed, state: "running", attempts: claimed.attempts + 1 };
    await input.database.updateJob(job);
    try {
      if (job.expiresAt && isExpiredForFreshness(job.publishAt, input.now, (job.expiresAt.getTime() - job.publishAt.getTime()) / 3_600_000)) {
        await input.database.updateJob({ ...job, state: "expired" });
        expired += 1;
        continue;
      }
      const record = await input.database.getContent(job.contentId);
      const account = input.accountsById.get(job.accountId);
      if (!record || !account) throw new Error("Job content or account is missing");
      const result = await input.publisher.publish({ account, record, job });
      await input.database.saveContent(editorialContentRecordSchema.parse({ ...record, status: "published", publishedAt: result.publishedAt.toISOString(), updatedAt: input.now.toISOString() }));
      await input.database.updateJob({ ...job, state: "succeeded" });
      published += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown publish failure";
      const attemptsExhausted = job.attempts >= 3;
      await input.database.updateJob({ ...job, state: attemptsExhausted ? "dead" : "failed", lastError: message });
      failures.push({ jobId: job.id, error: message });
      failed += 1;
    }
  }

  return { claimed: jobs.length, published, expired, failed, failures };
}

export const publishStage = createStage<Parameters<typeof runPublicationPipeline>[0], PublishRunResult>("publish", async (input) => runPublicationPipeline(input));

export async function measurePipelineEvent(sink: MeasurementSink, event: MeasurementEvent): Promise<void> {
  if (!event.name.trim()) throw new Error("Measurement event name is required");
  await sink.record(event);
}

export const measureStage = createStage<{ sink: MeasurementSink; event: MeasurementEvent }, void>("measure", async (input) => measurePipelineEvent(input.sink, input.event));
