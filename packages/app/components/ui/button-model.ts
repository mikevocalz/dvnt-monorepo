/**
 * How DVNT's Button props map onto NYC-Tron UI's Button. Pure, so the mapping
 * is tested without React Native.
 */

export type DvntButtonVariant = "default" | "secondary" | "outline" | "link";
export type TronButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type TronButtonSize = "sm" | "md" | "lg";

/** Tron throws a RangeError below this (Button and IconButton `targetSize`). */
export const MIN_TARGET = 44;

export interface TronTarget {
  size: TronButtonSize;
  /** Only ever set to a value Tron accepts (>= 44). */
  targetSize?: number;
}

/**
 * Tron size for a control DVNT draws `height` points tall.
 *
 * A DVNT control shorter than 44pt cannot pass its height as `targetSize`:
 * Tron refuses anything under 44. It maps to `sm`, which draws at 40pt and
 * adds hit slop up to the 44pt touch target. 44 and 48 are Tron's `md` and
 * `lg`; any other height at or above 44 is passed through as `targetSize`.
 */
export function tronTarget(height: number): TronTarget {
  if (!Number.isFinite(height) || height < MIN_TARGET) return { size: "sm" };
  if (height === 44) return { size: "md" };
  if (height === 48) return { size: "lg" };
  return { size: height < 48 ? "md" : "lg", targetSize: height };
}

export interface TronButtonRecipe {
  variant: TronButtonVariant;
  size: TronButtonSize;
  /** True when Tron's own visual classes are dropped and `className` is the whole recipe. */
  unstyled: boolean;
  className: string;
  labelClassName: string;
}

const FOCUS = "active:opacity-80 focus-visible:ring-2 focus-visible:ring-focus";

// Heights are written in px (`min-h-[44px]`), not on the spacing scale
// (`min-h-11`): NativeWind's rem is 14 on iOS and Android, so `min-h-11`
// compiles to 38.5pt there, under the 44pt touch target.

/**
 * `default` and `secondary` are Tron's `primary` and `secondary` untouched.
 *
 * `outline` and `link` have no Tron variant. Adding classes on top of a Tron
 * variant would leave two background (or two label colour) utilities on one
 * element, and which wins then depends on stylesheet order, so those two use
 * `unstyled` and bring a complete recipe on the same tokens instead.
 *
 * The outline edge is `border-border-strong`: `border-border` is 1.24:1 on
 * the app background, too faint to be a control's only boundary.
 */
const RECIPES: Readonly<Record<DvntButtonVariant, TronButtonRecipe>> = {
  default: { variant: "primary", size: "md", unstyled: false, className: "", labelClassName: "" },
  secondary: { variant: "secondary", size: "md", unstyled: false, className: "", labelClassName: "" },
  outline: {
    variant: "secondary",
    size: "md",
    unstyled: true,
    className: `min-h-[44px] gap-2 rounded-control border border-border-strong bg-transparent px-4 py-2.5 ${FOCUS}`,
    labelClassName: "font-semibold text-text",
  },
  link: {
    variant: "ghost",
    // DVNT's link button is about 36pt tall: below Tron's floor, so `sm`.
    ...tronTarget(36),
    unstyled: true,
    className: `gap-2 rounded-control px-0 py-2 ${FOCUS}`,
    labelClassName: "font-semibold text-primary",
  },
};

export function tronButtonRecipe(variant: DvntButtonVariant): TronButtonRecipe {
  return RECIPES[variant];
}

/**
 * Classes for the fallback Pressable used when the children are elements
 * (Tron's Button takes a string title only). Same tokens and metrics as the
 * Tron recipe for the variant, without `flex-row`: DVNT's Button has always
 * stacked element children in a column unless the caller asks for a row.
 */
export function fallbackButtonClassName(variant: DvntButtonVariant): string {
  const frame = `items-center justify-center ${FOCUS}`;
  switch (variant) {
    case "default":
      return `${frame} min-h-[44px] gap-2 rounded-control border border-border bg-primary px-4 py-2.5`;
    case "secondary":
      return `${frame} min-h-[44px] gap-2 rounded-control border border-border bg-surface-raised px-4 py-2.5`;
    case "outline":
      return `${frame} min-h-[44px] gap-2 rounded-control border border-border-strong bg-transparent px-4 py-2.5`;
    case "link":
      return `${frame} min-h-[40px] gap-2 rounded-control px-0 py-2`;
  }
}

/**
 * The label when the children are plain text: a string, a number, or a JSX
 * mix of the two (`Save {count}`), which React hands over as an array.
 * `null` means the children are elements and the fallback renders them.
 */
export function buttonTitle(children: unknown): string | null {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children) && children.length > 0) {
    const parts: string[] = [];
    for (const child of children) {
      if (typeof child === "string") parts.push(child);
      else if (typeof child === "number") parts.push(String(child));
      else return null;
    }
    return parts.join("");
  }
  return null;
}
