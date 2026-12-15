import type { ReactNode } from "react";
import { View } from "react-native";
import { type LucideIcon } from "lucide-react-native";
import { EmptyState as TronEmptyState } from "@nyc-tron/ui/components/feedback/EmptyState";

import { semantic } from "@dvnt/app/lib/theme/tokens";

import { EMPTY_STATE_CLASSES, emptyStatePadding, glowColor } from "./empty-state-model";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  /** Icon and glow colour. Defaults to the primary token. */
  accent?: string;
  /** Compact variant for inline usage (less padding) */
  compact?: boolean;
}

/**
 * DVNT's EmptyState on NYC-Tron UI's. Tron supplies the structure and the
 * title's heading role; the glowing icon badge stays DVNT's.
 *
 * PLATFORM BEHAVIOR: iOS and Android only. Web resolves ./empty-state.web.tsx.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  accent = semantic.primary,
  compact = false,
}: EmptyStateProps) {
  return (
    <TronEmptyState
      unstyled
      title={title}
      description={description}
      className={EMPTY_STATE_CLASSES.root}
      titleClassName={EMPTY_STATE_CLASSES.title}
      descriptionClassName={EMPTY_STATE_CLASSES.description}
      style={{ paddingVertical: emptyStatePadding(compact) }}
      icon={
        <View className="mb-6 items-center justify-center">
          <View
            className="absolute h-28 w-28 rounded-full"
            style={{ backgroundColor: glowColor(accent, "08") }}
          />
          <View
            className="h-20 w-20 items-center justify-center rounded-full"
            style={{ backgroundColor: glowColor(accent, "12") }}
          >
            <Icon size={36} color={accent} strokeWidth={1.5} />
          </View>
        </View>
      }
      action={action ? <View className={EMPTY_STATE_CLASSES.action}>{action}</View> : undefined}
    />
  );
}
