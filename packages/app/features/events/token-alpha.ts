/**
 * A colour token at a given opacity, as an `rgba()` string.
 *
 * Tints of a token (a 12% violet wash behind a chip, a 40% info border) used
 * to be written as separate `rgba(r,g,b,a)` literals, which kept the old
 * channel values alive after the token moved. Deriving the tint from the token
 * keeps the two in step.
 *
 * Takes a 6-digit hex only: every token in lib/theme/tokens.ts that gets
 * tinted is one. Throws on anything else instead of painting a wrong colour.
 */
export function tokenAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new RangeError(`tokenAlpha needs a 6-digit hex colour, got "${hex}"`);
  if (!(alpha >= 0 && alpha <= 1)) throw new RangeError(`tokenAlpha needs an alpha from 0 to 1, got ${alpha}`);
  const [red, green, blue] = [match[1], match[2], match[3]].map((channel) => Number.parseInt(channel, 16));
  return `rgba(${red},${green},${blue},${alpha})`;
}
