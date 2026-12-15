import * as React from "react";
import { Pressable, View } from "react-native";
import { Check } from "lucide-react";
import { cn } from "../../lib/cn";
import { semantic } from "../../lib/theme/tokens";

export function Checkbox({
  checked,
  onCheckedChange,
  borderColor,
  label,
  accessibilityLabel,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  borderColor?: string;
  label?: string;
  /** Accessible name when there is no visible label. */
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={() => onCheckedChange(!checked)}
      accessibilityLabel={accessibilityLabel ?? label}
      className="p-1"
    >
      <View
        className={cn(
          "h-5 w-5 rounded border items-center justify-center",
          checked ? "bg-primary border-primary" : "border-border bg-card",
        )}
        style={borderColor && !checked ? { borderColor } : undefined}
      >
        {checked ? <Check size={14} color={semantic.onPrimary} /> : null}
      </View>
    </Pressable>
  );
}
