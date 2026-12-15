import type { ColorValue } from 'react-native';
import { Checkbox as TronCheckbox } from '@nyc-tron/ui/components/forms/Checkbox';

import { controlName } from './control-model';

export interface CheckboxProps {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Visible label next to the box; also the accessible name. */
  label?: string;
  /** Accessible name when there is no visible label. Pass one: the fallback is generic. */
  accessibilityLabel?: string;
  disabled?: boolean;
  /** Control colour. The platform control cannot read CSS tokens, so the app passes its primary. */
  color?: ColorValue;
  className?: string;
  testID?: string;
}

/**
 * Checkbox on NYC-Tron UI's Checkbox.
 *
 * PLATFORM BEHAVIOR:
 * - Android: Material 3 checkbox.
 * - Web: a native `<input type="checkbox">` with a drawn box.
 * - iOS: SwiftUI has no checkbox control, so Tron renders a `Toggle`. It
 *   LOOKS like a switch and VoiceOver says "switch".
 */
export function Checkbox({
  checked,
  onCheckedChange,
  label,
  accessibilityLabel,
  disabled = false,
  color,
  className,
  testID,
}: CheckboxProps) {
  return (
    <TronCheckbox
      checked={checked}
      onCheckedChange={(next) => onCheckedChange?.(next)}
      label={label}
      accessibilityLabel={controlName('checkbox', accessibilityLabel, label)}
      disabled={disabled}
      color={color}
      colorScheme="dark"
      className={className}
      testID={testID}
    />
  );
}
