import { Checkbox as UiCheckbox } from "@dvnt/ui";

import { semantic } from "@dvnt/app/lib/theme/tokens";

/**
 * `@dvnt/ui`'s Checkbox with DVNT's primary colour.
 *
 * PLATFORM BEHAVIOR: iOS and Android only (web resolves ./checkbox.web.tsx).
 * On iOS the control is a SwiftUI Toggle and looks like a switch; see
 * packages/ui/src/Checkbox.tsx.
 *
 * NOT honoured: `borderColor`. It tinted the unchecked box's border; the OS
 * controls take one colour, used for the checked state. The prop is still
 * accepted so call sites compile.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  borderColor: _borderColor,
  label,
  accessibilityLabel,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  borderColor?: string;
  /** Visible label next to the box; also the accessible name. */
  label?: string;
  /** Accessible name when there is no visible label. */
  accessibilityLabel?: string;
  disabled?: boolean;
}) {
  return (
    <UiCheckbox
      checked={checked}
      onCheckedChange={onCheckedChange}
      label={label}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      color={semantic.primary}
    />
  );
}
