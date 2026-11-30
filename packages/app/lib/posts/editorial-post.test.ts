import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_EDITORIAL_DISCLOSURE_LABEL,
  COSMIC_ENTERTAINMENT_LABEL,
  editorialDisclosureForPost,
  isEditorialPost,
  selectCosmicPostForHome,
} from "./editorial-post.ts";

type FixturePost = {
  id: string;
  author: {
    id: string;
    username: string;
    accountKind?: string;
    account_kind?: string;
    editorial?: Record<string, unknown>;
  };
};

function post(
  id: string,
  options: {
    accountKind?: string;
    snake?: boolean;
    channel?: string;
    zodiacSign?: string;
    source?: { name: string; url?: string };
  } = {},
): FixturePost {
  const key = options.snake ? "account_kind" : "accountKind";
  return {
    id,
    author: {
      id: `author-${id}`,
      username: id,
      ...(options.accountKind ? { [key]: options.accountKind } : {}),
      ...(options.channel || options.zodiacSign || options.source
        ? {
            editorial: {
              ...(options.channel ? { channel: options.channel } : {}),
              ...(options.zodiacSign ? { zodiacSign: options.zodiacSign } : {}),
              ...(options.source ? { source: options.source } : {}),
            },
          }
        : {}),
    },
  };
}

test("editorial authorship comes only from explicit account metadata", () => {
  assert.equal(isEditorialPost(post("camel", { accountKind: "editorial" })), true);
  assert.equal(isEditorialPost(post("snake", { accountKind: "editorial", snake: true })), true);
  assert.equal(isEditorialPost(post("member", { accountKind: "member" })), false);
  assert.equal(isEditorialPost(post("cosmic")), false, "a username is never evidence");
});

test("Cosmic home selection prefers the member sign over input rank", () => {
  const taurus = post("taurus", { accountKind: "editorial", channel: "cosmic", zodiacSign: "taurus" });
  const leo = post("leo", { accountKind: "editorial", channel: "cosmic", zodiacSign: "leo" });
  const selected = selectCosmicPostForHome({
    memberZodiacSign: "Leo",
    posts: [taurus, leo],
  });
  assert.equal(selected, leo);
});

test("Cosmic home selection falls back to one ranked post per load", () => {
  const first = post("first", { accountKind: "editorial", channel: "cosmic", zodiacSign: "taurus" });
  const second = post("second", { accountKind: "editorial", channel: "cosmic", zodiacSign: "leo" });
  assert.equal(selectCosmicPostForHome({ memberZodiacSign: null, posts: [first, second] }), first);
  assert.equal(selectCosmicPostForHome({ memberZodiacSign: "aries", posts: [first, second] }), first);
  assert.notEqual(selectCosmicPostForHome({ posts: [first, second] }), second);
});

test("Cosmic selection ignores non-Cosmic editorial posts", () => {
  const culture = post("culture", { accountKind: "editorial", channel: "culture" });
  assert.equal(selectCosmicPostForHome({ posts: [culture] }), null);
});

test("editorial disclosure uses exact labels and render-ready source data", () => {
  const cosmic = post("cosmic", {
    accountKind: "editorial",
    channel: "cosmic",
    zodiacSign: "leo",
    source: { name: "CosmyDay", url: "https://example.test/source" },
  });
  assert.deepEqual(editorialDisclosureForPost(cosmic), {
    disclosureLabel: "AI-assisted editorial",
    entertainmentLabel: "Astrology for entertainment",
    source: {
      name: "CosmyDay",
      url: "https://example.test/source",
      text: "Source: CosmyDay",
    },
  });
  assert.equal(AI_EDITORIAL_DISCLOSURE_LABEL, "AI-assisted editorial");
  assert.equal(COSMIC_ENTERTAINMENT_LABEL, "Astrology for entertainment");
});

test("non-Cosmic editorial carries only the AI disclosure and members carry none", () => {
  const culture = post("culture", { accountKind: "editorial", channel: "culture" });
  assert.deepEqual(editorialDisclosureForPost(culture), {
    disclosureLabel: "AI-assisted editorial",
    entertainmentLabel: null,
    source: null,
  });
  assert.equal(editorialDisclosureForPost(post("member", { accountKind: "member" })), null);
});
