import test from "node:test";
import assert from "node:assert/strict";
import { generatedPostSchema, horoscopeBatchOutputSchema, moderationResultSchema, sourceReferenceSchema, zodiacSignSchema } from "./schemas.ts";

const validPost = {
  headline: "A concise headline",
  caption: "A concise original caption.",
  summary: "A concise original summary.",
  altText: "A text description of the editorial card.",
  category: "news",
  disclosures: ["AI-assisted editorial"],
  hashtags: ["#dvnt"],
  claims: [{ text: "The council published the bill.", sourceIds: ["source-1"], material: true }],
  sourceIds: ["source-1"],
};

test("generated post schema accepts a strict valid object", () => {
  const parsed = generatedPostSchema.parse(validPost);
  assert.equal(parsed.headline, validPost.headline);
  assert.equal(parsed.claims[0]?.sourceIds[0], "source-1");
});

test("generated post schema rejects unknown keys and publish or config commands", () => {
  assert.equal(generatedPostSchema.safeParse({ ...validPost, publishNow: true }).success, false);
  assert.equal(generatedPostSchema.safeParse({ ...validPost, toolCalls: [{ name: "publish" }] }).success, false);
  assert.equal(generatedPostSchema.safeParse({ ...validPost, config: { publish: true } }).success, false);
});

test("generated post schema enforces maximum lengths", () => {
  assert.equal(generatedPostSchema.safeParse({ ...validPost, headline: "x".repeat(121) }).success, false);
  assert.equal(generatedPostSchema.safeParse({ ...validPost, caption: "x".repeat(2201) }).success, false);
});

test("source reference schema requires reusable rights metadata", () => {
  const source = {
    id: "source-1",
    provider: "Example",
    title: "Example story",
    url: "https://example.com/story",
    fetchedAt: "2026-11-29T12:00:00.000Z",
    license: "CC0",
    attribution: "Example",
    termsUrl: "https://example.com/terms",
    termsCheckedAt: "2026-11-29",
    reuseAllowed: true,
    independent: true,
  };
  assert.equal(sourceReferenceSchema.safeParse(source).success, true);
  assert.equal(sourceReferenceSchema.safeParse({ ...source, extraLicenceField: true }).success, false);
});

test("moderation result schema accepts structured decisions only", () => {
  const result = moderationResultSchema.parse({
    decision: "manual",
    reasons: [{ code: "semantic_duplicate", severity: "warning", message: "Review required" }],
    checkedAt: "2026-11-29T12:00:00.000Z",
  });
  assert.equal(result.decision, "manual");
  assert.equal(moderationResultSchema.safeParse({ decision: "publish", reasons: [], checkedAt: "2026-11-29T12:00:00.000Z" }).success, false);
});

test("horoscope schema requires exactly twelve valid signs", () => {
  const sign = {
    sign: "aries",
    headline: "Aries rises",
    dailyReading: "The day rewards direct action.",
    love: "Say the honest thing.",
    careerAndMoney: "Check the details twice.",
    todaysEnergy: "Bright and quick",
    luckyColour: "gold",
    luckyNumber: 7,
    mostCompatibleSign: "leo",
    closingLine: "Move first, kindly.",
    disclosure: "Astrology for entertainment",
  };
  const signs = zodiacSignSchema.options.map((name) => ({ ...sign, sign: name }));
  assert.equal(horoscopeBatchOutputSchema.safeParse({ editorialDate: "2026-11-29", signs }).success, true);
  assert.equal(horoscopeBatchOutputSchema.safeParse({ editorialDate: "2026-11-29", signs: signs.slice(1) }).success, false);
});
