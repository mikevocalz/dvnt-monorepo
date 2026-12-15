/**
 * The semantic colours `useColorScheme().colors` hands to inline styles,
 * derived from the design tokens. Pure (no react-native import) so
 * `palette.test.ts` can hold it to packages/app/theme/tron-tokens.css.
 *
 * Each key is the JS twin of a CSS class token: `colors.card` and `bg-card`
 * must be the same colour, or a screen that mixes the two (most do) shows a
 * seam. They used to be declared separately and had drifted apart.
 *
 * Values stay `rgb(r, g, b)` strings, the format this object has always had.
 */
import { parseHex } from "../lib/theme/contrast.ts";
import { color, semantic } from "../lib/theme/tokens.ts";

export function rgb(hex: string): string {
  const [r, g, b] = parseHex(hex);
  return `rgb(${r}, ${g}, ${b})`;
}

export const SEMANTIC_PALETTE = {
  background: rgb(color.ink),
  foreground: rgb(semantic.text),
  root: rgb(color.ink),
  card: rgb(semantic.surfaceSunken),
  cardForeground: rgb(semantic.text),
  popover: rgb(semantic.surfaceRaised),
  popoverForeground: rgb(semantic.text),
  destructive: rgb(semantic.danger),
  primary: rgb(semantic.primary),
  primaryForeground: rgb(semantic.onPrimary),
  secondary: rgb(semantic.surfaceRaised),
  secondaryForeground: rgb(semantic.text),
  muted: rgb(semantic.surfaceRaised),
  mutedForeground: rgb(semantic.textMuted),
  accent: rgb(semantic.accent),
  accentForeground: rgb(color.ink),
  border: rgb(semantic.border),
  input: rgb(semantic.border),
  ring: rgb(semantic.focus),
} as const;

export type SemanticPaletteKey = keyof typeof SEMANTIC_PALETTE;

/** The CSS variable in tron-tokens.css each key mirrors. */
export const PALETTE_CSS_VARIABLE: Readonly<Record<SemanticPaletteKey, string>> = {
  background: "--color-background",
  foreground: "--color-foreground",
  root: "--color-background",
  card: "--color-card",
  cardForeground: "--color-card-foreground",
  popover: "--color-popover",
  popoverForeground: "--color-popover-foreground",
  destructive: "--color-destructive",
  primary: "--color-primary",
  primaryForeground: "--color-primary-foreground",
  secondary: "--color-secondary",
  secondaryForeground: "--color-secondary-foreground",
  muted: "--color-muted",
  mutedForeground: "--color-muted-foreground",
  accent: "--color-accent",
  accentForeground: "--color-accent-foreground",
  border: "--color-border",
  input: "--color-input",
  ring: "--color-ring",
};
