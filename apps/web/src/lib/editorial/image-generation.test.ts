import test from "node:test";
import assert from "node:assert/strict";
import { editorialAccounts } from "@dvnt/editorial/accounts";
import {
  artworkTargetForFormat,
  buildEditorialArtworkPrompt,
  evaluateEditorialAiImageGates,
  redactSecretMaterial,
  estimateOpenAiImageCostUsd,
} from "./image-generation.ts";
import { makeAccountRow, makeContentRow, makeJobRow } from "./test-fakes.ts";

function accountConfig(handle: string) {
  const account = editorialAccounts.find((candidate) => candidate.handle === handle);
  assert.ok(account);
  return account;
}

function promptFor(handle: string) {
  return buildEditorialArtworkPrompt({
    account: accountConfig(handle),
    content: makeContentRow({ sign: "aries" }),
    format: "feed",
    headline: "Aries enters a violet room",
    summary: "A compact editorial summary.",
    kicker: "daily horoscope",
    dateLabel: "2026-11-29",
  });
}

test("artwork prompt is deterministic and editorial safe", () => {
  const first = promptFor("@dvntcosmic");
  const second = promptFor("@dvntcosmic");
  assert.equal(first, second);
  for (const required of [
    "no typography",
    "no logos",
    "no watermarks",
    "no real people",
    "no fabricated archival photograph",
    "Satori renderer",
    "teal and violet glass",
  ]) {
    assert.ok(first.includes(required), required);
  }
});

test("cosmic prompt uses sign, zodiac symbol, and element as abstract celestial art", () => {
  const prompt = promptFor("@dvntcosmic");
  assert.match(prompt, /aries/i);
  assert.match(prompt, /ram-horn linework/);
  assert.match(prompt, /curved ram horns forged from teal and violet nebula glass/);
  assert.match(prompt, /cardinal modality/);
  assert.match(prompt, /fire element/);
  assert.match(prompt, /abstract celestial artwork/);
  assert.match(prompt, /rather than readable glyphs or typography/);
});

test("cosmic prompt refuses to invent a missing sign", () => {
  assert.throws(() => buildEditorialArtworkPrompt({
    account: accountConfig("@dvntcosmic"),
    content: makeContentRow({ sign: null }),
    format: "feed",
    headline: "Daily horoscope",
    summary: "A compact editorial summary.",
    kicker: "daily horoscope",
    dateLabel: "2026-11-29",
  }), /cosmic_ai_artwork_sign_missing/);
});

test("After Dark prompt bans photoreal people", () => {
  const prompt = promptFor("@dvntafterdark");
  assert.match(prompt, /no photoreal people/);
  assert.match(prompt, /no photographic human bodies/);
  assert.match(prompt, /abstract sculptural form/);
});

test("Escapes prompt bans fake bookable real estate", () => {
  const prompt = promptFor("@dvntescapes");
  assert.match(prompt, /fictional concept design/);
  assert.match(prompt, /bookable real-estate offering/);
  assert.match(prompt, /Do not present a real hotel/);
});

test("custom artwork targets use feed and story dimensions for gpt-image-2.5 models", () => {
  assert.deepEqual(artworkTargetForFormat("feed", "gpt-image-2.5-flare"), {
    width: 1088,
    height: 1360,
    size: "1088x1360",
    preferredSize: "1088x1360",
    customSize: true,
    cropRequired: false,
  });
  assert.deepEqual(artworkTargetForFormat("story", "gpt-image-2.5-flare"), {
    width: 1088,
    height: 1920,
    size: "1088x1920",
    preferredSize: "1088x1920",
    customSize: true,
    cropRequired: false,
  });
});

test("standard-only models use documented portrait fallback with crop metadata", () => {
  const target = artworkTargetForFormat("story", "gpt-image-1");
  assert.equal(target.size, "1024x1536");
  assert.equal(target.preferredSize, "1088x1920");
  assert.equal(target.cropRequired, true);
  assert.match(target.cropNote ?? "", /object-fit cover/);
});

test("all image gates are required", () => {
  const base = {
    env: { EDITORIAL_AI_IMAGES_ENABLED: "true" },
    systemSettings: {
      singleton_key: "global" as const,
      emergency_stop: false,
      production_publishing_enabled: false,
      paid_generation_enabled: true,
    },
    account: makeAccountRow({ config: { ai_images_enabled: true } }),
    content: makeContentRow({ metadata: { aiImageOptIn: true } }),
    job: makeJobRow(),
  };
  assert.equal(evaluateEditorialAiImageGates(base).enabled, true);
  assert.equal(evaluateEditorialAiImageGates({ ...base, env: { EDITORIAL_AI_IMAGES_ENABLED: "false" } }).enabled, false);
  assert.equal(evaluateEditorialAiImageGates({ ...base, account: makeAccountRow() }).enabled, false);
  assert.equal(evaluateEditorialAiImageGates({ ...base, content: makeContentRow() }).enabled, false);
  assert.equal(evaluateEditorialAiImageGates({
    ...base,
    systemSettings: { ...base.systemSettings, paid_generation_enabled: false },
  }).enabled, false);
});

test("nested job payload opt-in is accepted and provenance is recorded", () => {
  const result = evaluateEditorialAiImageGates({
    env: { EDITORIAL_AI_IMAGES_ENABLED: "true" },
    systemSettings: {
      singleton_key: "global",
      emergency_stop: false,
      production_publishing_enabled: false,
      paid_generation_enabled: true,
    },
    account: makeAccountRow({ metadata: { ai: { images: { enabled: true } } } }),
    content: makeContentRow(),
    job: makeJobRow({ payload: { ai: { images: { optIn: true } } } }),
  });
  assert.equal(result.enabled, true);
  assert.equal(result.provenance.account, "account.metadata.ai.images.enabled");
  assert.equal(result.provenance.optIn, "job.payload.ai.images.optIn");
});

test("secret material is redacted from operational error text", () => {
  const redacted = redactSecretMaterial("provider failed with sk-test-secret-value in the message", {
    OPENAI_API_KEY: "sk-test-secret-value",
  });
  assert.equal(redacted.includes("sk-test-secret-value"), false);
  assert.match(redacted, /\[redacted\]/);
});


test("gpt-image cost estimate uses published standard token rates", () => {
  const cost = estimateOpenAiImageCostUsd("gpt-image-2.5-flare", { inputTokens: 325, outputTokens: 1587 });
  assert.equal(cost, 0.049235);
  assert.equal(estimateOpenAiImageCostUsd("unknown-image-model", { inputTokens: 325, outputTokens: 1587 }), null);
});
