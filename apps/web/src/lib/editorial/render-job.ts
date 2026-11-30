import type { EditorialAccountConfig } from "@dvnt/editorial/accounts";
import { editorialAccounts } from "@dvnt/editorial/accounts";
import type { DispatcherBody } from "./body.ts";
import type { EditorialStore, EditorialContentRow, EditorialAccountRow, EditorialSystemSettingsRow } from "./server-supabase.ts";
import type { MediaUploader } from "./bunny.ts";
import { editorialMediaKey } from "./bunny.ts";
import type { SatoriFontConfig } from "./fonts.ts";
import { renderEditorialCards, svgToWebp } from "./render.ts";
import { buildPublishJobRow } from "./job-chaining.ts";

export interface RenderJobDeps {
  store: EditorialStore;
  uploader: MediaUploader;
  fonts: readonly SatoriFontConfig[];
  now?: Date;
  convertSvg?: (svg: string) => Promise<Buffer>;
}

export interface EditorialEndpointResult {
  status: number;
  body: Record<string, unknown>;
}

function packageAccountForHandle(handle: string): EditorialAccountConfig | undefined {
  return editorialAccounts.find((candidate) => candidate.handle === handle);
}

function emergencyStopped(metadata: Record<string, unknown>, config: Record<string, unknown>): boolean {
  return metadata.emergency_stop === true || metadata.emergencyStop === true
    || config.emergency_stop === true || config.emergencyStop === true;
}

interface StoredGeneratedPost {
  headline?: string;
  summary?: string;
  caption?: string;
  altText?: string;
  category?: string;
  series?: string;
}

function storedPost(content: EditorialContentRow): StoredGeneratedPost {
  const record = content.metadata.record;
  if (record && typeof record === "object" && !Array.isArray(record)) {
    const post = (record as Record<string, unknown>).post;
    if (post && typeof post === "object" && !Array.isArray(post)) return post as StoredGeneratedPost;
  }
  return {};
}

export interface TemplateContentFields {
  headline: string;
  summary: string;
  caption?: string;
  kicker: string;
  dateLabel: string;
  altText: string;
}

// Alt text always originates in the content input: the generated post when
// present, then content-level metadata. The fallback is deterministic and
// branded, never fabricated detail.
export function extractTemplateFields(
  content: EditorialContentRow,
  account: EditorialAccountRow,
): TemplateContentFields {
  const post = storedPost(content);
  const headline = (post.headline ?? content.title ?? "").trim() || `${account.display_name} editorial`;
  const summary = (post.summary ?? content.summary ?? content.body ?? "").trim() || headline;
  const caption = (post.caption ?? "").trim() || undefined;
  const kicker = (post.series ?? post.category ?? content.kind ?? "editorial").trim();
  const metadataAlt = typeof content.metadata.altText === "string" ? content.metadata.altText : undefined;
  const altText = (post.altText ?? metadataAlt ?? "").trim()
    || `Editorial card for ${account.display_name} dated ${content.editorial_date}: ${headline}`;
  return { headline, summary, caption, kicker, dateLabel: content.editorial_date, altText };
}

export async function executeRenderJob(deps: RenderJobDeps, input: DispatcherBody): Promise<EditorialEndpointResult> {
  const { store } = deps;
  const now = deps.now ?? new Date();

  const job = await store.getJob(input.jobId);
  if (!job) return { status: 404, body: { ok: false, error: "job_not_found" } };
  if (job.idempotency_key !== input.idempotencyKey) {
    return { status: 409, body: { ok: false, error: "idempotency_mismatch" } };
  }
  if (job.job_type !== "render") {
    return { status: 422, body: { ok: false, error: "unsupported_job_type", jobType: job.job_type } };
  }
  if (job.status === "succeeded") {
    return { status: 200, body: { ok: true, alreadyRendered: true, jobId: job.id } };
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

  if (!job.content_id) {
    await safeComplete(store, job.id, "failed", "render job has no content id");
    return { status: 422, body: { ok: false, error: "job_missing_content" } };
  }

  const [content, account] = await Promise.all([
    store.getContent(job.content_id),
    store.getAccount(job.account_id),
  ]);
  if (!content) {
    await safeComplete(store, job.id, "failed", "content row missing");
    return { status: 404, body: { ok: false, error: "content_not_found" } };
  }
  if (content.account_id !== job.account_id) {
    await safeComplete(store, job.id, "failed", "content belongs to a different account");
    return { status: 409, body: { ok: false, error: "content_account_mismatch" } };
  }
  if (!account) {
    await safeComplete(store, job.id, "failed", "account row missing");
    return { status: 404, body: { ok: false, error: "account_not_found" } };
  }
  if (emergencyStopped(account.metadata, account.config)) {
    await safeComplete(store, job.id, "cancelled", "emergency stop engaged");
    return { status: 423, body: { ok: false, error: "emergency_stop" } };
  }
  const accountConfig = packageAccountForHandle(account.handle);
  if (!accountConfig) {
    await safeComplete(store, job.id, "failed", "no template account config for handle");
    return { status: 422, body: { ok: false, error: "unknown_account_handle" } };
  }

  try {
    await store.markJobRunning(job.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "job could not be marked running";
    await safeComplete(store, job.id, "failed", message.slice(0, 500));
    return { status: 409, body: { ok: false, error: "job_not_runnable", detail: message.slice(0, 200) } };
  }

  try {
    const fields = extractTemplateFields(content, account);
    const cards = await renderEditorialCards(
      { ...fields, account: accountConfig },
      deps.fonts,
    );
    const convert = deps.convertSvg ?? svgToWebp;

    const renderLicence = "DVNT original rendered editorial template";
    const reuseAllowed = true;
    const assets: {
      assetId: string;
      url: string;
      key: string;
      format: string;
      width: number;
      height: number;
      altText: string;
      licence: string;
      reuse_allowed: boolean;
    }[] = [];
    for (const card of cards) {
      const webp = await convert(card.svg);
      const key = editorialMediaKey(account.user_id, now);
      const uploaded = await deps.uploader.upload({ key, bytes: webp, contentType: "image/webp" });
      const assetId = await store.insertMediaAsset({
        account_id: account.id,
        content_id: content.id,
        kind: "render",
        url: uploaded.url,
        storage_path: key,
        width: card.width,
        height: card.height,
        status: "approved",
        licence: renderLicence,
        reuse_allowed: reuseAllowed,
        attribution: `${account.display_name} editorial template render`,
        rights: { altText: fields.altText, format: card.format, licence: renderLicence, reuseAllowed, reuse_allowed: reuseAllowed },
      });
      assets.push({
        assetId,
        url: uploaded.url,
        key,
        format: card.format,
        width: card.width,
        height: card.height,
        altText: fields.altText,
        licence: renderLicence,
        reuse_allowed: reuseAllowed,
      });
    }

    const metadata = {
      ...content.metadata,
      renderedAssets: assets.map((asset) => ({
        assetId: asset.assetId,
        url: asset.url,
        format: asset.format,
        altText: asset.altText,
        licence: asset.licence,
        reuse_allowed: asset.reuse_allowed,
      })),
    };
    await store.updateContent(content.id, {
      render_state: "rendered",
      metadata,
      licence: renderLicence,
      reuse_allowed: reuseAllowed,
    });

    // Chain exactly one publish job for approved content. Review or rejected
    // content never reaches the publisher through automation. The job carries
    // the content row's schedule: publish_at when the row has one, otherwise
    // it is due immediately. The deterministic idempotency key makes a repeat
    // insert a harmless no-op, so the render job completes succeeded either
    // way.
    let publishOutcome: Record<string, unknown>;
    if (content.status === "approved" && !content.approval_required) {
      const publishAt = content.publish_at ? new Date(content.publish_at) : now;
      try {
        const insert = await store.insertJob(buildPublishJobRow({
          accountId: account.id,
          contentId: content.id,
          publishAt,
        }));
        publishOutcome = { enqueued: true, alreadyExists: !insert.inserted, publishAt: publishAt.toISOString() };
      } catch (error) {
        publishOutcome = { enqueued: false, error: error instanceof Error ? error.message : "publish job insert failed" };
      }
    } else {
      publishOutcome = { enqueued: false, skipped: content.status };
    }

    await safeComplete(store, job.id, "succeeded");

    return {
      status: 200,
      body: { ok: true, jobId: job.id, contentId: content.id, altText: fields.altText, assets, publishJob: publishOutcome },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "render failed";
    await safeComplete(store, job.id, "failed", message.slice(0, 500));
    return { status: 500, body: { ok: false, error: "render_failed" } };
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
    // Completion can fail when the lease was never claimed; the structured
    // response still carries the outcome, so swallow rather than mask it.
  }
}
