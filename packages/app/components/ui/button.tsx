import * as React from "react";
import { ActivityIndicator, Pressable } from "react-native";
import { Button as TronButton } from "@nyc-tron/ui/components/Button";

import { cn } from "@dvnt/app/lib/cn";
import { semantic } from "@dvnt/app/lib/theme/tokens";

import {
  buttonTitle,
  fallbackButtonClassName,
  tronButtonRecipe,
  type DvntButtonVariant,
} from "./button-model";

/**
 * DVNT's Button on NYC-Tron UI's Button. Import path, props and variant names
 * are unchanged; the mapping is in ./button-model.
 *
 * PLATFORM BEHAVIOR: iOS and Android only. Web resolves ./button.web.tsx,
 * which is not on Tron yet.
 *
 * Text children render Tron's Button. Element children (an icon beside a
 * label, a custom Text) cannot: Tron takes a string title. They render a
 * Pressable with the same tokens, role and states, and the caller keeps
 * ownership of the label colour, as before.
 */
export function Button({
  children,
  onPress,
  disabled,
  loading,
  variant = "default",
  className,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: DvntButtonVariant;
  className?: string;
}) {
  const title = buttonTitle(children);
  const recipe = tronButtonRecipe(variant);

  if (title !== null) {
    return (
      <TronButton
        title={title}
        onPress={onPress}
        disabled={disabled}
        loading={loading}
        variant={recipe.variant}
        size={recipe.size}
        unstyled={recipe.unstyled}
        className={cn(recipe.className, className)}
        labelClassName={recipe.labelClassName}
      />
    );
  }

  const off = Boolean(disabled || loading);
  return (
    <Pressable
      disabled={off}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: Boolean(loading) }}
      className={cn(fallbackButtonClassName(variant), off && "opacity-50", className)}
    >
      {loading ? (
        <ActivityIndicator
          accessibilityLabel="Loading"
          color={variant === "default" ? semantic.onPrimary : undefined}
        />
      ) : (
        children
      )}
    </Pressable>
  );
}
