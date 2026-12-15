import type { ColorValue } from 'react-native';
import { Switch as TronSwitch } from '@nyc-tron/ui/components/forms/Switch';

import { controlName } from './control-model';

export interface SwitchProps {
  checked: boolean;
  /** Fired with the next checked value when the switch is toggled. */
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Visible label at the start of the row; also the accessible name. */
  label?: string;
  /** Accessible name when there is no visible label. Pass one: the fallback is generic. */
  accessibilityLabel?: string;
  /** Control colour. The platform control cannot read CSS tokens, so the app passes its primary. */
  color?: ColorValue;
  className?: string;
  testID?: string;
}

/**
 * On/off switch on NYC-Tron UI's Switch: SwiftUI `Toggle` on iOS, Material 3
 * `Switch` on Android, a native `<input role="switch">` on web.
 *
 * DVNT is dark-only, so the native control is pinned to the dark scheme
 * instead of following the system.
 */
export function Switch({
  checked,
  onCheckedChange,
  disabled = false,
  label,
  accessibilityLabel,
  color,
  className,
  testID,
}: SwitchProps) {
  return (
    <TronSwitch
      value={checked}
      onValueChange={(next) => onCheckedChange?.(next)}
      disabled={disabled}
      label={label}
      accessibilityLabel={controlName('switch', accessibilityLabel, label)}
      color={color}
      colorScheme="dark"
      className={className}
      testID={testID}
    />
  );
}
