import * as React from 'react'
import { Platform, Text, View } from 'react-native'
import type { TextInputInstance, TextInput } from 'react-native'
import { Eye, EyeOff } from 'lucide-react-native'
import { IconButton } from '@nyc-tron/ui/components/IconButton'
import { TextField } from '@nyc-tron/ui/components/TextField'
import { Input as TronInput } from '@nyc-tron/ui/components/html'
import { useLocalStore } from '@nyc-tron/ui/components/useLocalStore'

import { cn } from '@dvnt/app/lib/cn'
import { semantic } from '@dvnt/app/lib/theme/tokens'

import { inputFrameClassName, inputShape, secureToggleLabel } from './input-model'

export interface InputProps extends React.ComponentPropsWithoutRef<typeof TextInput> {
  label?: string
  labelClassName?: string
  error?: string
  leftIcon?: React.ReactNode
  rightIcon?: React.ReactNode
}

// iOS: an explicit lineHeight keeps descenders (g, y, p) from being clipped at
// the bottom of the field; RN's default line box is shorter than the font's.
// Android: no font padding plus centred alignment keeps the baseline tight.
// minHeight: Tron sizes the field with `min-h-11`, which is 38.5pt under
// NativeWind's 14pt rem on native; the inline value restores the 44pt target.
const PLATFORM_TEXT_STYLE =
  Platform.OS === 'android'
    ? ({ minHeight: 44, textAlignVertical: 'center', includeFontPadding: false } as const)
    : ({ minHeight: 44, lineHeight: 20 } as const)

/**
 * DVNT's Input on NYC-Tron UI. Import path and props are unchanged; which Tron
 * control renders is decided in ./input-model.
 *
 * PLATFORM BEHAVIOR: iOS and Android only. Web resolves ./input.web.tsx,
 * which is not on Tron yet.
 */
export const Input = React.forwardRef<TextInputInstance, InputProps>(
  ({ label, labelClassName, error, leftIcon, rightIcon, secureTextEntry, className, style, ...props }, ref) => {
    const id = React.useId()
    // Whether the password is masked is this field's own, short-lived state.
    const [hidden, hiddenStore] = useLocalStore(() => Boolean(secureTextEntry))

    const shape = inputShape({ label, secureTextEntry, hasRightIcon: Boolean(rightIcon) })

    if (shape === 'text-field' && label) {
      return (
        <TextField
          {...props}
          ref={ref}
          id={id}
          label={label}
          errorText={error}
          startAdornment={leftIcon}
          labelClassName={labelClassName}
          inputClassName={className}
          style={[PLATFORM_TEXT_STYLE, style]}
          placeholderTextColor={props.placeholderTextColor ?? semantic.textMuted}
        />
      )
    }

    const labelId = label ? `${id}-label` : undefined
    // Tron's Input hands every prop to its TextInput, the ref included (React
    // 19 passes `ref` as a prop), but its prop type does not list one.
    const forwardedRef = { ref }
    return (
      <View className="gap-2">
        {label ? (
          <Text nativeID={labelId} className={cn('text-sm font-semibold', labelClassName || 'text-text')}>
            {label}
          </Text>
        ) : null}

        <View className={inputFrameClassName(Boolean(error))}>
          {leftIcon ?? null}

          <TronInput
            {...props}
            {...forwardedRef}
            className={cn('flex-1 text-base text-text', className)}
            style={[PLATFORM_TEXT_STYLE, style]}
            placeholderTextColor={props.placeholderTextColor ?? semantic.textMuted}
            secureTextEntry={hidden}
            accessibilityLabel={props.accessibilityLabel ?? label}
            accessibilityLabelledBy={labelId}
            accessibilityHint={props.accessibilityHint ?? error}
          />

          {secureTextEntry ? (
            <IconButton
              aria-label={secureToggleLabel(hidden)}
              size="sm"
              icon={
                hidden ? (
                  <Eye size={18} color={semantic.textMuted} />
                ) : (
                  <EyeOff size={18} color={semantic.textMuted} />
                )
              }
              onPress={() => hiddenStore.set((value) => !value)}
            />
          ) : (
            rightIcon ?? null
          )}
        </View>

        {error ? (
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-sm text-danger">
            {error}
          </Text>
        ) : null}
      </View>
    )
  }
)
Input.displayName = 'Input'
