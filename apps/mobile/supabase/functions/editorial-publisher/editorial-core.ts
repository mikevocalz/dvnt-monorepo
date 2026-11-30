import { validatePostCaption } from "../_shared/post-caption.ts";

export type EditorialRow = Record<string, unknown>;

export interface PublisherInput {
  jobId: string;
  idempotencyKey: string;
}

export interface CreatePostMediaItem {
  type: "image" | "video" | "gif" | "livePhoto";
  url: string;
  thumbnail?: string;
  mimeType?: string;
  livePhotoVideoUrl?: string;
}

export interface CreatePostPayload {
  content: string;
  post_kind: "media" | "text";
  text_theme: "graphite" | "deviant" | "cobalt" | "ember" | "sage";
  location: string | null;
  is_nsfw: boolean;
  visibility: "public" | "followers" | "private";
  slides: string[];
  media: CreatePostMediaItem[];
}

export interface CreatePostRpcInput {
  authorId: number;
  operationId: string;
  payload: CreatePostPayload;
}

export type PublishLogStatus = "attempted" | "succeeded" | "failed" | "duplicate" | "suppressed";

export interface PublishLogInsert {
  job_id: unknown;
  operation_key: string;
  account_id: unknown;
  content_id: unknown;
  target: "post";
  post_id: number | null;
  status: PublishLogStatus;
  request_payload: Record<string, unknown>;
  response_payload: Record<string, unknown>;
  error: string | null;
}

export type CompleteJobStatus = "pending" | "succeeded" | "failed" | "dead" | "cancelled";

export interface CompleteJobInput {
  jobId: unknown;
  status: CompleteJobStatus;
  postId: number | null;
  error: string | null;
  attempts: number | null;
  nextRunAt: string | null;
  backoff: Record<string, unknown> | null;
}

export interface EditorialStore {
  readSystemSettings(): Promise<EditorialRow | null>;
  readJob(jobId: string): Promise<EditorialRow | null>;
  readContent(contentId: string | number): Promise<EditorialRow | null>;
  readAccount(accountId: string | number): Promise<EditorialRow | null>;
  readMediaAssets(contentId: string | number): Promise<EditorialRow[]>;
  readBudgetHardStop(accountId: string | number): Promise<boolean>;
  readLatestApproval(contentId: string | number, accountId: string | number): Promise<EditorialRow | null>;
  readPublishLog(jobId: unknown, operationKey: string): Promise<EditorialRow | null>;
  createPostIdempotent(input: CreatePostRpcInput): Promise<EditorialRow | null>;
  insertPublishLog(row: PublishLogInsert): Promise<void>;
  markContentReview(contentId: string | number): Promise<void>;
  completeJob(input: CompleteJobInput): Promise<void>;
}

export interface PublisherOutcome {
  ok: boolean;
  status: number;
  code: string;
  message: string;
  postId?: number;
  replayed?: boolean;
  retryAt?: string;
  attempts?: number;
}

export interface PublisherDeps {
  now?: Date;
  emergencyStop?: boolean;
  budgetHardStop?: boolean;
  explicitApproval?: boolean;
}

interface Refusal {
  status: number;
  code: string;
  message: string;
  manual: boolean;
}

const TERMINAL_STATUSES = new Set(["succeeded", "dead", "cancelled", "expired"]);
const ACTIVE_JOB_STATUSES = new Set(["claimed", "running"]);
const TEXT_POST_MAX_SLIDES = 6;
const TEXT_POST_MAX_LENGTH = 2000;
const POST_MEDIA_MAX = 10;
const DEFAULT_MAX_ATTEMPTS = 5;
const BASE_BACKOFF_SECONDS = 60;
const MAX_BACKOFF_SECONDS = 1800;

function asObject(value: unknown): EditorialRow | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as EditorialRow
    : null;
}

function stringValue(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function booleanValue(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function numberValue(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function normalizedText(value: unknown): string | null {
  const text = stringValue(value);
  return text ? text.trim().toLowerCase().replace(/[\s-]+/g, "_") : null;
}

export function normalizeEntityId(value: unknown): string | number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  return null;
}

function entityIdsEqual(left: unknown, right: unknown): boolean {
  const normalizedLeft = normalizeEntityId(left);
  const normalizedRight = normalizeEntityId(right);
  if (normalizedLeft === null || normalizedRight === null) return false;
  if (typeof normalizedLeft === "string" && typeof normalizedRight === "string") {
    return normalizedLeft.toLowerCase() === normalizedRight.toLowerCase();
  }
  return normalizedLeft === normalizedRight;
}

function postIdInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647) return value;
  return null;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isPastOrNow(value: unknown, now: Date): boolean {
  const parsed = parseDate(value);
  return parsed !== null && parsed.getTime() <= now.getTime();
}

/* A fresh approval is the newest review transition for the same content and
   account. The store supplies that newest row; this check still verifies the
   row instead of trusting the query shape. */
export function approvalIsFreshAndMatching(
  approval: EditorialRow | null,
  contentId: string | number,
  accountId: string | number,
  now: Date,
): boolean {
  if (!approval || normalizedText(approval.action) !== "approved") return false;
  if (!entityIdsEqual(approval.content_id, contentId)) return false;
  if (!entityIdsEqual(approval.account_id, accountId)) return false;
  const createdAt = parseDate(approval.created_at);
  return createdAt !== null && createdAt.getTime() <= now.getTime();
}

function refusal(status: number, code: string, message: string, manual = false): Refusal {
  return { status, code, message, manual };
}

function outcomeFromRefusal(refusalValue: Refusal): PublisherOutcome {
  return {
    ok: false,
    status: refusalValue.status,
    code: refusalValue.code,
    message: refusalValue.message,
  };
}

export function validatePublisherInput(value: unknown):
  | { ok: true; input: PublisherInput }
  | { ok: false; outcome: PublisherOutcome } {
  const objectValue = asObject(value);
  const jobId = stringValue(objectValue?.jobId, objectValue?.job_id);
  const idempotencyKey = stringValue(objectValue?.idempotencyKey, objectValue?.idempotency_key);
  if (!jobId || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(jobId)) {
    return {
      ok: false,
      outcome: {
        ok: false,
        status: 400,
        code: "validation_error",
        message: "jobId is required and must be a uuid",
      },
    };
  }
  if (!idempotencyKey || !/^[a-zA-Z0-9_-]{8,120}$/.test(idempotencyKey)) {
    return {
      ok: false,
      outcome: {
        ok: false,
        status: 400,
        code: "validation_error",
        message: "idempotencyKey is required and must be 8 to 120 safe characters",
      },
    };
  }
  return { ok: true, input: { jobId, idempotencyKey } };
}

export function secretsEqual(provided: string | null, expected: string): boolean {
  if (!provided || !expected || provided.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= provided.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

export function publisherAuthorized(
  headers: Headers,
  cronSecret: string,
  serviceSecret?: string,
): boolean {
  if (serviceSecret) {
    return secretsEqual(headers.get("x-editorial-service-secret"), serviceSecret);
  }
  return secretsEqual(headers.get("x-cron-secret"), cronSecret);
}

function jobAccountId(job: EditorialRow): string | number | null {
  return normalizeEntityId(job.account_id);
}

function jobContentId(job: EditorialRow): string | number | null {
  return normalizeEntityId(job.content_id);
}

export function validateJobForPublish(job: EditorialRow, now: Date): Refusal | null {
  if (job.job_type !== "publish") {
    return refusal(422, "unsupported_job_type", "Editorial publisher only accepts publish jobs");
  }
  const status = normalizedText(job.status);
  if (!status || !ACTIVE_JOB_STATUSES.has(status)) {
    return refusal(409, "job_not_active", "Editorial job is not claimed or running");
  }
  if (
    isPastOrNow(job.expires_at, now) ||
    isPastOrNow(job.fresh_until, now) ||
    isPastOrNow(job.lease_expires_at, now) ||
    isPastOrNow(job.claim_expires_at, now)
  ) {
    return refusal(409, "job_expired", "Editorial job claim or publication window has expired");
  }
  return null;
}

function accountIsActive(account: EditorialRow): boolean {
  return normalizedText(account.status) === "active" &&
    normalizedText(account.automation_state) === "active";
}

function accountIsPaused(account: EditorialRow): boolean {
  return normalizedText(account.status) === "paused" ||
    normalizedText(account.automation_state) === "paused";
}

function productionPublishReady(account: EditorialRow): boolean {
  return account.production_publish_enabled === true;
}

function emergencyStopActive(account: EditorialRow): boolean {
  const config = asObject(account.config);
  const metadata = asObject(account.metadata);
  return booleanValue(config?.global_emergency_stop) === true ||
    booleanValue(config?.emergency_stop) === true ||
    booleanValue(metadata?.global_emergency_stop) === true ||
    booleanValue(metadata?.emergency_stop) === true;
}

function contentApproved(content: EditorialRow): boolean {
  const status = normalizedText(content.status);
  return status === "approved" || status === "scheduled" || status === "published";
}

function licenceFieldsPresent(content: EditorialRow, mediaAssets: EditorialRow[]): boolean {
  const contentRightsPresent = Boolean(stringValue(content.licence)) && content.reuse_allowed === true;
  const postAssets = publicationMediaAssets(mediaAssets);
  if (postAssets.length > 0) {
    return contentRightsPresent && postAssets.every((asset) =>
      Boolean(stringValue(asset.licence)) && asset.reuse_allowed === true
    );
  }
  return contentRightsPresent;
}

function accountAfterDark(account: EditorialRow): boolean {
  const slug = normalizedText(account.slug);
  return slug === "after_dark" || slug === "afterdark" || (slug?.includes("after_dark") ?? false);
}

function contentClassification(content: EditorialRow): string | null {
  return normalizedText(content.classification);
}

type ClassificationResult =
  | { ok: true; isNsfw: boolean }
  | { ok: false; refusal: Refusal };

function classifyContent(
  content: EditorialRow,
  visibility: string,
): ClassificationResult {
  const classification = contentClassification(content);
  if (!classification) {
    return {
      ok: false,
      refusal: refusal(422, "classification_missing", "Content classification is missing, so publication requires manual review", true),
    };
  }
  if (classification !== "sfw" && classification !== "after_dark") {
    return {
      ok: false,
      refusal: refusal(422, "classification_uncertain", "Content classification is not explicit enough for automated publication", true),
    };
  }

  const isNsfw = classification === "after_dark";
  const storedFlag = booleanValue(content.is_nsfw);
  if (storedFlag === null) {
    return {
      ok: false,
      refusal: refusal(422, "nsfw_flag_missing", "Stored NSFW flag is missing, so publication requires manual review", true),
    };
  }
  if (storedFlag !== isNsfw) {
    return {
      ok: false,
      refusal: refusal(422, "nsfw_flag_conflict", "Stored NSFW flag conflicts with content classification", true),
    };
  }
  if (isNsfw && visibility !== "followers") {
    return {
      ok: false,
      refusal: refusal(422, "adult_visibility_uncertain", "After Dark visibility is uncertain, so publication requires manual review", true),
    };
  }

  return { ok: true, isNsfw };
}

export function validatePublishEligibility(
  content: EditorialRow,
  account: EditorialRow,
  mediaAssets: EditorialRow[] = [],
  deps: PublisherDeps = {},
): Refusal | null {
  if (deps.emergencyStop === true || emergencyStopActive(account)) {
    return refusal(423, "emergency_stop", "Editorial publishing is stopped globally");
  }
  if (accountIsPaused(account)) {
    return refusal(409, "account_paused", "Editorial account is paused");
  }
  if (!accountIsActive(account)) {
    return refusal(409, "account_inactive", "Editorial account is not active");
  }
  if (!productionPublishReady(account)) {
    return refusal(423, "production_publish_disabled", "Editorial production publishing is not enabled");
  }
  if (deps.budgetHardStop === true) {
    return refusal(423, "budget_hard_stop", "Editorial budget hard stop is active");
  }
  if (!contentApproved(content)) {
    return refusal(422, "content_not_approved", "Editorial content is not approved for publication", true);
  }
  const classification = contentClassification(content);
  const adultLane = accountAfterDark(account) || normalizedText(content.kind) === "adult_editorial";
  if (adultLane && classification !== "after_dark") {
    return refusal(
      422,
      "adult_classification_uncertain",
      "After Dark and adult editorial content require explicit after_dark classification and NSFW marking",
      true,
    );
  }
  const adultNsfwFlag = booleanValue(content.is_nsfw);
  if (adultLane && adultNsfwFlag === null) {
    return refusal(422, "nsfw_flag_missing", "Stored NSFW flag is missing, so publication requires manual review", true);
  }
  if (adultLane && adultNsfwFlag !== true) {
    return refusal(422, "nsfw_flag_conflict", "Stored NSFW flag conflicts with content classification", true);
  }
  const afterDark = adultLane || classification === "after_dark";
  if (afterDark && normalizedText(account.approval_mode) !== "manual_always") {
    return refusal(422, "after_dark_approval_uncertain", "After Dark publication requires the manual approval lane", true);
  }
  const approvalRequired = afterDark || booleanValue(content.approval_required) !== false;
  if (approvalRequired && deps.explicitApproval !== true) {
    if (afterDark) {
      return refusal(422, "after_dark_explicit_approval_missing", "After Dark publication requires an explicit approval record", true);
    }
    return refusal(422, "explicit_approval_missing", "Editorial content requires a fresh matching approval record", true);
  }
  if (!licenceFieldsPresent(content, mediaAssets)) {
    return refusal(422, "licence_missing", "Licence and reuse permission are required before publication", true);
  }

  return null;
}

function normalizeVisibility(value: unknown): "public" | "followers" | "private" | null {
  const normalized = normalizedText(value);
  if (normalized === "public" || normalized === "followers" || normalized === "private") return normalized;
  return null;
}

function normalizeTheme(value: unknown): CreatePostPayload["text_theme"] {
  const normalized = normalizedText(value);
  if (
    normalized === "deviant" || normalized === "cobalt" || normalized === "ember" ||
    normalized === "sage"
  ) return normalized;
  return "graphite";
}

function publicationMediaAssets(mediaAssets: EditorialRow[]): EditorialRow[] {
  return mediaAssets.filter((asset) => {
    const kind = normalizedText(asset.kind);
    return kind === "image" || kind === "video" || kind === "gif" ||
      kind === "live_photo" || kind === "render";
  });
}

function normalizeMediaItem(value: unknown): CreatePostMediaItem | null {
  const objectValue = asObject(value);
  if (!objectValue) return null;
  const kind = normalizedText(objectValue.kind);
  const type = kind === "render" ? "image" : kind === "live_photo" ? "livePhoto" : kind;
  const url = stringValue(objectValue.url);
  if (
    (type !== "image" && type !== "video" && type !== "gif" && type !== "livePhoto") ||
    !url || !url.startsWith("http")
  ) return null;

  const item: CreatePostMediaItem = { type, url };
  const thumbnail = stringValue(objectValue.thumbnail_url);
  const mimeType = stringValue(objectValue.mime_type);
  const livePhotoVideoUrl = stringValue(objectValue.live_photo_video_url);
  if (thumbnail) item.thumbnail = thumbnail;
  if (mimeType) item.mimeType = mimeType;
  if (livePhotoVideoUrl) item.livePhotoVideoUrl = livePhotoVideoUrl;
  return item;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export function buildCreatePostPayload(
  content: EditorialRow,
  _account: EditorialRow,
  mediaAssets: EditorialRow[] = [],
):
  | { ok: true; payload: CreatePostPayload }
  | { ok: false; refusal: Refusal } {
  const rawVisibility = stringValue(content.visibility);
  const explicitVisibility = normalizeVisibility(content.visibility);
  if (rawVisibility && !explicitVisibility) {
    return {
      ok: false,
      refusal: refusal(422, "visibility_invalid", "Editorial visibility is outside the post visibility contract", true),
    };
  }
  const visibility = explicitVisibility || "public";
  const classification = classifyContent(content, visibility);
  if (!classification.ok) return { ok: false, refusal: classification.refusal };
  if (classification.isNsfw && !explicitVisibility) {
    return {
      ok: false,
      refusal: refusal(422, "adult_visibility_uncertain", "After Dark visibility is missing, so publication requires manual review", true),
    };
  }

  const media: CreatePostMediaItem[] = [];
  for (const asset of publicationMediaAssets(mediaAssets)) {
    const normalized = normalizeMediaItem(asset);
    if (!normalized) {
      return {
        ok: false,
        refusal: refusal(422, "invalid_media_asset", "Editorial media assets do not match the post media contract", true),
      };
    }
    media.push(normalized);
  }

  const requestedKind = normalizedText(content.post_kind);
  if (requestedKind && requestedKind !== "text" && requestedKind !== "media") {
    return {
      ok: false,
      refusal: refusal(422, "post_kind_invalid", "Editorial post kind is outside the post contract", true),
    };
  }
  const postKind = requestedKind === "text" || requestedKind === "media"
    ? requestedKind
    : media.length > 0
      ? "media"
      : "text";

  const normalizedContent = (stringValue(content.body) || "").trim();
  const slidesInput = stringArray(content.slides);
  const slides = postKind === "text"
    ? (slidesInput.length > 0 ? slidesInput : [normalizedContent])
      .map((slide) => slide.trim())
      .filter((slide) => slide.length > 0)
    : [];

  if (postKind === "text" && slides.length === 0) {
    return {
      ok: false,
      refusal: refusal(422, "content_missing", "Text editorial content requires at least one non-empty slide", true),
    };
  }
  if (slides.length > TEXT_POST_MAX_SLIDES) {
    return {
      ok: false,
      refusal: refusal(422, "too_many_slides", "Text editorial content exceeds the slide cap", true),
    };
  }
  if (slides.some((slide) => slide.length > TEXT_POST_MAX_LENGTH)) {
    return {
      ok: false,
      refusal: refusal(422, "slide_too_long", "Text editorial content exceeds the slide length cap", true),
    };
  }
  if (postKind === "media" && media.length === 0) {
    return {
      ok: false,
      refusal: refusal(422, "media_missing", "Media editorial content requires at least one approved media asset", true),
    };
  }
  if (media.length > POST_MEDIA_MAX) {
    return {
      ok: false,
      refusal: refusal(422, "too_many_media_assets", "Media editorial content exceeds the post media cap", true),
    };
  }

  const captionValidation = postKind === "media" ? validatePostCaption(normalizedContent) : { valid: true };
  if (!captionValidation.valid) {
    return {
      ok: false,
      refusal: refusal(422, "caption_invalid", "Editorial caption does not satisfy the post caption contract", true),
    };
  }

  return {
    ok: true,
    payload: {
      content: postKind === "text" ? slides[0] || "" : normalizedContent,
      post_kind: postKind,
      text_theme: normalizeTheme(content.text_theme),
      location: stringValue(content.location) || null,
      is_nsfw: classification.isNsfw,
      visibility,
      slides,
      media,
    },
  };
}

export function failureTransition(
  previousAttempts: unknown,
  maxAttemptsValue: unknown,
  now = new Date(),
): {
  attempts: number;
  maxAttempts: number;
  status: "failed" | "dead";
  nextRunAt: string | null;
  backoff: Record<string, unknown>;
} {
  const numericAttempts = Math.floor(numberValue(previousAttempts) || 0);
  const attempts = Math.max(1, numericAttempts);
  const maxAttempts = Math.max(1, Math.floor(numberValue(maxAttemptsValue) || DEFAULT_MAX_ATTEMPTS));
  const dead = attempts >= maxAttempts;
  const delaySeconds = Math.min(BASE_BACKOFF_SECONDS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_SECONDS);
  const nextRun = dead ? null : new Date(now.getTime() + delaySeconds * 1000);
  return {
    attempts,
    maxAttempts,
    status: dead ? "dead" : "failed",
    nextRunAt: nextRun ? nextRun.toISOString() : null,
    backoff: {
      attempt: attempts,
      maxAttempts,
      baseSeconds: BASE_BACKOFF_SECONDS,
      delaySeconds: dead ? null : delaySeconds,
      calculatedAt: now.toISOString(),
    },
  };
}

function logRow(
  job: EditorialRow,
  input: PublisherInput,
  status: PublishLogStatus,
  postId: number | null,
  error: string | null,
  responsePayload: Record<string, unknown>,
): PublishLogInsert {
  return {
    job_id: job.id ?? input.jobId,
    operation_key: input.idempotencyKey,
    account_id: jobAccountId(job),
    content_id: jobContentId(job),
    target: "post",
    post_id: postId,
    status,
    request_payload: {},
    response_payload: responsePayload,
    error,
  };
}

async function completeJob(
  store: EditorialStore,
  job: EditorialRow,
  input: PublisherInput,
  completion: Omit<CompleteJobInput, "jobId">,
): Promise<void> {
  await store.completeJob({
    jobId: job.id ?? input.jobId,
    ...completion,
  });
}

async function insertPublishLogBestEffort(
  store: EditorialStore,
  row: PublishLogInsert,
): Promise<void> {
  try {
    await store.insertPublishLog(row);
  } catch {
    // A retried operation can already have a log row. Completion must still
    // clear the lease; the existing log is evidence of the first attempt.
    console.warn("[editorial-publisher] publish log insert failed; continuing completion");
  }
}

async function markManualReview(
  store: EditorialStore,
  job: EditorialRow,
  input: PublisherInput,
  refusalValue: Refusal,
): Promise<void> {
  const contentId = jobContentId(job);
  if (contentId) await store.markContentReview(contentId);
  await insertPublishLogBestEffort(store, logRow(job, input, "suppressed", null, refusalValue.code, {
    reason: refusalValue.code,
  }));
  await completeJob(store, job, input, {
    status: "cancelled",
    postId: null,
    error: refusalValue.code,
    attempts: null,
    nextRunAt: null,
    backoff: null,
  });
}

async function markSystemDefect(
  store: EditorialStore,
  job: EditorialRow,
  input: PublisherInput,
  refusalValue: Refusal,
): Promise<void> {
  await insertPublishLogBestEffort(store, logRow(job, input, "failed", null, refusalValue.code, {
    reason: refusalValue.code,
    systemDefect: true,
  }));
  await completeJob(store, job, input, {
    status: "dead",
    postId: null,
    error: refusalValue.code,
    attempts: null,
    nextRunAt: null,
    backoff: null,
  });
}

async function markPublishFailure(
  store: EditorialStore,
  job: EditorialRow,
  input: PublisherInput,
  now: Date,
): Promise<ReturnType<typeof failureTransition>> {
  const plan = failureTransition(job.attempts, job.max_attempts, now);
  await insertPublishLogBestEffort(store, logRow(job, input, "failed", null, "create_post_rpc_failed", {
    backoff: plan.backoff,
  }));
  await completeJob(store, job, input, {
    status: plan.status,
    postId: null,
    error: "create_post_rpc_failed",
    attempts: plan.attempts,
    nextRunAt: plan.nextRunAt,
    backoff: plan.status === "failed" ? plan.backoff : null,
  });
  return plan;
}

/* Control-plane stops are not retryable publication failures. If the job is
   still leased, cancel it and record a suppressed attempt so the lease does
   not wait for the sweeper. Logging is best-effort because a retry may already
   have written the operation row; clearing the lease is the safety-critical
   action. */
async function suppressControlStoppedJob(
  store: EditorialStore,
  job: EditorialRow,
  input: PublisherInput,
  refusalValue: Refusal,
): Promise<void> {
  if (job.job_type !== "publish") return;
  const status = normalizedText(job.status);
  if (!status || !ACTIVE_JOB_STATUSES.has(status)) return;

  await insertPublishLogBestEffort(store, logRow(job, input, "suppressed", null, refusalValue.code, {
    reason: refusalValue.code,
    controlPlaneStop: true,
  }));
  try {
    await completeJob(store, job, input, {
      status: "cancelled",
      postId: null,
      error: refusalValue.code,
      attempts: null,
      nextRunAt: null,
      backoff: null,
    });
  } catch {
    console.warn("[editorial-publisher] control-stop completion failed");
  }
}

/* Non-manual eligibility refusals still own the lease once the publisher has
   accepted the job. Pause is the only reusable operational state: release it
   without consuming the attempted unit, while harder stops cancel because the
   current publication chain is no longer valid. */
async function settleOperationalRefusal(
  store: EditorialStore,
  job: EditorialRow,
  input: PublisherInput,
  refusalValue: Refusal,
  now: Date,
): Promise<void> {
  if (job.job_type !== "publish") return;
  const status = normalizedText(job.status);
  if (!status || !ACTIVE_JOB_STATUSES.has(status)) return;

  await insertPublishLogBestEffort(store, logRow(job, input, "suppressed", null, refusalValue.code, {
    reason: refusalValue.code,
    operationalStop: true,
  }));

  const releaseForPause = refusalValue.code === "account_paused";
  const claimedAttempts = Math.max(0, Math.floor(numberValue(job.attempts) || 1));
  try {
    await completeJob(store, job, input, {
      status: releaseForPause ? "pending" : "cancelled",
      postId: null,
      error: refusalValue.code,
      attempts: releaseForPause ? Math.max(0, claimedAttempts - 1) : null,
      nextRunAt: releaseForPause ? new Date(now.getTime() + 10 * 60_000).toISOString() : null,
      backoff: null,
    });
  } catch {
    console.warn("[editorial-publisher] operational refusal completion failed");
  }
}

export async function executeEditorialPublish(
  store: EditorialStore,
  rawInput: unknown,
  deps: PublisherDeps = {},
): Promise<PublisherOutcome> {
  const parsed = validatePublisherInput(rawInput);
  if (!parsed.ok) return parsed.outcome;
  const input = parsed.input;
  const now = deps.now || new Date();

  let systemSettings: EditorialRow | null = null;
  try {
    systemSettings = await store.readSystemSettings();
  } catch {
    return {
      ok: false,
      status: 503,
      code: "system_settings_unavailable",
      message: "Editorial system settings could not be read, so publication is closed",
    };
  }
  const job = await store.readJob(input.jobId);
  if (!job) {
    return { ok: false, status: 404, code: "job_not_found", message: "Editorial job was not found" };
  }

  const jobKey = stringValue(job.idempotency_key);
  if (jobKey !== input.idempotencyKey) {
    return { ok: false, status: 409, code: "idempotency_mismatch", message: "Idempotency key does not match the editorial job" };
  }

  if (systemSettings?.emergency_stop === true) {
    const stopRefusal = refusal(423, "emergency_stop", "Editorial publishing is stopped globally");
    await suppressControlStoppedJob(store, job, input, stopRefusal);
    return outcomeFromRefusal(stopRefusal);
  }
  if (systemSettings?.production_publishing_enabled !== true) {
    const disabledRefusal = refusal(423, "production_publish_disabled", "Editorial production publishing is not enabled globally");
    await suppressControlStoppedJob(store, job, input, disabledRefusal);
    return outcomeFromRefusal(disabledRefusal);
  }

  if (job.job_type !== "publish") {
    const typeRefusal = refusal(422, "unsupported_job_type", "Editorial publisher only accepts publish jobs");
    const statusForTypeCheck = normalizedText(job.status);
    if (statusForTypeCheck && ACTIVE_JOB_STATUSES.has(statusForTypeCheck)) {
      await markSystemDefect(store, job, input, typeRefusal);
    }
    return outcomeFromRefusal(typeRefusal);
  }

  const status = normalizedText(job.status);
  if (status === "succeeded") {
    const log = await store.readPublishLog(job.id ?? input.jobId, input.idempotencyKey);
    const existingPostId = postIdInteger(log?.post_id) || postIdInteger(job.published_post_id);
    if (existingPostId) {
      return {
        ok: true,
        status: 200,
        code: "already_published",
        message: "Editorial job already published",
        postId: existingPostId,
        replayed: true,
      };
    }
    return {
      ok: false,
      status: 409,
      code: "terminal_without_post",
      message: "Editorial job is terminal and will not be published again",
    };
  }
  if (status && TERMINAL_STATUSES.has(status)) {
    return { ok: false, status: 409, code: "job_terminal", message: "Editorial job is terminal" };
  }

  const jobRefusal = validateJobForPublish(job, now);
  if (jobRefusal) {
    if (jobRefusal.code === "unsupported_job_type") {
      await markSystemDefect(store, job, input, jobRefusal);
    }
    return outcomeFromRefusal(jobRefusal);
  }

  const accountId = jobAccountId(job);
  const contentId = jobContentId(job);
  if (!accountId || !contentId) {
    const missingRefusal = refusal(422, "job_reference_missing", "Editorial job is missing its account or content reference");
    await markSystemDefect(store, job, input, missingRefusal);
    return outcomeFromRefusal(missingRefusal);
  }

  const account = await store.readAccount(accountId);
  if (!account) {
    const missingRefusal = refusal(404, "account_not_found", "Editorial account was not found");
    await markSystemDefect(store, job, input, missingRefusal);
    return outcomeFromRefusal(missingRefusal);
  }
  const content = await store.readContent(contentId);
  if (!content) {
    const missingRefusal = refusal(404, "content_not_found", "Editorial content was not found");
    await markSystemDefect(store, job, input, missingRefusal);
    return outcomeFromRefusal(missingRefusal);
  }
  if (!entityIdsEqual(content.account_id, accountId)) {
    const mismatchRefusal = refusal(422, "content_account_mismatch", "Editorial content belongs to a different account");
    await markSystemDefect(store, job, input, mismatchRefusal);
    return outcomeFromRefusal(mismatchRefusal);
  }

  const alreadyPublishedPostId = postIdInteger(content.published_post_id);
  if (alreadyPublishedPostId) {
    await insertPublishLogBestEffort(store, logRow(job, input, "duplicate", alreadyPublishedPostId, null, {
      postId: alreadyPublishedPostId,
    }));
    await completeJob(store, job, input, {
      status: "succeeded",
      postId: alreadyPublishedPostId,
      error: null,
      attempts: null,
      nextRunAt: null,
      backoff: null,
    });
    return {
      ok: true,
      status: 200,
      code: "already_published",
      message: "Editorial content already has a published post",
      postId: alreadyPublishedPostId,
      replayed: true,
    };
  }

  const mediaAssets = await store.readMediaAssets(contentId);
  const budgetHardStop = deps.budgetHardStop === true || await store.readBudgetHardStop(accountId);
  const latestApproval = await store.readLatestApproval(contentId, accountId);
  const explicitApproval = approvalIsFreshAndMatching(latestApproval, contentId, accountId, now);
  const eligibilityRefusal = validatePublishEligibility(content, account, mediaAssets, {
    ...deps,
    budgetHardStop,
    explicitApproval,
  });
  if (eligibilityRefusal) {
    if (eligibilityRefusal.manual) {
      await markManualReview(store, job, input, eligibilityRefusal);
    } else {
      await settleOperationalRefusal(store, job, input, eligibilityRefusal, now);
    }
    return outcomeFromRefusal(eligibilityRefusal);
  }

  const mapped = buildCreatePostPayload(content, account, mediaAssets);
  if (!mapped.ok) {
    await markManualReview(store, job, input, mapped.refusal);
    return outcomeFromRefusal(mapped.refusal);
  }

  const authorId = numberValue(account.user_id);
  if (!authorId || !Number.isSafeInteger(authorId) || authorId <= 0 || authorId > 2147483647) {
    const authorRefusal = refusal(422, "account_user_missing", "Editorial account does not have a valid integer user id");
    await markSystemDefect(store, job, input, authorRefusal);
    return outcomeFromRefusal(authorRefusal);
  }

  let post: EditorialRow | null = null;
  try {
    post = await store.createPostIdempotent({
      authorId,
      operationId: input.idempotencyKey,
      payload: mapped.payload,
    });
  } catch {
    const plan = await markPublishFailure(store, job, input, now);
    return {
      ok: false,
      status: 500,
      code: plan.status === "dead" ? "publish_dead" : "publish_failed",
      message: plan.status === "dead"
        ? "Editorial publication failed permanently"
        : "Editorial publication failed and will retry with backoff",
      retryAt: plan.nextRunAt || undefined,
      attempts: plan.attempts,
    };
  }

  const postId = postIdInteger(post?.id);
  if (!postId) {
    const plan = await markPublishFailure(store, job, input, now);
    return {
      ok: false,
      status: 500,
      code: plan.status === "dead" ? "publish_dead" : "publish_failed",
      message: "Editorial publication did not return an integer post id",
      retryAt: plan.nextRunAt || undefined,
      attempts: plan.attempts,
    };
  }

  await insertPublishLogBestEffort(store, logRow(job, input, "succeeded", postId, null, { postId }));
  await completeJob(store, job, input, {
    status: "succeeded",
    postId,
    error: null,
    attempts: null,
    nextRunAt: null,
    backoff: null,
  });

  return {
    ok: true,
    status: 200,
    code: "published",
    message: "Editorial post published",
    postId,
    replayed: false,
  };
}

export function outcomeResponse(outcome: PublisherOutcome): Response {
  const body = outcome.ok
    ? {
      ok: true,
      data: {
        code: outcome.code,
        postId: outcome.postId,
        replayed: outcome.replayed === true,
      },
    }
    : {
      ok: false,
      error: {
        code: outcome.code,
        message: outcome.message,
        retryAt: outcome.retryAt,
        attempts: outcome.attempts,
      },
    };
  return new Response(JSON.stringify(body), {
    status: outcome.status,
    headers: { "Content-Type": "application/json" },
  });
}

export interface PublisherHandlerDeps extends PublisherDeps {
  cronSecret: string;
  serviceSecret?: string;
  store: EditorialStore;
}

export async function handlePublisherRequest(
  req: Request,
  deps: PublisherHandlerDeps,
): Promise<Response> {
  if (req.method !== "POST") {
    return outcomeResponse({ ok: false, status: 405, code: "method_not_allowed", message: "Method not allowed" });
  }
  if (!deps.serviceSecret && !deps.cronSecret) {
    return outcomeResponse({ ok: false, status: 503, code: "not_configured", message: "Publisher secret is not configured" });
  }
  if (!publisherAuthorized(req.headers, deps.cronSecret, deps.serviceSecret)) {
    return outcomeResponse({ ok: false, status: 403, code: "unauthorized", message: "Forbidden" });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return outcomeResponse({ ok: false, status: 400, code: "validation_error", message: "Invalid JSON body" });
  }

  try {
    const outcome = await executeEditorialPublish(deps.store, body, deps);
    return outcomeResponse(outcome);
  } catch {
    console.error("[editorial-publisher] unexpected store or completion failure");
    return outcomeResponse({ ok: false, status: 500, code: "internal_error", message: "Editorial publisher could not complete safely" });
  }
}
