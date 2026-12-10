import assert from "node:assert/strict";
import { test } from "node:test";

import { contrastRatio, parseHex } from "./contrast.ts";
import { primaryFillContent } from "./primary-fill.ts";
import { color, semantic } from "./tokens.ts";

/** `fill` at `alpha` painted over the opaque `page`, as an opaque hex. */
function over(fill: string, alpha: number, page: string): string {
  const f = parseHex(fill);
  const p = parseHex(page);
  return `#${f
    .map((channel, i) =>
      Math.round(channel * alpha + p[i] * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

test("content on a solid primary fill is the on-primary colour and readable", () => {
  assert.equal(primaryFillContent(true), semantic.onPrimary);
  assert.ok(contrastRatio(primaryFillContent(true), semantic.primary) >= 4.5);
});

test("content on a dimmed primary fill stays readable", () => {
  // `${primary}40` is primary at 0x40/255 over the ink page: the disabled button.
  const dimmed = over(semantic.primary, 0x40 / 0xff, color.ink);
  assert.ok(contrastRatio(primaryFillContent(false), dimmed) >= 4.5);
  // The defect: ink on that fill cannot be read.
  assert.ok(contrastRatio(semantic.onPrimary, dimmed) < 2);
});
