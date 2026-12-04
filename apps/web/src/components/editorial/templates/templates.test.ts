import { test } from "node:test";
import assert from "node:assert/strict";
import { editorialAccounts } from "@dvnt/editorial/accounts";
import type { EditorialAccountConfig } from "@dvnt/editorial/accounts";
import type { EditorialTemplateInput, SatoriNode, SatoriChild } from "./types.ts";
import { templateRenderers } from "./index.ts";

function makeInput(account: EditorialAccountConfig, format: "feed" | "story" = "feed"): EditorialTemplateInput {
  return {
    headline: "A deterministic headline for testing",
    summary: "A deterministic summary used to exercise the template system.",
    caption: "caption text",
    kicker: "daily horoscope",
    dateLabel: "2026-11-29",
    altText: "Alt text supplied by the input",
    account,
    format,
  };
}

function serializeNode(node: SatoriNode): string {
  const walk = (child: SatoriChild): unknown => {
    if (child === null || child === undefined || typeof child === "boolean") return null;
    if (typeof child === "string" || typeof child === "number") return child;
    if (Array.isArray(child)) return child.map(walk);
    const element = child as SatoriNode;
    return { type: element.type, style: element.props.style ?? {}, children: walk(element.props.children) };
  };
  return JSON.stringify(walk(node));
}

function collectColors(node: SatoriNode, found: Set<string>): void {
  const walk = (child: SatoriChild): void => {
    if (!child || typeof child !== "object") return;
    if (Array.isArray(child)) {
      child.forEach(walk);
      return;
    }
    const element = child as SatoriNode;
    const style = element.props.style ?? {};
    for (const value of Object.values(style)) {
      if (typeof value === "string" && value.startsWith("#")) found.add(value.toLowerCase());
      if (typeof value === "string" && value.includes("#")) {
        for (const match of value.match(/#[0-9a-fA-F]{6}/g) ?? []) found.add(match.toLowerCase());
      }
    }
    walk(element.props.children);
  };
  walk(node);
}

test("all eight accounts have a registered template renderer", () => {
  for (const account of editorialAccounts) {
    assert.equal(typeof templateRenderers[account.handle], "function", `missing renderer for ${account.handle}`);
  }
});

test("templates are structurally distinct across every pair of accounts", () => {
  const signatures = new Map<string, string>();
  for (const account of editorialAccounts) {
    const node = templateRenderers[account.handle](makeInput(account));
    signatures.set(account.handle, serializeNode(node));
  }
  const handles = [...signatures.keys()];
  for (let left = 0; left < handles.length; left += 1) {
    for (let right = left + 1; right < handles.length; right += 1) {
      assert.notEqual(
        signatures.get(handles[left]),
        signatures.get(handles[right]),
        `${handles[left]} and ${handles[right]} produced identical structures`,
      );
    }
  }
});

test("templates are deterministic for identical input", () => {
  for (const account of editorialAccounts) {
    const first = serializeNode(templateRenderers[account.handle](makeInput(account)));
    const second = serializeNode(templateRenderers[account.handle](makeInput(account)));
    assert.equal(first, second, `${account.handle} template is not deterministic`);
  }
});

test("templates use account visual token colours", () => {
  for (const account of editorialAccounts) {
    const colors = new Set<string>();
    collectColors(templateRenderers[account.handle](makeInput(account)), colors);
    const tokens = Object.values(account.visualTokens.colours).map((value) => value.toLowerCase());
    const used = tokens.filter((token) => colors.has(token));
    assert.ok(used.length >= 2, `${account.handle} used only ${used.length} of its visual token colours`);
  }
});

test("feed and story formats differ in layout dimensions", () => {
  const account = editorialAccounts[0];
  const feed = serializeNode(templateRenderers[account.handle](makeInput(account, "feed")));
  const story = serializeNode(templateRenderers[account.handle](makeInput(account, "story")));
  assert.notEqual(feed, story);
  assert.ok(feed.includes("1350"), "feed tree should carry the 1350 height");
  assert.ok(story.includes("1920"), "story tree should carry the 1920 height");
});

test("templates compose optional artwork as an image layer", () => {
  const artwork = {
    url: "https://cdn.example.test/editorial-artwork.jpg",
    altText: "Artwork supplied for the card",
    attribution: "Image courtesy of a fixture",
    width: 1200,
    height: 900,
  };
  for (const account of editorialAccounts) {
    const images: SatoriNode[] = [];
    const walk = (child: SatoriChild): void => {
      if (!child || typeof child !== "object") return;
      if (Array.isArray(child)) {
        child.forEach(walk);
        return;
      }
      const element = child as SatoriNode;
      if (element.type === "img") images.push(element);
      walk(element.props.children);
    };
    walk(templateRenderers[account.handle]({ ...makeInput(account), artwork }));
    assert.ok(images.length >= 1, `${account.handle} did not compose artwork`);
    assert.equal(images[0].props.src, artwork.url);
    assert.equal(images[0].props.alt, artwork.altText);
  }
});


test("cosmic horoscope details vary accent colors while preserving the shared structure", () => {
  const account = editorialAccounts.find((candidate) => candidate.handle === "@dvntcosmic")!;
  const horoscope = {
    signLabel: "Aries",
    glyph: "?",
    element: "fire",
    modality: "cardinal",
    energy: "Directed spark",
    luckyColour: "Ember red",
    luckyNumber: 1,
    compatibleSign: "Leo",
    visualAccent: "#FF6B4A",
    visualSecondary: "#B79CFF",
  };
  const base = serializeNode(templateRenderers["@dvntcosmic"]({ ...makeInput(account), horoscope }));
  const changed = serializeNode(templateRenderers["@dvntcosmic"]({
    ...makeInput(account),
    horoscope: { ...horoscope, visualAccent: "#43D7E8", visualSecondary: "#A78BFA" },
  }));
  assert.notEqual(base, changed);
  assert.ok(base.includes("#ff6b4a".toLowerCase()) || base.includes("#FF6B4A"), "cosmic template should use the sign accent");
  assert.ok(changed.includes("#43D7E8"), "changed sign accent should flow through the shared template");
});
