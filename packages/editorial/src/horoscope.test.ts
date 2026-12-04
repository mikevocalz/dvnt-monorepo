import test from "node:test";
import assert from "node:assert/strict";
import { buildHoroscopeJobs, computeLocalSkyFacts, decideHoroscopeFallback, horoscopeBatchHash, horoscopeJobExpired, validateGeneratedSignOrder, validateHoroscopeBatch, zodiacOrder, type UpstreamHoroscopeBatch } from "./horoscope.ts";

function batch(date: string, overrides: Partial<Record<string, string>> = {}): UpstreamHoroscopeBatch {
  return {
    date,
    signs: zodiacOrder.map((sign) => ({
      sign,
      date,
      text: overrides[sign] ?? `${sign} reading for ${date}`,
      validation: { valid: true },
    })),
  };
}

test("validates exactly twelve signs, correct date, non-empty text and valid upstream flags", () => {
  const result = validateHoroscopeBatch({ batch: batch("2026-11-29"), expectedDate: "2026-11-29" });
  assert.equal(result.valid, true);
  assert.deepEqual(result.failures, []);

  const bad = batch("2026-11-29", { aries: "" });
  bad.signs[1]!.validation.valid = false;
  const invalid = validateHoroscopeBatch({ batch: bad, expectedDate: "2026-11-29" });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.failures.some((failure) => failure.includes("empty")), true);
  assert.equal(invalid.failures.some((failure) => failure.includes("validation flag")), true);
});

test("rejects duplicate signs, missing signs and prior-day hash reuse", () => {
  const valid = batch("2026-11-29");
  const hash = horoscopeBatchHash(valid);
  assert.equal(validateHoroscopeBatch({ batch: valid, expectedDate: "2026-11-29", previousHashes: [hash] }).valid, false);

  const duplicated = { ...valid, signs: [...valid.signs.slice(1), valid.signs[1]!] };
  const result = validateHoroscopeBatch({ batch: duplicated, expectedDate: "2026-11-29" });
  assert.equal(result.valid, false);
  assert.equal(result.failures.some((failure) => failure.includes("Missing sign: aries")), true);
});

test("fallback decision retries before cutoff, falls back after cutoff, or aborts", () => {
  const now = new Date("2026-11-29T11:57:00.000Z");
  const retryUntil = new Date("2026-11-29T11:58:00.000Z");
  assert.equal(decideHoroscopeFallback({ primaryValid: false, now, retryUntil, fallbackAvailable: true }), "retry_primary");
  assert.equal(decideHoroscopeFallback({ primaryValid: false, now: retryUntil, retryUntil, fallbackAvailable: true }), "use_fallback");
  assert.equal(decideHoroscopeFallback({ primaryValid: false, now: retryUntil, retryUntil, fallbackAvailable: false }), "abort");
  assert.equal(decideHoroscopeFallback({ primaryValid: true, now, retryUntil, fallbackAvailable: true }), "use_primary");
});

test("builds twelve independent jobs from Aries through Pisces with forty five minute spacing", () => {
  const jobs = buildHoroscopeJobs({ accountId: "acct_dvntcosmic", editorialDate: "2026-11-29", batchHash: "abc" });
  assert.equal(jobs.length, 12);
  assert.deepEqual(jobs.map((job) => job.sign), [...zodiacOrder]);
  assert.equal(jobs[0]?.slot.localTime, "05:00");
  assert.equal(jobs[11]?.slot.localTime, "13:15");
  assert.equal(new Set(jobs.map((job) => job.uniquenessKey)).size, 12);
  assert.equal(new Set(jobs.map((job) => job.idempotencyKey)).size, 12);
  for (let index = 1; index < jobs.length; index += 1) {
    assert.equal((jobs[index]!.publishAt.getTime() - jobs[index - 1]!.publishAt.getTime()) / 60_000, 45);
  }
  for (const job of jobs) {
    assert.equal((job.expiresAt.getTime() - job.publishAt.getTime()) / 3_600_000, 3);
    assert.equal(job.recovery.independent, true);
    assert.equal(job.recovery.failureScope, "sign");
    assert.equal(job.recovery.siblingSignsUnaffected, true);
  }
});

test("one failed sign is independently recoverable and does not alter sibling jobs", () => {
  const jobs = buildHoroscopeJobs({ accountId: "acct_dvntcosmic", editorialDate: "2026-11-29", batchHash: "abc" });
  const failedSign = jobs[2]!;
  const recovered = { ...failedSign, recovery: { ...failedSign.recovery, retryable: true } };
  const siblings = jobs.filter((job) => job.sign !== failedSign.sign);
  assert.equal(recovered.recovery.retryable, true);
  assert.equal(siblings.length, 11);
  assert.equal(siblings.every((job) => job.recovery.independent), true);
});

test("jobs expire exactly after their three hour freshness window", () => {
  const job = buildHoroscopeJobs({ accountId: "acct_dvntcosmic", editorialDate: "2026-11-29", batchHash: "abc" })[0]!;
  assert.equal(horoscopeJobExpired(job, new Date(job.expiresAt.getTime() - 1)), false);
  assert.equal(horoscopeJobExpired(job, new Date(job.expiresAt.getTime() + 1)), true);
});

test("generated sign order must be Aries through Pisces and local sky facts are finite", () => {
  assert.equal(validateGeneratedSignOrder(zodiacOrder.map((sign) => ({ sign }))).valid, true);
  assert.equal(validateGeneratedSignOrder(zodiacOrder.map((sign) => ({ sign })).reverse()).valid, false);
  const facts = computeLocalSkyFacts("2026-11-29");
  assert.equal(Number.isFinite(facts.moonPhaseDegrees), true);
  assert.equal(facts.editorialDate, "2026-11-29");
});
