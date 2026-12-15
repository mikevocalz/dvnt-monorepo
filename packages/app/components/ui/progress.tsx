import { Progress as UiProgress, type ProgressProps } from '@dvnt/ui';

import { semantic } from '@dvnt/app/lib/theme/tokens';

export type { ProgressProps };

/**
 * `@dvnt/ui`'s Progress with DVNT's primary colour, passed as a value because
 * the OS progress bars cannot read the CSS token.
 *
 * PLATFORM BEHAVIOR: iOS and Android only. Web resolves ./progress.web.tsx.
 */
export function Progress(props: ProgressProps) {
  return <UiProgress color={semantic.primary} {...props} />;
}
