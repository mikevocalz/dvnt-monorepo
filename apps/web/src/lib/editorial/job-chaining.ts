import { zodiacOrder } from "@dvnt/editorial/horoscope";
import { cosmicHoroscopeSlots } from "@dvnt/editorial/time";

// Deterministic idempotency keys mean a retry of the same unit of work
// converges on the same row instead of duplicating it. The editorial_jobs
// table enforces uniqueness on idempotency_key and accepts only letters,
// numbers, underscores and hyphens, so these prefixes use underscores.
export function renderJobIdempotencyKey(contentId: string): string {
  return `render_${contentId}`;
}

export function publishJobIdempotencyKey(contentId: string): string {
  return `publish_${contentId}`;
}

const FRESHNESS_MS = 3 * 3_600_000;

// A render job is due the moment it is created: the render itself is cheap
// and the downstream publish job carries the real schedule.
export function buildRenderJobRow(input: {
  accountId: string;
  contentId: string;
  now: Date;
  sign?: string;
  targetPublishAt?: Date;
}): Record<string, unknown> {
  const nowIso = input.now.toISOString();
  return {
    account_id: input.accountId,
    content_id: input.contentId,
    job_type: "render",
    status: "pending",
    run_at: nowIso,
    publish_at: nowIso,
    fresh_until: new Date(input.now.getTime() + FRESHNESS_MS).toISOString(),
    idempotency_key: renderJobIdempotencyKey(input.contentId),
    payload: {
      contentId: input.contentId,
      ...(input.sign ? { sign: input.sign } : {}),
      ...(input.targetPublishAt ? { targetPublishAt: input.targetPublishAt.toISOString() } : {}),
    },
  };
}

// Studio uses the same deterministic continuation row but writes through its
// existing transactional pg client rather than the Supabase worker store.
export function buildRenderJobInsert(input: {
  accountId: string;
  contentId: string;
  now: Date;
}): { row: Record<string, unknown>; text: string; values: readonly unknown[] } {
  const row = buildRenderJobRow(input);
  return {
    row,
    text: `insert into public.editorial_jobs(
       account_id, content_id, job_type, status, run_at, publish_at, fresh_until,
       idempotency_key, payload
     ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
     on conflict (idempotency_key) do nothing`,
    values: [
      row.account_id,
      row.content_id,
      row.job_type,
      row.status,
      row.run_at,
      row.publish_at,
      row.fresh_until,
      row.idempotency_key,
      JSON.stringify(row.payload ?? {}),
    ],
  };
}

export interface RenderContinuationQueryClient {
  query(text: string, values: readonly unknown[]): Promise<{ rowCount?: number | null }>;
}

export async function enqueueRenderContinuation(
  client: RenderContinuationQueryClient,
  input: { accountId: string; contentId: string; now: Date },
): Promise<{ idempotencyKey: string; inserted: boolean }> {
  const renderInsert = buildRenderJobInsert(input);
  const result = await client.query(renderInsert.text, renderInsert.values);
  return {
    idempotencyKey: String(renderInsert.row.idempotency_key),
    inserted: result.rowCount === 1,
  };
}

// A publish job inherits the content row's schedule. fresh_until is the
// staleness bound: three hours after the intended slot the post is no longer
// fresh enough to publish.
export function buildPublishJobRow(input: {
  accountId: string;
  contentId: string;
  publishAt: Date;
}): Record<string, unknown> {
  const publishIso = input.publishAt.toISOString();
  return {
    account_id: input.accountId,
    content_id: input.contentId,
    job_type: "publish",
    status: "pending",
    run_at: publishIso,
    publish_at: publishIso,
    fresh_until: new Date(input.publishAt.getTime() + FRESHNESS_MS).toISOString(),
    idempotency_key: publishJobIdempotencyKey(input.contentId),
    payload: { contentId: input.contentId },
  };
}

// Per-sign publish slots: aries at 07:00 America/New_York, then one sign every
// ten minutes in canonical zodiac order, pisces last at 08:50. The conversion
// to UTC goes through the package time utilities so daylight-saving shifts
// stay correct.
export function horoscopeSlotForSign(accountId: string, editorialDate: string, sign: string): { publishAt: Date; sequence: number } | undefined {
  const index = zodiacOrder.indexOf(sign as never);
  if (index < 0) return undefined;
  const slots = cosmicHoroscopeSlots(accountId, editorialDate);
  const slot = slots[index];
  if (!slot) return undefined;
  return { publishAt: slot.publishAt, sequence: index };
}
