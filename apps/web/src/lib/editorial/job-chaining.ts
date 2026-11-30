import { zodiacOrder } from "@dvnt/editorial/horoscope";
import { cosmicHoroscopeSlots } from "@dvnt/editorial/time";

// Deterministic idempotency keys mean a retry of the same unit of work
// converges on the same row instead of duplicating it. The editorial_jobs
// table enforces uniqueness on idempotency_key.
export function renderJobIdempotencyKey(contentId: string): string {
  return `render:${contentId}`;
}

export function publishJobIdempotencyKey(contentId: string): string {
  return `publish:${contentId}`;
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
