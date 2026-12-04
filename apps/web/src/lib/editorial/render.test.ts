import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getEditorialAccount } from "@dvnt/editorial/accounts";
import { loadEditorialFonts } from "./fonts.ts";
import { renderEditorialCards, svgToWebp } from "./render.ts";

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


test("raster webp output keeps exact template dimensions", async () => {
  const webp = await svgToWebp('<svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg"><rect width="1080" height="1350" fill="black"/></svg>');
  const sharp = (await import("sharp")).default;
  const metadata = await sharp(webp).metadata();
  assert.equal(metadata.width, 1080);
  assert.equal(metadata.height, 1350);
});


test("embedded jpeg artwork survives raster conversion", async () => {
  const sharp = (await import("sharp")).default;
  const red = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#ff0000" } }).jpeg().toBuffer();
  const uri = `data:image/jpeg;base64,${red.toString("base64")}`;
  const svg = `<svg width="40" height="40" xmlns="http://www.w3.org/2000/svg"><rect width="40" height="40" fill="black"/><image href="${uri}" x="0" y="0" width="40" height="40"/></svg>`;
  const webp = await svgToWebp(svg);
  const stats = await sharp(webp).stats();
  assert.ok(stats.channels[0].mean > 200, `expected red artwork pixels, got ${stats.channels[0].mean}`);
});
