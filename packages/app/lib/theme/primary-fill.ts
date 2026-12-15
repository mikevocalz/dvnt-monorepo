import { semantic } from "./tokens.ts";

/**
 * The colour for a label, icon or spinner drawn on a primary-filled control.
 *
 * `onPrimary` is ink and only reads on the solid fill. A dimmed fill (primary
 * at an alpha over the ink page, the usual disabled look) is itself near ink,
 * so its content takes the page's text colour. Label and icon share one
 * answer so they never disagree.
 */
export function primaryFillContent(solid: boolean): string {
  return solid ? semantic.onPrimary : semantic.text;
}
