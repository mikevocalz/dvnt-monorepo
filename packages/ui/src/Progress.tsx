import type { ViewProps } from 'react-native';
import { ProgressBar } from '@nyc-tron/ui/components/feedback/ProgressBar';

import { controlName, progressValue } from './control-model';

export interface ProgressProps
  extends Omit<ViewProps, 'children' | 'role' | 'accessibilityRole' | 'accessibilityValue'> {
  /** 0 to 100. Out-of-range and non-finite values are clamped. */
  value?: number | null;
  /** Visible label above the bar; also the accessible name. */
  label?: string;
  /** Indicator colour on iOS and Android, where the OS bar cannot read CSS tokens. */
  color?: string;
  className?: string;
  /** Fill classes. Web only: iOS and Android draw the OS progress bar. */
  indicatorClassName?: string;
}

/**
 * Determinate progress bar on NYC-Tron UI's ProgressBar: SwiftUI
 * `ProgressView` on iOS, Material 3 `LinearProgressIndicator` on Android,
 * token-styled views on web. Reports its value to assistive tech, which the
 * earlier bar did not.
 */
export function Progress({
  value,
  label,
  color,
  className,
  indicatorClassName,
  accessibilityLabel,
  ...props
}: ProgressProps) {
  return (
    <ProgressBar
      {...props}
      value={progressValue(value)}
      label={label}
      accessibilityLabel={controlName('progress', accessibilityLabel, label)}
      color={color}
      colorScheme="dark"
      className={className}
      fillClassName={indicatorClassName}
    />
  );
}
