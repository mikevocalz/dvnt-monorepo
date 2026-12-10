import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { contrastRatio, parseHex, relativeLuminance } from "./contrast.ts";
import { color, semantic, semanticRadius } from "./tokens.ts";

const css = readFileSync(
  new URL("../../theme/tron-tokens.css", import.meta.url),
  "utf8",
);

/** Every custom property declared in the stylesheet, comments removed. */
function declarations(source: string): Map<string, string> {
  const out = new Map<string, string>();
  const body = source.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    assert.equal(out.has(match[1]), false, `${match[1]} is declared twice`);
    out.set(match[1], match[2].trim());
  }
  return out;
}

const declared = declarations(css);

/** CSS variable -> the tokens.ts value it mirrors. */
const MIRRORED: Record<string, string> = {
  "--color-primary": semantic.primary,
  "--color-on-primary": semantic.onPrimary,
  "--color-surface-raised": semantic.surfaceRaised,
  "--color-surface-sunken": semantic.surfaceSunken,
  "--color-border": semantic.border,
  "--color-border-strong": semantic.borderStrong,
  "--color-text": semantic.text,
  "--color-text-muted": semantic.textMuted,
  "--color-danger": semantic.danger,
  "--color-on-danger": semantic.onDanger,
  "--color-accent": semantic.accent,
  "--color-info": semantic.info,
  "--color-success": semantic.success,
  "--color-focus": semantic.focus,
  "--color-ink": color.ink,
  "--color-ink-deep": color.inkDeep,
  "--color-signal": color.signal,
  "--color-gold": color.gold,
  "--color-magenta": color.magenta,
  "--color-violet": color.violet,
};

/** Alias -> the variable it must point at, so old class names keep their meaning. */
const ALIASES: Record<string, string> = {
  "--color-background": "--color-ink",
  "--color-foreground": "--color-text",
  "--color-muted-foreground": "--color-text-muted",
  "--color-card": "--color-surface-sunken",
  "--color-card-foreground": "--color-text",
  "--color-popover": "--color-surface-raised",
  "--color-popover-foreground": "--color-text",
  "--color-muted": "--color-surface-raised",
  "--color-secondary": "--color-surface-raised",
  "--color-secondary-foreground": "--color-text",
  "--color-destructive": "--color-danger",
  "--color-destructive-foreground": "--color-on-danger",
  "--color-primary-foreground": "--color-on-primary",
  "--color-accent-foreground": "--color-ink",
  "--color-ring": "--color-focus",
  "--color-input": "--color-border",
  "--color-purple": "--color-violet",
  "--color-accent-cyan": "--color-info",
  "--color-accent-vip-soft": "--color-accent",
};

test("each colour in tron-tokens.css equals the tokens.ts value it mirrors", () => {
  for (const [name, expected] of Object.entries(MIRRORED)) {
    const actual = declared.get(name);
    assert.ok(actual, `${name} is missing from tron-tokens.css`);
    assert.equal(actual.toUpperCase(), expected.toUpperCase(), name);
  }
});

test("every alias points at the token the old class name meant", () => {
  for (const [name, target] of Object.entries(ALIASES)) {
    assert.equal(declared.get(name), `var(${target})`, name);
    assert.ok(declared.has(target), `${name} points at undeclared ${target}`);
  }
});

test("no colour is declared in CSS without a tokens.ts mirror or an alias", () => {
  const known = new Set([...Object.keys(MIRRORED), ...Object.keys(ALIASES)]);
  const unknown = [...declared.keys()].filter(
    (name) => name.startsWith("--color-") && !known.has(name),
  );
  assert.deepEqual(unknown, []);
});

test("the radius tokens match tokens.ts", () => {
  assert.equal(declared.get("--radius-control"), `${semanticRadius.control}px`);
  assert.equal(declared.get("--radius-card"), `${semanticRadius.card}px`);
});

test("the tokens NYC-Tron components read are all declared", () => {
  // docs/THEME_TOKENS.md in the library: a missing one paints nothing.
  for (const name of [
    "primary", "on-primary", "surface-raised", "surface-sunken", "border",
    "text", "text-muted", "danger", "on-danger", "accent", "info", "success",
    "focus",
  ]) {
    assert.ok(declared.has(`--color-${name}`), `--color-${name}`);
  }
});

test("contrast: relative luminance and ratio match the WCAG reference points", () => {
  assert.equal(relativeLuminance("#000000"), 0);
  assert.equal(relativeLuminance("#FFFFFF"), 1);
  assert.equal(contrastRatio("#000", "#fff"), 21);
  assert.equal(contrastRatio("#fff", "#000"), 21);
  // #767676 on white is the well-known 4.54:1 AA boundary grey.
  assert.ok(Math.abs(contrastRatio("#767676", "#FFFFFF") - 4.54) < 0.01);
  assert.deepEqual(parseHex("#0af"), [0, 170, 255]);
  assert.throws(() => parseHex("rgba(0,0,0,0.5)"), RangeError);
  assert.throws(() => parseHex("#12345678"), RangeError);
});

test("contrast floors: label on primary, muted text on raised, focus ring on ink", () => {
  assert.ok(contrastRatio(semantic.onPrimary, semantic.primary) >= 4.5);
  assert.ok(contrastRatio(semantic.textMuted, semantic.surfaceRaised) >= 4.5);
  assert.ok(contrastRatio(semantic.focus, color.ink) >= 3);
  assert.ok(contrastRatio(semantic.onDanger, semantic.danger) >= 4.5);
  assert.ok(contrastRatio(semantic.text, semantic.surfaceSunken) >= 4.5);
});

test("white on primary stays below AA, which is why the label is ink", () => {
  assert.ok(contrastRatio("#FFFFFF", semantic.primary) < 4.5);
});

test("the divider border is not an input edge; border-strong is", () => {
  assert.ok(contrastRatio(semantic.border, color.ink) < 3);
  assert.ok(contrastRatio(semantic.borderStrong, color.ink) >= 3);
});
