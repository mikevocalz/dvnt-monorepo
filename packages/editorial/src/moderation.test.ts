import test from "node:test";
import assert from "node:assert/strict";
import { getEditorialAccount } from "./accounts.ts";
import { moderateDeterministic } from "./moderation.ts";
import type { GeneratedPost, SourceReference } from "./schemas.ts";

function source(id: string, host = "example.com"): SourceReference {
  return {
    id,
    provider: "Fixture Provider",
    title: `Fixture ${id}`,
    url: `https://${host}/${id}`,
    publishedAt: "2026-11-29T11:00:00.000Z",
    fetchedAt: "2026-11-29T12:00:00.000Z",
    license: "CC0",
    attribution: "Fixture Provider",
    termsUrl: `https://${host}/terms`,
    termsCheckedAt: "2026-11-29",
    reuseAllowed: true,
    independent: true,
  };
}

function post(overrides: Partial<GeneratedPost> = {}): GeneratedPost {
  return {
    headline: "Moonlit news without drama",
    caption: "A concise original caption with the source linked.",
    summary: "A concise original summary.",
    altText: "Editorial card with moon artwork.",
    category: "moon phases",
    disclosures: ["AI-assisted editorial", "Astrology for entertainment"],
    hashtags: [],
    claims: [{ text: "The source reported the event.", sourceIds: ["s1"], material: true }],
    sourceIds: ["s1"],
    ...overrides,
  };
}

const media = [{ assetId: "m1", width: 1200, height: 1200, format: "webp", altText: "Moon artwork", licence: "CC0", attribution: "Fixture", reuseAllowed: true }];

test("moderation passes a valid sourced post", () => {
  const result = moderateDeterministic({
    account: getEditorialAccount("@dvntcosmic"),
    post: post(),
    sources: [source("s1")],
    media,
    now: new Date("2026-11-29T12:00:00.000Z"),
  });
  assert.equal(result.decision, "pass");
  assert.deepEqual(result.reasons, []);
});

test("moderation refuses banned phrases and missing disclosures", () => {
  const result = moderateDeterministic({
    account: getEditorialAccount("@dvntcosmic"),
    post: post({ caption: "A cosmic queen moment.", disclosures: ["AI-assisted editorial"] }),
    sources: [source("s1")],
    media,
  });
  assert.equal(result.decision, "refuse");
  assert.equal(result.reasons.some((item) => item.code === "banned_phrase"), true);
  assert.equal(result.reasons.some((item) => item.code === "missing_disclosure"), true);
});

test("moderation refuses unsupported quoted speech as a fabricated quote risk", () => {
  const result = moderateDeterministic({
    account: getEditorialAccount("@dvntcosmic"),
    post: post({ caption: 'The mayor said "this changes everything for the city" today.' }),
    sources: [source("s1")],
    media,
  });
  assert.equal(result.decision, "refuse");
  assert.equal(result.reasons.some((item) => item.code === "possible_fabricated_quote"), true);
});

test("wire refuses material claims without two independent sources", () => {
  const wirePost = post({
    disclosures: ["AI-assisted editorial"],
    category: "legislation",
    claims: [{ text: "The bill passed committee.", sourceIds: ["s1"], material: true }],
  });
  const result = moderateDeterministic({ account: getEditorialAccount("@dvntwire"), post: wirePost, sources: [source("s1")], media });
  assert.equal(result.decision, "refuse");
  assert.equal(result.reasons.some((item) => item.code === "wire_needs_two_sources"), true);
});

test("wire passes two independent source support", () => {
  const wirePost = post({
    disclosures: ["AI-assisted editorial"],
    category: "legislation",
    claims: [{ text: "The bill passed committee.", sourceIds: ["s1", "s2"], material: true }],
    sourceIds: ["s1", "s2"],
  });
  const result = moderateDeterministic({ account: getEditorialAccount("@dvntwire"), post: wirePost, sources: [source("s1", "one.com"), source("s2", "two.com")], media });
  assert.equal(result.decision, "pass");
});

test("hard account rules refuse unseen unlabelled folklore and escapes fake real concepts", () => {
  const unseen = moderateDeterministic({
    account: getEditorialAccount("@dvntunseen"),
    post: post({ disclosures: ["AI-assisted editorial"], caption: "A forest creature appears in local folklore." }),
    sources: [source("s1")],
    media,
  });
  assert.equal(unseen.decision, "refuse");
  assert.equal(unseen.reasons.some((item) => item.code === "unseen_missing_evidence_label"), true);

  const escapes = moderateDeterministic({
    account: getEditorialAccount("@dvntescapes"),
    post: post({ disclosures: ["AI-assisted editorial"], caption: "This AI-generated concept hotel is available to book now." }),
    sources: [source("s1")],
    media,
  });
  assert.equal(escapes.decision, "refuse");
  assert.equal(escapes.reasons.some((item) => item.code === "escapes_concept_presented_real"), true);
});

test("after dark refuses photoreal AI imagery of people", () => {
  const result = moderateDeterministic({
    account: getEditorialAccount("@dvntafterdark"),
    post: post({ disclosures: ["AI-assisted editorial"], category: "fine-art photography" }),
    sources: [source("s1")],
    media: [{ ...media[0]!, aiGenerated: true, photorealisticPeople: true }],
  });
  assert.equal(result.decision, "refuse");
  assert.equal(result.reasons.some((item) => item.code === "after_dark_photoreal_ai_people"), true);
});

test("duplicate and classifier results produce structured decisions", () => {
  const duplicate = moderateDeterministic({
    account: getEditorialAccount("@dvntcosmic"),
    post: post(),
    sources: [source("s1")],
    media,
    exactDuplicate: true,
  });
  assert.equal(duplicate.decision, "refuse");

  const flagged = moderateDeterministic({
    account: getEditorialAccount("@dvntcosmic"),
    post: post(),
    sources: [source("s1")],
    media,
    classification: { flagged: true, categories: { harassment: true }, provider: "openai", model: "fixture" },
  });
  assert.equal(flagged.decision, "manual");
});
