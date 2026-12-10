import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PALETTE_CSS_VARIABLE, SEMANTIC_PALETTE, rgb, type SemanticPaletteKey } from "./palette.ts";

const css = readFileSync(new URL("./tron-tokens.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const declared = new Map<string, string>();
for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) declared.set(match[1], match[2].trim());

/** Follows `var(--x)` aliases down to the hex value the class paints. */
function resolve(name: string, depth = 0): string {
  const value = declared.get(name);
  assert.ok(value, `${name} is not declared in tron-tokens.css`);
  assert.ok(depth < 8, `alias loop at ${name}`);
  const alias = /^var\((--[a-z0-9-]+)\)$/i.exec(value);
  return alias ? resolve(alias[1], depth + 1) : value;
}

test("rgb() formats a hex token the way the palette has always been written", () => {
  assert.equal(rgb("#379ED8"), "rgb(55, 158, 216)");
  assert.equal(rgb("#06070D"), "rgb(6, 7, 13)");
});

test("every inline-style colour equals what its CSS class paints", () => {
  for (const key of Object.keys(SEMANTIC_PALETTE) as SemanticPaletteKey[]) {
    assert.equal(SEMANTIC_PALETTE[key], rgb(resolve(PALETTE_CSS_VARIABLE[key])), key);
  }
});

test("the label colour on primary is ink in JS too, not white", () => {
  assert.equal(SEMANTIC_PALETTE.primaryForeground, "rgb(6, 7, 13)");
  assert.equal(SEMANTIC_PALETTE.primary, "rgb(55, 158, 216)");
});
