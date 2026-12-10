/**
 * When DVNT's Badge can render NYC-Tron UI's Badge. Pure, so the rule is
 * tested without React Native.
 */

export type DvntBadgeVariant = "default" | "secondary" | "destructive" | "outline";
export type TronBadgeTone = "neutral" | "info" | "success" | "danger" | "accent";

/**
 * Tron's Badge is a static status chip on a neutral surface with an optional
 * tone dot. `secondary` and `outline` are that chip; `destructive` is its
 * danger tone. DVNT's `default` is a chip FILLED with the primary colour (a
 * selected tag), which Tron's Badge does not draw, so it has no tone.
 */
export function tronBadgeTone(variant: DvntBadgeVariant): TronBadgeTone | null {
  switch (variant) {
    case "secondary":
    case "outline":
      return "neutral";
    case "destructive":
      return "danger";
    case "default":
      return null;
  }
}

/**
 * The Tron label, when the badge is plain text. Tron's Badge takes one string
 * (it is also the accessible name); a badge whose children are elements, such
 * as a styled Text or a tag with a remove icon, has none and keeps DVNT's chip.
 */
export function badgeLabel(children: unknown): string | null {
  if (typeof children === "string") return children.trim() === "" ? null : children;
  if (typeof children === "number") return String(children);
  return null;
}

export function rendersTronBadge(variant: DvntBadgeVariant, children: unknown): boolean {
  return tronBadgeTone(variant) !== null && badgeLabel(children) !== null;
}
