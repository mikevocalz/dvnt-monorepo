import { cn } from "../../lib/utils"
import { cva, type VariantProps } from "class-variance-authority"
import * as React from "react"
import { Platform, Text as RNText, type Role } from "react-native"
import { Heading, Text as TronText } from "@nyc-tron/ui/components/html"

import { headingLevel, needsNativeText } from "./text-model"

const textVariants = cva(
  cn(
    "text-foreground text-base",
    Platform.select({
      web: "select-text",
    })
  ),
  {
    variants: {
      variant: {
        default: "",
        h1: cn(
          "text-center text-4xl font-extrabold tracking-tight",
          Platform.select({ web: "scroll-m-20 text-balance" })
        ),
        h2: cn(
          "border-border border-b pb-2 text-3xl font-semibold tracking-tight",
          Platform.select({ web: "scroll-m-20 first:mt-0" })
        ),
        h3: cn("text-2xl font-semibold tracking-tight", Platform.select({ web: "scroll-m-20" })),
        h4: cn("text-xl font-semibold tracking-tight", Platform.select({ web: "scroll-m-20" })),
        p: "mt-3 leading-7 sm:mt-6",
        blockquote: "mt-4 border-l-2 pl-3 italic sm:mt-6 sm:pl-6",
        code: cn(
          "bg-muted relative rounded px-[0.3rem] py-[0.2rem] font-mono text-sm font-semibold"
        ),
        lead: "text-muted-foreground text-xl",
        large: "text-lg font-semibold",
        small: "text-sm font-medium leading-none",
        muted: "text-muted-foreground text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

type TextVariantProps = VariantProps<typeof textVariants>

type TextVariant = NonNullable<TextVariantProps["variant"]>

const ROLE: Partial<Record<TextVariant, Role>> = {
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  blockquote: Platform.select({ web: "blockquote" as Role }),
  code: Platform.select({ web: "code" as Role }),
}

const ARIA_LEVEL: Partial<Record<TextVariant, string>> = {
  h1: "1",
  h2: "2",
  h3: "3",
  h4: "4",
}

const TextClassContext = React.createContext<string | undefined>(undefined)

/**
 * DVNT's variant Text on NYC-Tron UI's semantic Text and Heading: a real
 * `<h1>`-`<h4>` or `<span>` on web, React Native's Text with the heading role
 * on iOS and Android. Props, variants and `TextClassContext` are unchanged.
 *
 * A caller that passes a prop only React Native's Text implements (`onPress`,
 * `onLayout`, ...) keeps that Text on web; see ./text-model.
 */
function Text({
  className,
  asChild: _asChild = false,
  variant = "default",
  ...props
}: React.ComponentProps<typeof RNText> &
  TextVariantProps &
  React.RefAttributes<RNText> & {
    asChild?: boolean
  }) {
  const textClass = React.useContext(TextClassContext)
  const resolved = variant ?? "default"
  const classes = cn(textVariants({ variant }), textClass, className)

  if (needsNativeText(props, Platform.OS)) {
    return (
      <RNText
        className={classes}
        role={ROLE[resolved]}
        aria-level={ARIA_LEVEL[resolved]}
        {...props}
      />
    )
  }

  const level = headingLevel(resolved)
  // Tron types its elements with the DOM-shaped subset. Its native elements
  // forward the rest to React Native's Text, and `needsNativeText` has just
  // established that on web nothing outside that subset is present.
  const forwarded = props as React.ComponentProps<typeof TronText>
  if (level !== null) {
    return <Heading {...forwarded} level={level} className={classes} />
  }
  const role = ROLE[resolved]
  return <TronText {...(role ? { role } : null)} {...forwarded} className={classes} />
}

export { Text, TextClassContext }
