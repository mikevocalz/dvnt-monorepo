import { Switch as UiSwitch, type SwitchProps } from '@dvnt/ui';

import { semantic } from '@dvnt/app/lib/theme/tokens';

export type { SwitchProps };

/**
 * `@dvnt/ui`'s Switch with DVNT's primary colour. The iOS and Android
 * controls are drawn by the OS and cannot read the CSS token, so the colour
 * is passed as a value.
 *
 * PLATFORM BEHAVIOR: iOS and Android only. Web resolves ./switch.web.tsx.
 */
export function Switch(props: SwitchProps) {
  return <UiSwitch color={semantic.primary} {...props} />;
}
