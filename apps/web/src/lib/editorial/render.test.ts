import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getEditorialAccount } from "@dvnt/editorial/accounts";
import { loadEditorialFonts } from "./fonts.ts";
import { renderEditorialCards } from "./render.ts";

const fontDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "fonts");

function makeInput() {
  return {
    headline: "The moon reads the room tonight",
    summary: "Aries season energy with a knowing wink and precise sky detail.",
    kicker: "Daily Sign",
    dateLabel: "2026-11-29",
    altText: "Cosmic horoscope card with crescent moon and stars",
    account: getEditorialAccount("@dvntcosmic"),
  };
}

test("satori svg output is byte deterministic for identical input", async () => {
  const fonts = await loadEditorialFonts(fontDir);
  const first = await renderEditorialCards(makeInput(), fonts);
  const second = await renderEditorialCards(makeInput(), fonts);
  assert.equal(first.length, 2);
  assert.equal(first[0].format, "feed");
  assert.equal(first[1].format, "story");
  for (let index = 0; index < first.length; index += 1) {
    assert.equal(first[index].svg, second[index].svg, `svg for ${first[index].format} is not deterministic`);
    assert.ok(first[index].svg.startsWith("<svg"), "output is svg");
  }
  assert.equal(first[0].width, 1080);
  assert.equal(first[0].height, 1350);
  assert.equal(first[1].width, 1080);
  assert.equal(first[1].height, 1920);
});

test("svg output changes when input changes", async () => {
  const fonts = await loadEditorialFonts(fontDir);
  const first = await renderEditorialCards(makeInput(), fonts);
  const second = await renderEditorialCards({ ...makeInput(), headline: "A completely different headline" }, fonts);
  assert.notEqual(first[0].svg, second[0].svg);
});

test("distinct accounts produce distinct svg output", async () => {
  const fonts = await loadEditorialFonts(fontDir);
  const cosmic = await renderEditorialCards(makeInput(), fonts);
  const wire = await renderEditorialCards({ ...makeInput(), account: getEditorialAccount("@dvntwire") }, fonts);
  assert.notEqual(cosmic[0].svg, wire[0].svg);
});
