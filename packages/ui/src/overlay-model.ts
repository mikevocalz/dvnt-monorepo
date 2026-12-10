/**
 * Mapping rules for Card, FormField and Drawer onto NYC-Tron UI. Pure, so
 * they are tested without React Native.
 */

export type CardVariant = 'default' | 'elevated';
export type TronCardSurface = 'raised' | 'sunken' | 'transparent';

/**
 * DVNT's default card sits level with the page chrome (Tron `sunken`, the
 * `bg-card` colour); an elevated card is Tron's `raised` surface. Elevation
 * is the lighter surface, not a drop shadow: shadows do not read on the
 * near-black background.
 */
export function cardSurface(variant: CardVariant): TronCardSurface {
  return variant === 'elevated' ? 'raised' : 'sunken';
}

export type DrawerSide = 'right' | 'left' | 'bottom';
export type DrawerPresentation = 'tron-sheet' | 'modal';

/**
 * Tron's Sheet is a bottom sheet that always shows a title. A bottom drawer
 * with a title is exactly that. A side drawer, or one without a title, is not
 * something Tron's Sheet draws, so it keeps the Modal panel.
 */
export function drawerPresentation(side: DrawerSide, title: string | undefined): DrawerPresentation {
  return side === 'bottom' && title !== undefined && title.trim() !== '' ? 'tron-sheet' : 'modal';
}

export type FormFieldShape = 'tron-field' | 'plain';

/** Tron's Field names its control with the label; without one there is nothing to wire. */
export function formFieldShape(label: string | undefined): FormFieldShape {
  return label !== undefined && label.trim() !== '' ? 'tron-field' : 'plain';
}
