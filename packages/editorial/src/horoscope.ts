import { Body, EclipticLongitude, MoonPhase } from "astronomy-engine";
import { exactContentHash } from "./dedupe.ts";
import type { ZodiacSign } from "./schemas.ts";
import { zodiacSignSchema } from "./schemas.ts";
import { cosmicHoroscopeSlots, parseEditorialDate, zonedTimeToUtc, type EditorialSlot } from "./time.ts";
import { EDITORIAL_TIME_ZONE } from "./accounts.ts";

export const zodiacOrder = zodiacSignSchema.options;

export interface UpstreamHoroscopeSign {
  sign: string;
  date: string;
  text: string;
  validation: { valid: boolean };
}

export interface UpstreamHoroscopeBatch {
  date: string;
  signs: readonly UpstreamHoroscopeSign[];
  rawHash?: string;
}

export interface HoroscopeValidationResult {
  valid: boolean;
  failures: string[];
  batchHash: string;
}

export function horoscopeBatchHash(batch: UpstreamHoroscopeBatch): string {
  const canonical = zodiacOrder.map((sign) => batch.signs.find((item) => item.sign.toLowerCase() === sign)?.text ?? "");
  return exactContentHash(`${batch.date}|${canonical.join("|")}`);
}

export function validateHoroscopeBatch(input: {
  batch: UpstreamHoroscopeBatch;
  expectedDate: string;
  previousHashes?: readonly string[];
}): HoroscopeValidationResult {
  const failures: string[] = [];
  const batchHash = input.batch.rawHash ?? horoscopeBatchHash(input.batch);
  if (input.batch.date !== input.expectedDate) failures.push("Batch date does not match editorial date");
  if (input.batch.signs.length !== 12) failures.push("Batch must contain exactly 12 signs");

  const seen = new Set<string>();
  for (const item of input.batch.signs) {
    const normalized = item.sign.toLowerCase();
    if (!zodiacSignSchema.safeParse(normalized).success) failures.push(`Invalid sign: ${item.sign}`);
    if (seen.has(normalized)) failures.push(`Duplicate sign: ${item.sign}`);
    seen.add(normalized);
    if (item.date !== input.expectedDate) failures.push(`${item.sign} date does not match editorial date`);
    if (item.text.trim().length === 0) failures.push(`${item.sign} text is empty`);
    if (!item.validation.valid) failures.push(`${item.sign} upstream validation flag is false`);
  }

  for (const sign of zodiacOrder) {
    if (!seen.has(sign)) failures.push(`Missing sign: ${sign}`);
  }
  if ((input.previousHashes ?? []).includes(batchHash)) failures.push("Batch repeats a prior-day hash");

  return { valid: failures.length === 0, failures, batchHash };
}

export type HoroscopeFallbackDecision = "use_primary" | "retry_primary" | "use_fallback" | "abort";

export function decideHoroscopeFallback(input: {
  primaryValid: boolean;
  now: Date;
  retryUntil: Date;
  fallbackAvailable: boolean;
}): HoroscopeFallbackDecision {
  if (input.primaryValid) return "use_primary";
  if (input.now.getTime() < input.retryUntil.getTime()) return "retry_primary";
  return input.fallbackAvailable ? "use_fallback" : "abort";
}

export interface LocalSkyFacts {
  editorialDate: string;
  moonPhaseDegrees: number;
  retrogradeBodies: string[];
  computedAt: string;
}

function normalizedLongitudeDelta(today: number, yesterday: number): number {
  let delta = today - yesterday;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return delta;
}

export function computeLocalSkyFacts(editorialDate: string): LocalSkyFacts {
  const date = parseEditorialDate(editorialDate);
  const noon = zonedTimeToUtc({ ...date, hour: 12, minute: 0 }, EDITORIAL_TIME_ZONE);
  const yesterday = new Date(noon.getTime() - 24 * 3_600_000);
  const watched = [Body.Mercury, Body.Venus, Body.Mars, Body.Jupiter, Body.Saturn, Body.Uranus, Body.Neptune, Body.Pluto];
  const retrogradeBodies = watched
    .filter((body) => normalizedLongitudeDelta(EclipticLongitude(body, noon), EclipticLongitude(body, yesterday)) < 0)
    .map((body) => body.toString().toLowerCase());

  return {
    editorialDate,
    moonPhaseDegrees: MoonPhase(noon),
    retrogradeBodies,
    computedAt: noon.toISOString(),
  };
}

export interface HoroscopeJob {
  accountId: string;
  editorialDate: string;
  sign: ZodiacSign;
  slot: EditorialSlot;
  publishAt: Date;
  expiresAt: Date;
  uniquenessKey: string;
  idempotencyKey: string;
  recovery: {
    independent: true;
    failureScope: "sign";
    retryable: boolean;
    siblingSignsUnaffected: true;
  };
}

export function buildHoroscopeJobs(input: {
  accountId: string;
  editorialDate: string;
  batchHash: string;
  retryable?: boolean;
}): HoroscopeJob[] {
  const slots = cosmicHoroscopeSlots(input.accountId, input.editorialDate);
  if (slots.length !== 12) throw new Error(`Expected 12 Cosmic slots, received ${slots.length}`);
  return zodiacOrder.map((sign, index) => {
    const slot = slots[index]!;
    const uniquenessKey = `${input.accountId}|${input.editorialDate}|${sign}`;
    return {
      accountId: input.accountId,
      editorialDate: input.editorialDate,
      sign,
      slot,
      publishAt: slot.publishAt,
      expiresAt: new Date(slot.publishAt.getTime() + 3 * 3_600_000),
      uniquenessKey,
      idempotencyKey: exactContentHash(`${uniquenessKey}|${input.batchHash}`),
      recovery: {
        independent: true,
        failureScope: "sign",
        retryable: input.retryable ?? true,
        siblingSignsUnaffected: true,
      },
    };
  });
}

export function horoscopeJobExpired(job: HoroscopeJob, now: Date): boolean {
  return now.getTime() > job.expiresAt.getTime();
}

export function validateGeneratedSignOrder(signs: readonly { sign: ZodiacSign }[]): { valid: boolean; failures: string[] } {
  const failures: string[] = [];
  if (signs.length !== 12) failures.push("Generated output must contain exactly 12 signs");
  signs.forEach((item, index) => {
    if (item.sign !== zodiacOrder[index]) failures.push(`Sign at index ${index} must be ${zodiacOrder[index]}`);
  });
  return { valid: failures.length === 0, failures };
}
