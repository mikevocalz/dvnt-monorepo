/**
 * How DVNT's SheetHeader maps onto NYC-Tron UI's Toolbar. Pure, so the
 * mapping is tested without React Native.
 */

export interface SheetHeaderToolbar {
  density: "default";
  /** Tron's own surface classes are dropped: a sheet supplies the surface. */
  unstyled: true;
  className: string;
  titleClassName: string;
  /** Names the trailing action group for assistive tech. */
  actionsLabel: string;
  /** Whether the leading slot holds a Back control. */
  showBack: boolean;
}

/**
 * The header sits on the sheet's own background, so Tron's raised surface is
 * dropped and only the divider is kept. Tron's Toolbar announces the title as
 * a heading and gives the 44pt controls a 56pt row.
 */
export function sheetHeaderToolbar(title: string, hasBack: boolean): SheetHeaderToolbar {
  return {
    density: "default",
    unstyled: true,
    className: "border-b border-border",
    titleClassName: "text-lg font-bold text-primary",
    actionsLabel: `${title} actions`,
    showBack: hasBack,
  };
}

export const SHEET_HEADER_LABELS = { back: "Back", close: "Close" } as const;
