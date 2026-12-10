import assert from "node:assert/strict";
import test from "node:test";

import {
  LEGACY_EM,
  legacyTextStyle,
  linkAction,
  semanticIdentity,
} from "./html-props.ts";

test("nativeID travels as id, because Tron's native elements overwrite nativeID", () => {
  assert.deepEqual(semanticIdentity({ nativeID: "download" }), { id: "download" });
  assert.deepEqual(semanticIdentity({ nativeID: "a", id: "b" }), { id: "b" });
  assert.deepEqual(semanticIdentity({}), {});
  assert.equal("id" in semanticIdentity({ nativeID: undefined }), false);
});

test("accessibilityLiveRegion becomes aria-live, with none spelled off", () => {
  assert.deepEqual(semanticIdentity({ accessibilityLiveRegion: "polite" }), { "aria-live": "polite" });
  assert.deepEqual(semanticIdentity({ accessibilityLiveRegion: "assertive" }), { "aria-live": "assertive" });
  assert.deepEqual(semanticIdentity({ accessibilityLiveRegion: "none" }), { "aria-live": "off" });
  assert.deepEqual(
    semanticIdentity({ accessibilityLiveRegion: "polite", "aria-live": "assertive" }),
    { "aria-live": "assertive" },
  );
});

test("native headings and paragraphs keep the old em metrics at the user's font scale", () => {
  assert.deepEqual(legacyTextStyle("h1", "ios", 1), { fontSize: 32, marginVertical: 10.72, fontWeight: "bold" });
  assert.deepEqual(legacyTextStyle("h2", "android", 1), { fontSize: 24, marginVertical: 13.28, fontWeight: "bold" });
  assert.deepEqual(legacyTextStyle("h3", "ios", 1), { fontSize: 18.72, marginVertical: 16, fontWeight: "bold" });
  assert.deepEqual(legacyTextStyle("p", "ios", 1), { marginVertical: 16 });
  assert.deepEqual(legacyTextStyle("a", "ios", 1), {});
  assert.equal(legacyTextStyle("p", "ios", 1.5).marginVertical, 24);
  assert.equal(legacyTextStyle("h1", "android", 2).fontSize, 64);
});

test("web keeps em as a CSS length and restores React Native Web's Text base", () => {
  const p = legacyTextStyle("p", "web", 3);
  assert.equal(p.marginVertical, "1em", "font scale is the browser's business on web");
  assert.equal(p.fontSize, 14);
  assert.equal(p.color, "black");
  assert.equal(p.fontFamily, "System");
  assert.equal(p.fontWeight, "400");
  assert.equal(p.whiteSpace, "pre-wrap");
  assert.equal(p.flexShrink, 0, "a React Native Web Text never shrinks; a bare <p> would");

  const h1 = legacyTextStyle("h1", "web", 1);
  assert.equal(h1.fontSize, "2em");
  assert.equal(h1.marginVertical, "0.67em");
  assert.equal(h1.fontWeight, "bold");

  const a = legacyTextStyle("a", "web", 1);
  assert.equal(a.fontSize, 14);
  assert.equal("marginVertical" in a, false);
});

test("only the three heading levels and the paragraph carry a margin", () => {
  assert.deepEqual(
    Object.entries(LEGACY_EM).filter(([, spec]) => spec.marginVertical !== undefined).map(([tag]) => tag),
    ["h1", "h2", "h3", "p"],
  );
});

test("a native link press routes app paths and opens external ones", () => {
  assert.equal(linkAction("/auth/login", false), "route");
  assert.equal(linkAction("/feed/events/12/organizer", false), "route");
  assert.equal(linkAction("https://dvntapp.live/terms", false), "open");
  assert.equal(linkAction("HTTP://example.com", false), "open");
  assert.equal(linkAction("mailto:help@dvntapp.live", false), "open");
  assert.equal(linkAction("tel:+12125550100", false), "open");
});

test("a handler that prevented default has already navigated: no second push", () => {
  assert.equal(linkAction("/feed", true), "none");
  assert.equal(linkAction("https://example.com", true), "none");
});

test("a link with nowhere safe to go does nothing on native", () => {
  assert.equal(linkAction(undefined, false), "none");
  assert.equal(linkAction("", false), "none");
  assert.equal(linkAction("#pricing", false), "none");
  assert.equal(linkAction("javascript:alert(1)", false), "none");
  assert.equal(linkAction("file:///etc/passwd", false), "none");
});
