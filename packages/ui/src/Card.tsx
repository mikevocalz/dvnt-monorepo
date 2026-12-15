import type { ViewProps } from 'react-native';
import { Card as TronCard } from '@nyc-tron/ui/components/Card';

import { cardSurface, type CardVariant } from './overlay-model';

export interface CardProps extends ViewProps {
  variant?: CardVariant;
  className?: string;
}

/** Bordered surface on NYC-Tron UI's Card (`rounded-card`, token surfaces). */
export function Card({ children, variant = 'default', className, ...props }: CardProps) {
  return (
    <TronCard {...props} surface={cardSurface(variant)} className={className}>
      {children}
    </TronCard>
  );
}
